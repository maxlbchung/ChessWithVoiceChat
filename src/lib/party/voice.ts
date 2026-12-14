// Party voice: a full audio mesh between everyone who has voice switched on.
//
// The data plane is a star through the host, but audio goes peer-to-peer:
// each pair of voice participants holds one PeerJS MediaConnection. To avoid
// both sides dialling at once, only the side with the lexicographically
// smaller peer id places the call; the other answers. The roster (who has
// voice on, and their current peer id) comes from the host's room state, so
// `sync()` is called on every snapshot. A mesh is fine for party sizes (each
// talker sends one ~30 kbps Opus stream per listener); past ~8 talkers it
// gets heavy, which is why MAX_PARTY_PLAYERS stays small.

import type Peer from 'peerjs';
import type { MediaConnection } from 'peerjs';
import { getMicStream, setStreamMuted, stopStream } from '../voice';

export class PartyVoice {
  private local: MediaStream | null = null;
  private calls = new Map<string, MediaConnection>();
  private streams = new Map<string, MediaStream>();
  private wanted = new Set<string>();
  private destroyed = false;

  constructor(private peer: Peer, private onChange: () => void) {
    peer.on('call', (call) => this.incoming(call));
  }

  get active(): boolean {
    return !!this.local;
  }

  get localStream(): MediaStream | null {
    return this.local;
  }

  streamFor(peerId: string): MediaStream | null {
    return this.streams.get(peerId) ?? null;
  }

  async start(): Promise<void> {
    if (this.local) return;
    const s = await getMicStream();
    if (this.destroyed) {
      stopStream(s);
      return;
    }
    this.local = s;
    this.onChange();
  }

  stop() {
    for (const c of this.calls.values()) {
      try { c.close(); } catch { /* ignore */ }
    }
    this.calls.clear();
    this.streams.clear();
    stopStream(this.local);
    this.local = null;
    this.onChange();
  }

  setMic(on: boolean) {
    setStreamMuted(this.local, !on);
  }

  // `peers`: peer ids of the OTHER participants who currently have voice on.
  sync(peers: string[]) {
    this.wanted = new Set(peers);
    if (!this.local) return;
    for (const [pid, call] of this.calls) {
      if (!this.wanted.has(pid)) {
        this.calls.delete(pid);
        this.streams.delete(pid);
        try { call.close(); } catch { /* ignore */ }
        this.onChange();
      }
    }
    const me = this.peer.id;
    for (const pid of this.wanted) {
      if (this.calls.has(pid) || !me || me >= pid) continue;
      const call = this.peer.call(pid, this.local);
      if (call) this.attach(pid, call);
    }
  }

  private incoming(call: MediaConnection) {
    if (!this.local || this.destroyed) {
      try { call.close(); } catch { /* ignore */ }
      return;
    }
    const prev = this.calls.get(call.peer);
    if (prev && prev !== call) {
      try { prev.close(); } catch { /* ignore */ }
    }
    call.answer(this.local);
    this.attach(call.peer, call);
  }

  private attach(pid: string, call: MediaConnection) {
    this.calls.set(pid, call);
    call.on('stream', (s) => {
      if (this.calls.get(pid) !== call) return;
      this.streams.set(pid, s);
      this.onChange();
    });
    const gone = () => {
      if (this.calls.get(pid) !== call) return;
      this.calls.delete(pid);
      this.streams.delete(pid);
      this.onChange();
    };
    call.on('close', gone);
    call.on('error', gone);
  }

  destroy() {
    this.destroyed = true;
    this.stop();
  }
}
