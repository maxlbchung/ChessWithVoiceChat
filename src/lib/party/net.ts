// Party networking: a host-authoritative star over PeerJS.
//
// src/lib/peer.ts's PeerSession is strictly 1:1 (one `conn` slot that every
// new connection overwrites), so the party talks to PeerJS directly:
//
//   - The host registers the well-known peer id `chessicles-party-<code>`
//     and accepts any number of DataConnections (one per client).
//   - Each client opens a random peer id and connects to the host id.
//   - Clients only ever send `hello` + `action`; the host validates, runs the
//     reducer and pushes personalised `state` snapshots back.
//
// Voice is a separate full mesh between participants (voice.ts); it shares
// these Peer objects.

import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import type { ToClient, ToHost } from './types';

const HOST_PREFIX = 'chessicles-party-';
// Unambiguous alphabet (no 0/O, 1/I/L) — codes get read aloud and typed.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

export function makeRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
}

export function hostPeerId(code: string): string {
  return HOST_PREFIX + code.toLowerCase();
}

function randomPeerId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return 'chessicles-pp-' + Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 16);
}

// Same dev/test override as PeerSession: point PeerJS at a local broker
// (`npx peerjs --port 9100`) via VITE_PEER_HOST / VITE_PEER_PORT / VITE_PEER_PATH.
// Unset in production builds, so the public cloud broker is used there.
function peerOptions(iceServers: RTCIceServer[]): PeerOptions {
  const devHost = import.meta.env.VITE_PEER_HOST as string | undefined;
  return {
    config: { iceServers },
    debug: 1,
    ...(devHost
      ? {
          host: devHost,
          port: Number(import.meta.env.VITE_PEER_PORT ?? 9000),
          path: (import.meta.env.VITE_PEER_PATH as string | undefined) ?? '/',
          secure: false,
        }
      : {}),
  };
}

// PeerJS only reports a close on iceConnectionState failed/closed. A tab
// that vanishes leaves the state at 'disconnected' for 30s+; treat 5s of
// that as a close (same watchdog as PeerSession).
function watchIce(conn: DataConnection, onDead: () => void) {
  const pc = conn.peerConnection;
  if (!pc) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  pc.addEventListener('iceconnectionstatechange', () => {
    const s = pc.iceConnectionState;
    if (s === 'failed' || s === 'closed') {
      onDead();
    } else if (s === 'disconnected') {
      if (timer == null) {
        timer = setTimeout(() => {
          timer = null;
          const now = pc.iceConnectionState;
          if (now === 'disconnected' || now === 'failed') onDead();
        }, 5000);
      }
    } else if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

// ── Host ─────────────────────────────────────────────────────────────────

export type HostNetEvents = {
  onOpen: () => void;
  // A client said hello. Return false to refuse (the net layer closes it).
  onHello: (clientId: string, hello: Extract<ToHost, { type: 'hello' }>, peerId: string) => boolean;
  onAction: (clientId: string, msg: Extract<ToHost, { type: 'action' }>) => void;
  onLeave: (clientId: string) => void;
  onError: (err: Error & { type?: string }) => void;
};

export class PartyHostNet {
  readonly peer: Peer;
  private conns = new Map<string, DataConnection>();
  private destroyed = false;

  constructor(code: string, iceServers: RTCIceServer[], private ev: HostNetEvents) {
    this.peer = new Peer(hostPeerId(code), peerOptions(iceServers));
    this.peer.on('open', () => this.ev.onOpen());
    this.peer.on('error', (err) => this.ev.onError(err as Error & { type?: string }));
    this.peer.on('disconnected', () => {
      // Broker link blipped; open DataConnections keep working. Re-register
      // so new players can still find the room.
      if (!this.destroyed) {
        try {
          this.peer.reconnect();
        } catch {
          /* already reconnecting */
        }
      }
    });
    this.peer.on('connection', (conn) => this.accept(conn));
  }

  private accept(conn: DataConnection) {
    let clientId: string | null = null;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (clientId && this.conns.get(clientId) === conn) {
        this.conns.delete(clientId);
        this.ev.onLeave(clientId);
      }
    };
    conn.on('open', () => watchIce(conn, () => {
      close();
      try { conn.close(); } catch { /* ignore */ }
    }));
    conn.on('data', (raw) => {
      const msg = raw as ToHost;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'hello') {
        if (typeof msg.clientId !== 'string' || !msg.clientId) return;
        const prev = this.conns.get(msg.clientId);
        clientId = msg.clientId;
        this.conns.set(clientId, conn);
        // Same client on a fresh connection (reload / reconnect): retire the
        // stale one without reporting a leave.
        if (prev && prev !== conn) {
          try { prev.close(); } catch { /* ignore */ }
        }
        if (!this.ev.onHello(clientId, msg, conn.peer)) {
          this.conns.delete(clientId);
          setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, 300);
        }
        return;
      }
      if (msg.type === 'action' && clientId && this.conns.get(clientId) === conn) {
        this.ev.onAction(clientId, msg);
      }
    });
    conn.on('close', close);
    conn.on('error', () => close());
  }

  send(clientId: string, msg: ToClient) {
    const conn = this.conns.get(clientId);
    if (!conn || !conn.open) return;
    try {
      conn.send(msg);
    } catch (e) {
      console.warn('[party] send failed', e);
    }
  }

  clientIds(): string[] {
    return Array.from(this.conns.keys());
  }

  drop(clientId: string) {
    const conn = this.conns.get(clientId);
    this.conns.delete(clientId);
    if (conn) setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, 300);
  }

  destroy() {
    this.destroyed = true;
    for (const c of this.conns.values()) {
      try { c.close(); } catch { /* ignore */ }
    }
    this.conns.clear();
    try { this.peer.destroy(); } catch { /* ignore */ }
  }
}

