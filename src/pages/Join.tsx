import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useIdentityStore } from '../store/identityStore';
import type { PeerSession } from '../lib/peer';
import { getIceServers } from '../lib/iceConfig';
import { setLobbyHandoff } from '../store/lobbyHandoff';
import { getTimeControl } from '../lib/timeControls';
import { preloadAllGamePages } from './gamePages';

export function Join() {
  const { hostPeerId } = useParams<{ hostPeerId: string }>();
  const { identity, rating, loaded, signUp } = useIdentityStore();
  const [handleInput, setHandleInput] = useState('');
  const [statusMsg, setStatusMsg] = useState('Connecting…');
  const [errored, setErrored] = useState(false);
  const navigate = useNavigate();
  const ranForHostRef = useRef<string | null>(null);

  useEffect(() => {
    if (!loaded || !identity || !hostPeerId) return;
    if (ranForHostRef.current === hostPeerId) return;
    ranForHostRef.current = hostPeerId;

    let cancelled = false;
    let handedOff = false;
    let session: PeerSession | null = null;

    (async () => {
      // The variant is only known once the host's lobby-confirm arrives, and
      // the host starts its game page right after sending it — so every game
      // page is fetched now, alongside the TURN credentials and PeerJS, and
      // the hand-off below stays synchronous.
      const [iceServers, { PeerSession, makePeerId }] = await Promise.all([
        getIceServers(),
        import('../lib/peer'),
        preloadAllGamePages(),
      ]);
      if (cancelled) return;
      const myPeerId = makePeerId();
      session = new PeerSession(myPeerId, {
        onOpen: () => {
          if (cancelled) return;
          setStatusMsg('Reaching host…');
          session!.connectTo(hostPeerId);
        },
        onConnect: () => {
          if (cancelled) return;
          setStatusMsg('Identifying…');
          session!.send({
            type: 'hello',
            handle: identity.handle,
            rating,
          });
        },
        onMessage: (msg) => {
          if (cancelled) return;
          if (msg.type !== 'lobby-confirm') return;
          const tc = getTimeControl(msg.timeControlId);
          if (!tc) {
            setStatusMsg(`Unknown time control: ${msg.timeControlId}`);
            setErrored(true);
            return;
          }
          handedOff = true;
          setLobbyHandoff({
            gameId: msg.gameId,
            session: session!,
            myPeerId,
            partnerPeerId: hostPeerId,
            partnerHandle: msg.hostHandle,
            partnerRating: msg.hostRating,
            iAmWhite: msg.iAmWhite,
            timeControlId: msg.timeControlId,
          });
          navigate(`/play/${msg.gameId}`);
        },
        onError: (err) => {
          if (cancelled) return;
          setStatusMsg(`Could not reach host: ${err.message}`);
          setErrored(true);
        },
        onClose: () => {
          if (cancelled || handedOff) return;
          setStatusMsg('Host closed the connection.');
          setErrored(true);
        },
      }, iceServers);
    })();

    return () => {
      cancelled = true;
      if (!handedOff) {
        try { session?.destroy(); } catch {}
      }
    };
  }, [loaded, identity, rating, hostPeerId, navigate]);

  if (!loaded) {
    return <div className="page-narrow muted">Loading…</div>;
  }

  if (!identity) {
    return (
      <div className="page-narrow">
        <h1 className="page-title">Join a game</h1>
        <p className="muted">
          Pick a handle to play. No signup, no email.
        </p>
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

  return (
    <div className="page-narrow">
      <h1 className="page-title">Joining game</h1>
      <p className="muted">Host: {hostPeerId?.slice(-8)}</p>
      <p className={errored ? 'status-msg error' : 'status-msg'}>{statusMsg}</p>
      {errored && (
        <button className="secondary-btn" onClick={() => navigate('/')}>
          Back to lobby
        </button>
      )}
    </div>
  );
}
