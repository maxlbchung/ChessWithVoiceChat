import { useState } from 'react';
import { isValidRoomCode, normalizeRoomCode, CODE_LENGTH } from '../../lib/party/net';
import { MODE_INFO } from './PartyLobby';
import type { PartyProps } from './shared';

// No room yet: host one, or join by code. Also shows connect progress and
// terminal states (room not found, kicked, host left).
export function PartyEntry({ snap, ctrl, onHost, onJoin, onBack }: PartyProps & {
  onHost: () => void;
  onJoin: (code: string) => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState('');
  const busy = snap.status === 'starting' || snap.status === 'connecting' || snap.status === 'reconnecting';
  const failed = snap.status === 'error' || snap.status === 'closed';

  if (busy || failed) {
    return (
      <div className="page-narrow party-entry-status">
        <h1 className="page-title">{failed ? 'Party' : snap.role === 'host' ? 'Opening a room' : 'Joining a party'}</h1>
        {snap.code && (
          <p className="muted">
            Room <span className="mono party-code-inline">{snap.code}</span>
          </p>
        )}
        <p className={failed ? 'status-msg error' : 'status-msg'}>{snap.message || 'Connecting…'}</p>
        <div className="play-row">
          <button
            className="secondary-btn"
            onClick={() => {
              ctrl.leave();
              onBack();
            }}
          >
            {failed ? 'Back' : 'Cancel'}
          </button>
        </div>
      </div>
    );
  }

  const valid = isValidRoomCode(code);
  return (
    <div className="page party-page">
      <h1 className="page-title">Party</h1>
      <p className="muted">
        <span className="copy-long">
          Chess for three or more. One player hosts a room, friends join with the code or link, everyone picks a team,
          and the host chooses the mode.
        </span>
        <span className="copy-short">Chess for three or more: host a room, share the code, pick teams.</span>
      </p>
      <div className="party-entry-grid">
        <section className="party-panel party-entry-card">
          <div className="label-caps">Host</div>
          <h2 className="party-h2">Start a room</h2>
          <p className="muted small">
            <span className="copy-long">You'll get a five-letter code and a link to share. Your tab runs the game, so keep it open.</span>
            <span className="copy-short">You get a code to share. Your tab runs the game, so keep it open.</span>
          </p>
          <button className="primary-btn big" onClick={onHost}>
            Host a party
          </button>
        </section>
        <section className="party-panel party-entry-card">
          <div className="label-caps">Join</div>
          <h2 className="party-h2">Got a code?</h2>
          <form
            className="party-join-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) onJoin(code);
            }}
          >
            <input
              className="text-input party-code-input"
              placeholder="ROOM CODE"
              aria-label="Room code"
              value={code}
              maxLength={CODE_LENGTH + 2}
              onChange={(e) => setCode(normalizeRoomCode(e.target.value))}
              autoCapitalize="characters"
              spellCheck={false}
            />
            <button className="secondary-btn big" type="submit" disabled={!valid}>
              Join
            </button>
          </form>
          <p className="muted small">Or just open the invite link the host sends you.</p>
        </section>
      </div>
      <div className="party-mode-grid static">
        {MODE_INFO.map((m) => (
          <div key={m.mode} className="party-mode-card static">
            <div className="party-mode-name">{m.name}</div>
            <div className="party-mode-meta mono">{m.meta}</div>
            <div className="party-mode-blurb">
              <span className="copy-long">{m.blurb}</span>
              <span className="copy-short">{m.short}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
