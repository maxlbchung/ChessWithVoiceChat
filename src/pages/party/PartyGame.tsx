import { memo, useCallback, useState } from 'react';
import { bugColorFor, handBrainRoles, MODE_LABELS, resultText, startProblem, teamMembers, teamName, teamOfSide } from '../../lib/party/room';
import { turnOf } from '../../lib/party/chessCore';
import type { PartyPlayer, RoomView, TeamId, VotingGame } from '../../lib/party/types';
import { BughouseView } from './BughouseView';
import { HandBrainView, MindPanel } from './HandBrainView';
import { VotePanel, VotingView } from './VotingView';
import {
  ChatPanel,
  me,
  MovesList,
  PlayerChip,
  SeatSelect,
  TEAM_CLASS,
  TeamTag,
  useEventSfx,
  useHostNow,
  VoicePanel,
  type PartyProps,
} from './shared';

function roleFor(view: RoomView, p: PartyPlayer): string | undefined {
  const g = view.game;
  if (!g || !p.team) return undefined;
  if (g.mode === 'bughouse') {
    return `Board ${p.slot + 1} · ${bugColorFor(p.team, p.slot, g.aIsWhite) === 'w' ? 'White' : 'Black'}`;
  }
  if (g.mode === 'handbrain') {
    const r = handBrainRoles(g, p.team);
    const moving = teamOfSide(turnOf(g.fen), g.aIsWhite) === p.team;
    const role = p.slot === r.mindSlot ? 'Mind' : 'Hand';
    return moving ? `${role} · on move` : `${role} next`;
  }
  const votes = (g as VotingGame).votes;
  if (votes[p.id]) return 'voted';
  return undefined;
}

