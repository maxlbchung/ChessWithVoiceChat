// PartyController — the one live party session in this tab.
//
// Host: owns the authoritative RoomState, runs the reducer for its own and
// every client's actions, ticks timers, and sends each client its
// personalised view. Client: forwards actions to the host and renders the
// latest view it received. Both expose the same immutable snapshot through
// subscribe/getSnapshot, so the page reads it with useSyncExternalStore.
//
// A module-level singleton (not React state) so StrictMode's dev double
// mount — and the page's own remounts — don't tear the PeerJS session down;
// the page releases it with a short deferred destroy on unmount.

import { getIceServers } from '../iceConfig';
import { PartyClientNet, PartyHostNet, hostPeerId, makeRoomCode } from './net';
import { addPlayer, createRoom, disconnectPlayer, reduce, tick, viewFor, type Ctx } from './room';
import { PARTY_PROTOCOL, type PartyAction, type RoomState, type RoomView, type ToClient, type ToHost } from './types';
import { PartyVoice } from './voice';

export type PartyStatus = 'idle' | 'starting' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';

export type PartyIdentity = { handle: string; rating: number; avatar: string | null };

export type PartySnapshot = {
  status: PartyStatus;
  message: string;
  role: 'host' | 'client' | null;
  code: string | null;
  myId: string;
  view: RoomView | null;
  // Date.now() − host clock, measured when the last state arrived.
  clockOffset: number;
  avatars: Record<string, string>;
  voice: {
    active: boolean;
    mic: boolean;
    speaker: boolean;
    error: string | null;
    // Remote streams keyed by player id.
    streams: Record<string, MediaStream>;
    local: MediaStream | null;
  };
  // Last rejected action (shown as a toast), keyed so repeats re-show.
  notice: { text: string; key: number } | null;
};

const CLIENT_ID_KEY = 'chessicles.party.client.v1';
const MAX_AVATAR_BYTES = 200_000;
const MAX_RETRIES = 8;

function clientId(): string {
  try {
    const existing = sessionStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
  } catch {
    /* private mode */
  }
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const id = 'c' + Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 14);
  try {
    sessionStorage.setItem(CLIENT_ID_KEY, id);
  } catch {
    /* ignore */
  }
  return id;
}

