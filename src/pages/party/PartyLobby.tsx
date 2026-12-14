import { useState } from 'react';
import { bugColorFor, isSeatMode, seatHolder, startProblem, teamMembers, teamName } from '../../lib/party/room';
import {
  BUGHOUSE_CLOCKS,
  HANDBRAIN_CLOCKS,
  MAX_PARTY_PLAYERS,
  VOTE_TIMERS,
  type PartyMode,
  type PartyPlayer,
  type PartySettings,
  type RoomView,
  type TeamId,
} from '../../lib/party/types';
import { ChatPanel, me, PlayerChip, SeatSelect, TEAM_CLASS, TeamTag, VoicePanel, type PartyProps } from './shared';

// `short` replaces `blurb` on phones (.copy-long / .copy-short in styles.css).
export const MODE_INFO: { mode: PartyMode; name: string; meta: string; blurb: string; short: string }[] = [
  {
    mode: 'bughouse',
    name: 'Bughouse',
    meta: '4 players · 2 boards',
    blurb: 'Partners play opposite colours side by side. What you capture lands in your partner’s hand — drop it on any empty square instead of moving.',
    short: 'Your captures land in your partner’s hand, to drop instead of moving.',
  },
  {
    mode: 'handbrain',
    name: 'Mind in Hand',
    meta: '4 players · 1 board',
    blurb: 'The mind names a piece type, the hand moves any piece of that type. No other hints allowed.',
    short: 'The mind names a piece type; the hand moves one. No other hints.',
  },
  {
    mode: 'voting',
    name: 'Voting Chess',
    meta: '2 teams · any size',
    blurb: 'Everyone on the team plays the move they want; when the timer runs out the most-voted move is played.',
    short: 'Everyone votes a move; the most-voted one is played.',
  },
];

function minutes(ms: number): string {
  return `${Math.round(ms / 60_000)} min`;
}