function TeamsPanel({ snap, ctrl }: PartyProps) {
  const view = snap.view!;
  const g = view.game!;
  const isHost = view.hostId === snap.myId;
  const spectators = view.players.filter((p) => !p.team);
  const [manageOpen, setManageOpen] = useState(false);
  // A disconnect pause is exactly when the host needs the seat controls.
  const manage = isHost && (manageOpen || (g.pause?.kind === 'auto' && !g.result));
  const assign = (p: PartyPlayer) => (
    <div className="party-roster-ctl">
      <SeatSelect view={view} player={p} onAssign={(t, slot) => ctrl.dispatch({ t: 'assign', playerId: p.id, team: t, slot })} />
    </div>
  );
  const colorOf = (team: TeamId) =>
    g.mode === 'bughouse' ? '' : (team === 'A') === g.aIsWhite ? ' · White' : ' · Black';
  return (
    <div className="party-panel party-game-teams">
      {isHost && (
        <div className="party-panel-head">
          <span className="label-caps">Teams</span>
          <button className="link-btn" onClick={() => setManageOpen((v) => !v)} data-manage-seats>
            {manage ? 'done' : 'manage seats'}
          </button>
        </div>
      )}
      {(['A', 'B'] as TeamId[]).map((team) => (
        <div key={team} className={`party-game-team ${TEAM_CLASS[team]}`}>
          <div className="party-team-head">
            <TeamTag team={team} suffix={<span className="muted small mono">{colorOf(team)}</span>} />
            <span className="party-score mono">{view.score[team]}</span>
          </div>
          {teamMembers(view, team)
            .slice()
            .sort((a, b) => a.slot - b.slot)
            .map((p) => (
              <div key={p.id} className="party-roster-row">
                <PlayerChip player={p} snap={snap} compact role={roleFor(view, p)} />
                {manage && assign(p)}
              </div>
            ))}
        </div>
      ))}
      {spectators.length > 0 && (
        <div className="party-game-team">
          <div className="label-caps">Watching</div>
          {spectators.map((p) => (
            <div key={p.id} className="party-roster-row">
              <PlayerChip player={p} snap={snap} compact role="spectator" />
              {manage && assign(p)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Controls({ snap, ctrl, onLeave }: PartyProps & { onLeave: () => void }) {
  const view = snap.view!;
  const g = view.game!;
  const mine = me(view, snap.myId);
  const isHost = view.hostId === snap.myId;
  const live = view.phase === 'playing' && !g.result;
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);

  let resignLabel = 'Resign';
  if (g.mode === 'voting' && mine?.team) {
    const list = g.resignVotes[mine.team];
    const n = teamMembers(view, mine.team, true).length;
    resignLabel = list.includes(mine.id) ? `Withdraw resign (${list.length}/${n})` : `Vote to resign (${list.length}/${n})`;
  }

  return (
    <div className="party-controls">
      {live && mine?.team && (
        g.mode === 'voting' || confirmResign ? (
          <button
            className="secondary-btn"
            onClick={() => {
              ctrl.dispatch({ t: 'resign' });
              setConfirmResign(false);
            }}
          >
            {g.mode === 'voting' ? resignLabel : 'Really resign?'}
          </button>
        ) : (
          <button className="secondary-btn" onClick={() => setConfirmResign(true)}>
            Resign
          </button>
        )
      )}
      {live && isHost && (
        g.pausedAt != null ? (
          <button className="secondary-btn" onClick={() => ctrl.dispatch({ t: 'resume' })}>
            Resume
          </button>
        ) : (
          <button className="secondary-btn" onClick={() => ctrl.dispatch({ t: 'pause' })}>
            Pause
          </button>
        )
      )}
      {live && isHost && (
        <button className="secondary-btn" onClick={() => ctrl.dispatch({ t: 'abort' })}>
          Abort
        </button>
      )}
      <span className="party-spacer" />
      <button
        className="secondary-btn"
        onClick={() => {
          if (!confirmLeave && live) {
            setConfirmLeave(true);
            setTimeout(() => setConfirmLeave(false), 3000);
            return;
          }
          onLeave();
        }}
      >
        {confirmLeave ? (isHost ? 'Close for everyone?' : 'Really leave?') : isHost ? 'Close party' : 'Leave'}
      </button>
    </div>
  );
}

function ResultPanel({ snap, ctrl }: PartyProps) {
  const view = snap.view!;
  const g = view.game!;
  const r = g.result!;
  const mine = me(view, snap.myId);
  const isHost = view.hostId === snap.myId;
  const problem = startProblem(view);
  const host = view.players.find((p) => p.isHost);
  const title = r.reason === 'aborted' ? 'Aborted' : r.winner ? `${teamName(r.winner)} wins` : 'Draw';
  const verdict = !r.winner || !mine?.team ? null : r.winner === mine.team ? 'pos' : 'neg';
  return (
    <div className={`party-panel party-result${r.winner ? ' ' + TEAM_CLASS[r.winner] : ''}`} data-result={r.reason}>
      <div className="party-result-title">
        {title}
        {verdict && <span className={`party-result-you ${verdict}`}>{verdict === 'pos' ? 'you won' : 'you lost'}</span>}
      </div>
      <div className="muted small">{resultText(r, g.mode)}</div>
      <div className="party-result-score mono">
        {teamName('A')} {view.score.A} – {view.score.B} {teamName('B')}
      </div>
      <div className="party-controls">
        {isHost ? (
          <>
            <button className="primary-btn" disabled={!!problem} onClick={() => ctrl.dispatch({ t: 'rematch' })} data-rematch>
              Rematch
            </button>
            <button className="secondary-btn" onClick={() => ctrl.dispatch({ t: 'lobby' })}>
              Back to lobby
            </button>
          </>
        ) : (
          <span className="muted small">Waiting for {host?.handle ?? 'the host'} — rematch or lobby.</span>
        )}
      </div>
      {isHost && problem && <div className="muted small">{problem}</div>}
      {isHost && !problem && <div className="muted small">Rematch keeps the seats and swaps colours.</div>}
    </div>
  );
}

// The panels below don't read the clock; memoized so the 100 ms clock
// re-render (useHostNow) skips them.
const TeamsPanelMemo = memo(TeamsPanel);
const ControlsMemo = memo(Controls);
const ResultPanelMemo = memo(ResultPanel);

export function PartyGame({ snap, ctrl, onLeave }: PartyProps & { onLeave: () => void }) {
  const view = snap.view!;
  const g = view.game!;
  const hostNow = useHostNow(snap.clockOffset);
  const onChat = useCallback((text: string) => ctrl.dispatch({ t: 'chat', text }), [ctrl]);
  const mine = me(view, snap.myId);
  const isHost = view.hostId === snap.myId;
  useEventSfx(g, mine?.team ?? null);

  return (
    <div className={`party-game mode-${g.mode}`}>
      <div className="party-game-head">
        <h1 className="party-game-title">{MODE_LABELS[g.mode]}</h1>
        <span className="party-game-score mono">
          <TeamTag team="A" /> {view.score.A} – {view.score.B} <TeamTag team="B" />
        </span>
        <span className="party-spacer" />
        <span className="muted small mono">
          room <b className="party-code-inline">{view.code}</b>
          {!mine?.team && ' · watching'}
        </span>
      </div>
      {g.pause && !g.result && (
        <div className="disconnect-banner party-pause-banner">
          {g.pause.reason}
          {isHost && (
            <span className="party-pause-actions">
              <button className="secondary-btn" onClick={() => ctrl.dispatch({ t: 'resume' })}>
                {g.pause.kind === 'auto' ? 'Resume anyway' : 'Resume'}
              </button>
              {g.pause.kind === 'auto' && <span className="small muted">or give the seat to someone in Teams</span>}
            </span>
          )}
        </div>
      )}
      <div className="party-game-layout">
        <div className="party-game-main">
          {g.mode === 'bughouse' && <BughouseView snap={snap} ctrl={ctrl} hostNow={hostNow} />}
          {g.mode === 'handbrain' && <HandBrainView snap={snap} ctrl={ctrl} hostNow={hostNow} />}
          {g.mode === 'voting' && <VotingView snap={snap} ctrl={ctrl} hostNow={hostNow} />}
        </div>
        <aside className="party-game-side">
          {g.result && <ResultPanelMemo snap={snap} ctrl={ctrl} />}
          {!g.result && g.mode === 'handbrain' && <MindPanel snap={snap} ctrl={ctrl} hostNow={hostNow} />}
          {g.mode === 'voting' && <VotePanel snap={snap} ctrl={ctrl} hostNow={hostNow} />}
          <TeamsPanelMemo snap={snap} ctrl={ctrl} />
          <ControlsMemo snap={snap} ctrl={ctrl} onLeave={onLeave} />
          {g.mode === 'bughouse' ? (
            <div className="party-moves-pair">
              <MovesList title="Board 1" log={g.boards[0].log} />
              <MovesList title="Board 2" log={g.boards[1].log} />
            </div>
          ) : (
            <MovesList log={g.log} />
          )}
          <VoicePanel snap={snap} ctrl={ctrl} />
          <ChatPanel chat={view.chat} myId={snap.myId} onSend={onChat} />
        </aside>
      </div>
    </div>
  );
}