// Timers in a hidden tab are throttled hard (down to once a minute), which
// would stall clock flags and vote deadlines on a backgrounded host. A
// dedicated worker's timer isn't, so tick from one when we can.
function startTicker(ms: number, fn: () => void): () => void {
  try {
    const src = `setInterval(function(){postMessage(0)},${ms});`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = () => fn();
    return () => {
      w.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }
}

function idleSnapshot(myId: string): PartySnapshot {
  return {
    status: 'idle',
    message: '',
    role: null,
    code: null,
    myId,
    view: null,
    clockOffset: 0,
    avatars: {},
    voice: { active: false, mic: true, speaker: true, error: null, streams: {}, local: null },
    notice: null,
  };
}

export class PartyController {
  private snap: PartySnapshot;
  private listeners = new Set<() => void>();
  private readonly myId = clientId();
  private identity: PartyIdentity | null = null;
  private destroyed = false;

  // Host side.
  private room: RoomState | null = null;
  private hostNet: PartyHostNet | null = null;
  private stopTicker: (() => void) | null = null;
  private avatars: Record<string, string> = {};
  private lastSentSeq = -1;

  // Client side.
  private clientNet: PartyClientNet | null = null;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private everJoined = false;

  private voice: PartyVoice | null = null;
  private noticeKey = 0;

  constructor() {
    this.snap = idleSnapshot(this.myId);
    window.addEventListener('pagehide', this.onPageHide);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snap;

  private set(patch: Partial<PartySnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  private notice(text: string) {
    this.set({ notice: { text, key: ++this.noticeKey } });
  }

  get active(): boolean {
    return this.snap.status !== 'idle' && this.snap.status !== 'closed' && this.snap.status !== 'error';
  }

  // ── Hosting ────────────────────────────────────────────────────────────

  async host(identity: PartyIdentity, attempt = 0): Promise<void> {
    this.identity = identity;
    this.set({ status: 'starting', message: 'Opening a room…', role: 'host' });
    const ice = await getIceServers();
    if (this.destroyed) return;
    const code = makeRoomCode();
    const net = new PartyHostNet(code, ice, {
      onOpen: () => {
        if (this.destroyed || this.hostNet !== net) return;
        const now = Date.now();
        this.room = createRoom(code, { id: this.myId, peerId: net.peer.id, handle: identity.handle, rating: identity.rating }, now);
        if (identity.avatar) this.avatars[this.myId] = identity.avatar;
        this.set({ status: 'open', message: '', code, avatars: { ...this.avatars } });
        this.stopTicker = startTicker(200, () => this.onTick());
        this.publish(true);
      },
      onHello: (cid, hello, peerId) => this.onHello(cid, hello, peerId),
      onAction: (cid, msg) => this.apply(cid, msg.action),
      onLeave: (cid) => {
        if (!this.room) return;
        this.room = disconnectPlayer(this.room, cid, Date.now());
        this.publish();
      },
      onError: (err) => {
        if (this.hostNet !== net) return;
        if (err.type === 'unavailable-id' && !this.room && attempt < 3) {
          net.destroy();
          this.hostNet = null;
          void this.host(identity, attempt + 1);
          return;
        }
        // Voice calls to vanished peers surface here too — not fatal.
        if (err.type === 'peer-unavailable') return;
        if (!this.room) {
          this.set({ status: 'error', message: `Could not open a room: ${err.message}` });
        } else {
          console.warn('[party host]', err);
        }
      },
    });
    this.hostNet = net;
    this.ensureVoice(net.peer);
  }

  private onHello(cid: string, hello: Extract<ToHost, { type: 'hello' }>, peerId: string): boolean {
    const net = this.hostNet;
    if (!this.room || !net) return false;
    if (hello.v !== PARTY_PROTOCOL) {
      net.send(cid, { type: 'bye', reason: 'version' });
      return false;
    }
    const handle = String(hello.handle ?? '').trim().slice(0, 20) || 'guest';
    const rating = Number.isFinite(hello.rating) ? Math.round(hello.rating) : 100;
    const res = addPlayer(this.room, { id: cid, peerId, handle, rating }, Date.now());
    if (res.error) {
      net.send(cid, { type: 'bye', reason: 'full' });
      return false;
    }
    this.room = res.room;
    if (typeof hello.avatar === 'string' && hello.avatar.startsWith('data:image/') && hello.avatar.length < MAX_AVATAR_BYTES) {
      this.avatars[cid] = hello.avatar;
    }
    net.send(cid, { type: 'welcome', youId: cid, code: this.room.code });
    this.broadcastAvatars();
    this.publish(true);
    return true;
  }

  private broadcastAvatars() {
    const net = this.hostNet;
    if (!net || !this.room) return;
    const live = new Set(this.room.players.map((p) => p.id));
    const avatars: Record<string, string> = {};
    for (const [id, url] of Object.entries(this.avatars)) if (live.has(id)) avatars[id] = url;
    for (const cid of net.clientIds()) net.send(cid, { type: 'avatars', avatars });
    this.set({ avatars });
  }

  private ctx(): Ctx {
    return { now: Date.now(), rng: Math.random };
  }

  private onTick() {
    if (!this.room) return;
    const next = tick(this.room, this.ctx());
    if (next !== this.room) {
      this.room = next;
      this.publish();
    }
  }

  // Host: run one player's action through the reducer.
  private apply(actorId: string, action: PartyAction) {
    if (!this.room || !this.hostNet) return;
    // Let timers catch up first, in case the host tab ticked late.
    this.room = tick(this.room, this.ctx());
    const res = reduce(this.room, actorId, action, this.ctx());
    if (res.error) {
      if (actorId === this.myId) this.notice(res.error);
      else this.hostNet.send(actorId, { type: 'error', text: res.error });
    } else {
      this.room = res.room;
    }
    // Anyone the host removed gets told and dropped.
    const present = new Set(this.room.players.map((p) => p.id));
    for (const cid of this.hostNet.clientIds()) {
      if (!present.has(cid)) {
        this.hostNet.send(cid, { type: 'bye', reason: 'kicked' });
        this.hostNet.drop(cid);
      }
    }
    this.publish();
  }

  private publish(force = false) {
    const room = this.room;
    const net = this.hostNet;
    if (!room || !net) return;
    if (!force && room.seq === this.lastSentSeq) return;
    this.lastSentSeq = room.seq;
    const now = Date.now();
    for (const cid of net.clientIds()) {
      if (!room.players.some((p) => p.id === cid)) continue;
      net.send(cid, { type: 'state', view: viewFor(room, cid), now });
    }
    this.set({ view: viewFor(room, this.myId), clockOffset: 0 });
    this.syncVoice();
  }

  // ── Joining ────────────────────────────────────────────────────────────

  async join(code: string, identity: PartyIdentity): Promise<void> {
    this.identity = identity;
    this.set({ status: 'connecting', message: 'Finding the room…', role: 'client', code });
    const ice = await getIceServers();
    if (this.destroyed) return;
    const hello: Extract<ToHost, { type: 'hello' }> = {
      type: 'hello',
      v: PARTY_PROTOCOL,
      clientId: this.myId,
      handle: identity.handle,
      rating: identity.rating,
      avatar: identity.avatar,
    };
    const net = new PartyClientNet(code, hello, ice, {
      onConnected: () => {
        if (this.clientNet !== net) return;
        this.retries = 0;
        if (this.snap.status !== 'open') this.set({ message: 'Joining…' });
      },
      onMessage: (msg) => this.onHostMessage(net, msg),
      onDisconnected: () => {
        if (this.clientNet !== net || this.destroyed) return;
        this.scheduleRetry(net, 'Connection to the host dropped — reconnecting…');
      },
      onError: (err) => {
        if (this.clientNet !== net) return;
        const aboutHost = err.type === 'peer-unavailable' && err.message.includes(hostPeerId(code));
        if (err.type === 'peer-unavailable' && !aboutHost) return; // a voice peer left
        if (aboutHost) {
          if (!this.everJoined) {
            this.set({ status: 'error', message: `No party with code ${code} is open.` });
            net.destroy();
          } else {
            this.scheduleRetry(net, 'The host is unreachable — retrying…');
          }
          return;
        }
        if (!this.everJoined) this.set({ status: 'error', message: `Could not connect: ${err.message}` });
        else console.warn('[party client]', err);
      },
    });
    this.clientNet = net;
    this.ensureVoice(net.peer);
  }

  private scheduleRetry(net: PartyClientNet, message: string) {
    if (this.retryTimer != null) return;
    if (this.retries >= MAX_RETRIES) {
      this.set({ status: 'closed', message: 'Lost the connection to the host.' });
      this.teardownNets();
      return;
    }
    this.retries++;
    this.set({ status: 'reconnecting', message });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.clientNet === net && !net.connected) net.connect();
    }, 1500);
  }

  private onHostMessage(net: PartyClientNet, msg: ToClient) {
    if (this.clientNet !== net || !msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'welcome':
        this.everJoined = true;
        this.set({ status: 'open', message: '', code: msg.code });
        return;
      case 'state':
        this.everJoined = true;
        this.set({
          status: 'open',
          message: '',
          view: msg.view,
          clockOffset: Date.now() - msg.now,
        });
        this.syncVoice();
        return;
      case 'avatars':
        this.set({ avatars: msg.avatars ?? {} });
        return;
      case 'error':
        this.notice(msg.text);
        return;
      case 'bye': {
        const text =
          msg.reason === 'kicked'
            ? 'The host removed you from the party.'
            : msg.reason === 'full'
              ? 'That party is full.'
              : msg.reason === 'version'
                ? 'The host is running a different version — reload both tabs.'
                : 'The host closed the party.';
        this.set({ status: 'closed', message: text });
        this.teardownNets();
        return;
      }
    }
  }

  // ── Actions ────────────────────────────────────────────────────────────

  dispatch(action: PartyAction) {
    if (this.snap.role === 'host') {
      this.apply(this.myId, action);
      return;
    }
    if (!this.clientNet?.send({ type: 'action', action })) {
      this.notice('Not connected to the host.');
    }
  }

  // ── Voice ──────────────────────────────────────────────────────────────

  private ensureVoice(peer: PartyHostNet['peer']) {
    this.voice?.destroy();
    this.voice = new PartyVoice(peer, () => this.refreshVoice());
  }

  private refreshVoice() {
    const v = this.voice;
    const view = this.snap.view;
    const streams: Record<string, MediaStream> = {};
    if (v && view) {
      for (const p of view.players) {
        const s = v.streamFor(p.peerId);
        if (s) streams[p.id] = s;
      }
    }
    this.set({ voice: { ...this.snap.voice, active: !!v?.active, local: v?.localStream ?? null, streams } });
  }

  private syncVoice() {
    const v = this.voice;
    const view = this.snap.view;
    if (!v || !view) return;
    v.sync(view.players.filter((p) => p.id !== this.myId && p.connected && p.voice.on).map((p) => p.peerId));
    this.refreshVoice();
  }

  async startVoice() {
    if (!this.voice) return;
    try {
      await this.voice.start();
    } catch (e) {
      this.set({ voice: { ...this.snap.voice, error: 'Microphone unavailable or blocked.' } });
      console.warn('[party voice]', e);
      return;
    }
    this.voice.setMic(true);
    this.set({ voice: { ...this.snap.voice, active: true, mic: true, error: null } });
    this.dispatch({ t: 'voice', on: true, mic: true });
    this.syncVoice();
  }

  stopVoice() {
    this.voice?.stop();
    this.set({ voice: { ...this.snap.voice, active: false, streams: {}, local: null } });
    this.dispatch({ t: 'voice', on: false, mic: this.snap.voice.mic });
  }

  toggleMic() {
    const mic = !this.snap.voice.mic;
    this.voice?.setMic(mic);
    this.set({ voice: { ...this.snap.voice, mic } });
    if (this.snap.voice.active) this.dispatch({ t: 'voice', on: true, mic });
  }

  toggleSpeaker() {
    this.set({ voice: { ...this.snap.voice, speaker: !this.snap.voice.speaker } });
  }

  // ── Teardown ───────────────────────────────────────────────────────────

  private onPageHide = () => {
    if (this.hostNet) {
      for (const cid of this.hostNet.clientIds()) this.hostNet.send(cid, { type: 'bye', reason: 'closed' });
    }
  };

  private teardownNets() {
    if (this.retryTimer != null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopTicker?.();
    this.stopTicker = null;
    this.voice?.destroy();
    this.voice = null;
    this.hostNet?.destroy();
    this.hostNet = null;
    this.clientNet?.destroy();
    this.clientNet = null;
    this.set({ voice: { ...this.snap.voice, active: false, streams: {}, local: null } });
  }

  leave() {
    this.onPageHide();
    this.teardownNets();
    this.room = null;
    this.set(idleSnapshot(this.myId));
  }

  destroy() {
    this.destroyed = true;
    window.removeEventListener('pagehide', this.onPageHide);
    this.onPageHide();
    this.teardownNets();
    this.listeners.clear();
  }

  get me(): PartyIdentity | null {
    return this.identity;
  }
}

// ── Singleton ────────────────────────────────────────────────────────────

let current: PartyController | null = null;
let pendingDestroy: ReturnType<typeof setTimeout> | null = null;

export function acquirePartyController(): PartyController {
  if (pendingDestroy != null) {
    clearTimeout(pendingDestroy);
    pendingDestroy = null;
  }
  if (!current) current = new PartyController();
  return current;
}

// Deferred so a StrictMode remount (or a quick re-render of the route)
// re-acquires the same live session instead of dropping everyone.
export function releasePartyController() {
  if (pendingDestroy != null) clearTimeout(pendingDestroy);
  pendingDestroy = setTimeout(() => {
    pendingDestroy = null;
    current?.destroy();
    current = null;
  }, 400);
}