// ── Client ───────────────────────────────────────────────────────────────

export type ClientNetEvents = {
  onConnected: () => void;
  onMessage: (msg: ToClient) => void;
  // The link to the host dropped (the client may retry).
  onDisconnected: () => void;
  onError: (err: Error & { type?: string }) => void;
};

export class PartyClientNet {
  readonly peer: Peer;
  private conn: DataConnection | null = null;
  private destroyed = false;
  private brokerOpen = false;

  constructor(
    private code: string,
    private hello: Extract<ToHost, { type: 'hello' }>,
    iceServers: RTCIceServer[],
    private ev: ClientNetEvents,
  ) {
    this.peer = new Peer(randomPeerId(), peerOptions(iceServers));
    this.peer.on('open', () => {
      this.brokerOpen = true;
      if (!this.conn) this.connect();
    });
    this.peer.on('error', (err) => this.ev.onError(err as Error & { type?: string }));
    this.peer.on('disconnected', () => {
      this.brokerOpen = false;
      if (!this.destroyed) {
        try { this.peer.reconnect(); } catch { /* ignore */ }
      }
    });
  }

  // (Re)open the data connection to the host and say hello.
  connect() {
    if (this.destroyed || !this.brokerOpen) return;
    const conn = this.peer.connect(hostPeerId(this.code), { reliable: true });
    this.conn = conn;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (this.conn === conn) {
        this.conn = null;
        if (!this.destroyed) this.ev.onDisconnected();
      }
    };
    conn.on('open', () => {
      watchIce(conn, () => {
        close();
        try { conn.close(); } catch { /* ignore */ }
      });
      conn.send(this.hello);
      this.ev.onConnected();
    });
    conn.on('data', (raw) => {
      if (this.conn !== conn) return;
      this.ev.onMessage(raw as ToClient);
    });
    conn.on('close', close);
    conn.on('error', () => close());
  }

  get connected(): boolean {
    return !!this.conn?.open;
  }

  setHello(hello: Extract<ToHost, { type: 'hello' }>) {
    this.hello = hello;
  }

  send(msg: ToHost) {
    if (!this.conn || !this.conn.open) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  destroy() {
    this.destroyed = true;
    try { this.conn?.close(); } catch { /* ignore */ }
    this.conn = null;
    try { this.peer.destroy(); } catch { /* ignore */ }
  }
}