function SettingRow<T>({
  label,
  options,
  value,
  format,
  disabled,
  onPick,
}: {
  label: string;
  options: T[];
  value: T;
  format: (v: T) => string;
  disabled: boolean;
  onPick: (v: T) => void;
}) {
  return (
    <div className="party-setting">
      <span className="label-caps">{label}</span>
      <div className="party-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o)}
            type="button"
            className={`secondary-btn${o === value ? ' active' : ''}`}
            aria-pressed={o === value}
            disabled={disabled && o !== value}
            onClick={() => !disabled && onPick(o)}
          >
            {format(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function Settings({ view, isHost, onPatch }: { view: RoomView; isHost: boolean; onPatch: (p: Partial<PartySettings>) => void }) {
  const s = view.settings;
  return (
    <div className="party-settings">
      {s.mode === 'bughouse' && (
        <SettingRow label="Clock (each)" options={BUGHOUSE_CLOCKS} value={s.bughouseClockMs} format={minutes} disabled={!isHost} onPick={(v) => onPatch({ bughouseClockMs: v })} />
      )}
      {s.mode === 'handbrain' && (
        <>
          <SettingRow
            label="Clock (per team)"
            options={HANDBRAIN_CLOCKS}
            value={s.handBrainClockMs}
            format={(v) => (v == null ? 'Untimed' : minutes(v))}
            disabled={!isHost}
            onPick={(v) => onPatch({ handBrainClockMs: v })}
          />
          <SettingRow
            label="Roles"
            options={[true, false]}
            value={s.handBrainSwap}
            format={(v) => (v ? 'Swap every move' : 'Fixed')}
            disabled={!isHost}
            onPick={(v) => onPatch({ handBrainSwap: v })}
          />
        </>
      )}
      {s.mode === 'voting' && (
        <SettingRow label="Vote timer" options={VOTE_TIMERS} value={s.voteMs} format={(v) => `${v / 1000} s`} disabled={!isHost} onPick={(v) => onPatch({ voteMs: v })} />
      )}
    </div>
  );
}

function seatTitle(mode: PartyMode, team: TeamId, slot: number, swap: boolean): string {
  if (mode === 'bughouse') {
    const c = bugColorFor(team, slot, true) === 'w' ? 'White' : 'Black';
    return `Board ${slot + 1} · ${c}`;
  }
  if (swap) return slot === 0 ? 'Mind first' : 'Hand first';
  return slot === 0 ? 'Mind' : 'Hand';
}

function Seats({ props, view, myId, isHost }: { props: PartyProps; view: RoomView; myId: string; isHost: boolean }) {
  const { snap, ctrl } = props;
  const mode = view.settings.mode;
  const mine = me(view, myId);
  const sit = (team: TeamId, slot: number) => ctrl.dispatch({ t: 'sit', team, slot });
  const unseat = (p: PartyPlayer) => ctrl.dispatch({ t: 'assign', playerId: p.id, team: null, slot: 0 });

  return (
    <div className="party-teams">
      {(['A', 'B'] as TeamId[]).map((team) => (
        <section key={team} className={`party-panel party-team ${TEAM_CLASS[team]}`}>
          <div className="party-team-head">
            <TeamTag team={team} />
            {mode !== 'bughouse' && <span className="muted small mono">plays {team === 'A' ? 'White' : 'Black'}</span>}
            {mode === 'voting' && <span className="muted small mono">{teamMembers(view, team).length} players</span>}
          </div>
          {isSeatMode(mode) ? (
            [0, 1].map((slot) => {
              const h = seatHolder(view, team, slot);
              return (
                <div key={slot} className="party-seat">
                  <div className="party-seat-title label-caps">{seatTitle(mode, team, slot, view.settings.handBrainSwap)}</div>
                  {h ? (
                    <PlayerChip player={h} snap={snap}>
                      {h.id === myId ? (
                        <button className="link-btn" onClick={() => ctrl.dispatch({ t: 'stand' })}>stand up</button>
                      ) : isHost ? (
                        <button className="link-btn" onClick={() => unseat(h)} aria-label={`Unseat ${h.handle}`}>unseat</button>
                      ) : null}
                    </PlayerChip>
                  ) : (
                    <button className="party-seat-empty" onClick={() => sit(team, slot)} data-seat={`${team}${slot}`}>
                      <span>Empty seat</span>
                      <span className="party-seat-cta">{mine?.team ? 'Move here' : 'Sit here'}</span>
                    </button>
                  )}
                </div>
              );
            })
          ) : (
            <div className="party-team-list">
              {teamMembers(view, team).map((p) => (
                <PlayerChip key={p.id} player={p} snap={snap} compact>
                  {p.id === myId ? (
                    <button className="link-btn" onClick={() => ctrl.dispatch({ t: 'stand' })}>leave team</button>
                  ) : isHost ? (
                    <button className="link-btn" onClick={() => unseat(p)}>unseat</button>
                  ) : null}
                </PlayerChip>
              ))}
              {teamMembers(view, team).length === 0 && <div className="muted small">Nobody yet.</div>}
              {mine?.team !== team && (
                <button className="secondary-btn party-join-team" onClick={() => sit(team, 0)} data-join-team={team}>
                  Join {teamName(team)}
                </button>
              )}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function seatText(view: RoomView, p: PartyPlayer): string {
  if (!p.team) return 'watching';
  const mode = view.settings.mode;
  return isSeatMode(mode) ? `${teamName(p.team)} · ${seatTitle(mode, p.team, p.slot, view.settings.handBrainSwap)}` : teamName(p.team);
}

function Roster({ props, view, isHost }: { props: PartyProps; view: RoomView; isHost: boolean }) {
  const { snap, ctrl } = props;
  const spectators = view.players.filter((p) => !p.team);
  return (
    <div className="party-panel party-roster">
      <div className="party-panel-head">
        <span className="label-caps">Players</span>
        <span className="muted small mono">
          {view.players.length}/{MAX_PARTY_PLAYERS}
        </span>
      </div>
      {isHost ? (
        view.players.map((p) => (
          <div key={p.id} className="party-roster-row">
            <PlayerChip player={p} snap={snap} compact role={seatText(view, p)} />
            <div className="party-roster-ctl">
              <SeatSelect view={view} player={p} onAssign={(team, slot) => ctrl.dispatch({ t: 'assign', playerId: p.id, team, slot })} />
              {!p.isHost && (
                <button className="link-btn" onClick={() => ctrl.dispatch({ t: 'kick', playerId: p.id })} title={`Remove ${p.handle}`}>
                  remove
                </button>
              )}
            </div>
          </div>
        ))
      ) : (
        <>
          {spectators.length === 0 ? (
            <div className="muted small">Everyone is seated.</div>
          ) : (
            spectators.map((p) => <PlayerChip key={p.id} player={p} snap={snap} compact role="watching" />)
          )}
        </>
      )}
    </div>
  );
}

export function PartyLobby(props: PartyProps & { onLeave: () => void }) {
  const { snap, ctrl, onLeave } = props;
  const view = snap.view!;
  const isHost = view.hostId === snap.myId;
  const [copied, setCopied] = useState(false);
  const shareUrl = `${location.origin}${location.pathname}#/party?room=${view.code}`;
  const problem = startProblem(view);
  const host = view.players.find((p) => p.isHost);
  const info = MODE_INFO.find((m) => m.mode === view.settings.mode)!;

  return (
    <div className="page party-page">
      <h1 className="page-title">Party</h1>
      <p className="muted">
        {isHost
          ? 'Share the code, pick a mode, and start when the seats are filled.'
          : `You're in ${host?.handle ?? 'the host'}'s room. Pick a seat — the host chooses the mode and starts.`}
      </p>
      <div className="party-lobby-grid">
        <div className="party-lobby-main">
          <section className="party-panel party-invite">
            <div className="party-invite-code">
              <span className="label-caps">Room code</span>
              <span className="party-code" data-room-code={view.code}>
                {view.code}
              </span>
            </div>
            <div className="party-invite-link">
              <span className="label-caps">Invite link</span>
              <div className="share-row">
                <input className="text-input" readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} />
                <button
                  className="secondary-btn"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(shareUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    } catch {
                      /* clipboard blocked — the field is selectable */
                    }
                  }}
                >
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>
          </section>

          <section className="party-panel party-mode-panel">
            <div className="party-panel-head">
              <span className="label-caps">Mode</span>
              {!isHost && <span className="muted small">chosen by the host</span>}
            </div>
            <div className="party-mode-grid">
              {MODE_INFO.map((m) => (
                <button
                  key={m.mode}
                  type="button"
                  className={`party-mode-card${view.settings.mode === m.mode ? ' selected' : ''}`}
                  aria-pressed={view.settings.mode === m.mode}
                  disabled={!isHost && view.settings.mode !== m.mode}
                  data-mode={m.mode}
                  onClick={() => isHost && ctrl.dispatch({ t: 'settings', patch: { mode: m.mode } })}
                >
                  <span className="party-mode-name">{m.name}</span>
                  <span className="party-mode-meta mono">{m.meta}</span>
                  <span className="party-mode-blurb">
                    <span className="copy-long">{m.blurb}</span>
                    <span className="copy-short">{m.short}</span>
                  </span>
                </button>
              ))}
            </div>
            <Settings view={view} isHost={isHost} onPatch={(patch) => ctrl.dispatch({ t: 'settings', patch })} />
          </section>

          <Seats props={props} view={view} myId={snap.myId} isHost={isHost} />

          <div className="party-start-row">
            {isHost ? (
              <>
                <button className="primary-btn big" disabled={!!problem} onClick={() => ctrl.dispatch({ t: 'start' })} data-start>
                  Start {info.name}
                </button>
                {problem && <span className="muted small">{problem}</span>}
              </>
            ) : (
              <span className="muted">Waiting for {host?.handle ?? 'the host'} to start…</span>
            )}
            <span className="party-spacer" />
            <button className="secondary-btn" onClick={onLeave}>
              {isHost ? 'Close party' : 'Leave party'}
            </button>
          </div>
        </div>

        <aside className="party-lobby-side">
          <Roster props={props} view={view} isHost={isHost} />
          <VoicePanel snap={snap} ctrl={ctrl} />
          <ChatPanel chat={view.chat} myId={snap.myId} onSend={(text) => ctrl.dispatch({ t: 'chat', text })} />
        </aside>
      </div>
    </div>
  );
}
