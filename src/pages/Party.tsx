// Party page (standalone entry at /party/, `/party/?room=CODE`): multiplayer party modes for 3+
// players — Bughouse, Mind and Hand, Voting Chess. The tab that hosts holds
// the authoritative game (src/lib/party/controller.ts); everyone else is a
// client of it over PeerJS.

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useIdentityStore } from '../store/identityStore';
import { acquirePartyController, releasePartyController } from '../lib/party/controller';
import { isValidRoomCode, normalizeRoomCode } from '../lib/party/net';
import { PartyEntry } from './party/PartyEntry';
import { PartyLobby } from './party/PartyLobby';
import { PartyGame } from './party/PartyGame';
import { Notice } from './party/shared';
import './party.css';

// The room code lives in the query string (`/party/?room=CODE`) so an invite
// link or a reload lands straight in the room. Rewritten in place
// (replaceState): joining and leaving a room aren't history steps.
function readRoom(): string {
  return new URLSearchParams(window.location.search).get('room') ?? '';
}
function useRoomParam(): [string, (code: string | null) => void] {
  const [room, setRoom] = useState(readRoom);
  useEffect(() => {
    const onPop = () => setRoom(readRoom());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const set = useCallback((code: string | null) => {
    const url = new URL(window.location.href);
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    window.history.replaceState(window.history.state, '', url);
    setRoom(code ?? '');
  }, []);
  return [room, set];
}

export function Party() {
  const { identity, rating, avatar, loaded, signUp } = useIdentityStore();
  const [roomRaw, setRoomParam] = useRoomParam();
  const [handleInput, setHandleInput] = useState('');
  const ctrl = useMemo(() => acquirePartyController(), []);
  const snap = useSyncExternalStore(ctrl.subscribe, ctrl.getSnapshot);

  // Keep the live session across StrictMode's double mount; drop it shortly
  // after the page really unmounts (navigating away leaves the party).
  useEffect(() => {
    acquirePartyController();
    return () => releasePartyController();
  }, []);

  const roomParam = normalizeRoomCode(roomRaw);
  const me = identity ? { handle: identity.handle, rating, avatar } : null;

  // Arriving with ?room=CODE joins that room (invite links, reloads).
  useEffect(() => {
    if (!loaded || !me || !isValidRoomCode(roomParam)) return;
    if (ctrl.active) return;
    if ((snap.status === 'error' || snap.status === 'closed') && snap.code === roomParam) return;
    void ctrl.join(roomParam, me);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, !!me, roomParam, ctrl]);

  // Put the room in the URL once we're in one, so a reload rejoins.
  useEffect(() => {
    if (snap.status === 'open' && snap.code && roomParam !== snap.code) {
      setRoomParam(snap.code);
    }
  }, [snap.status, snap.code, roomParam, setRoomParam]);

  // Leaving a running game by closing the tab deserves a prompt.
  const inGame = snap.view?.phase === 'playing';
  useEffect(() => {
    if (!inGame) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [inGame]);

  const leave = () => {
    ctrl.leave();
    setRoomParam(null);
  };

  if (!loaded) return <div className="page-narrow muted">Loading…</div>;

  if (!identity || !me) {
    return (
      <div className="page-narrow">
        <h1 className="page-title">{roomParam ? 'Join a party' : 'Party'}</h1>
        <p className="muted">Pick a handle to play. No signup, no email.</p>
        <form
          className="signup-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (handleInput.trim()) signUp(handleInput.trim());
          }}
        >
          <input
            className="text-input"
            placeholder="your handle"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            maxLength={20}
          />
          <button className="primary-btn" type="submit" disabled={!handleInput.trim()}>
            Continue
          </button>
        </form>
      </div>
    );
  }

  let body;
  if (!snap.view || snap.status === 'error' || snap.status === 'closed') {
    body = (
      <PartyEntry
        snap={snap}
        ctrl={ctrl}
        onHost={() => void ctrl.host(me)}
        onJoin={(code) => setRoomParam(code)}
        onBack={() => setRoomParam(null)}
      />
    );
  } else if (snap.view.phase === 'lobby') {
    body = <PartyLobby snap={snap} ctrl={ctrl} onLeave={leave} />;
  } else {
    body = <PartyGame snap={snap} ctrl={ctrl} onLeave={leave} />;
  }

  return (
    <>
      {body}
      {snap.status === 'reconnecting' && snap.view && <div className="party-notice warn">{snap.message}</div>}
      <Notice snap={snap} />
    </>
  );
}
