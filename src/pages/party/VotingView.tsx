import { useMemo } from 'react';
import { legalMoves, otherSide, turnOf, type Side } from '../../lib/party/chessCore';
import { tallyVotes } from '../../lib/party/voting';
import { resultReason, sideOfTeam, teamMembers, teamName, teamOfSide } from '../../lib/party/room';
import type { RoomView, TeamId, VotingGame } from '../../lib/party/types';
import { Avatar, BoardOverlay, me, PartyBoard, TEAM_CLASS, type OverlayArrow, type PartyProps } from './shared';

function useSanMap(fen: string): Map<string, string> {
  return useMemo(() => new Map(legalMoves(fen).map((m) => [m.uci, m.san])), [fen]);
}

function TeamStrip({ view, team, side, active, avatars, myId }: {
  view: RoomView;
  team: TeamId;
  side: Side;
  active: boolean;
  avatars: Record<string, string>;
  myId: string;
}) {
  const members = teamMembers(view, team);
  return (
    <div className={`party-strip ${TEAM_CLASS[team]}${active ? ' active' : ''}`}>
      <span className="party-strip-who">
        <span className="party-strip-name">{teamName(team)}</span>
        <span className="party-strip-sub mono">
          {side === 'w' ? 'White' : 'Black'} · {members.length} {members.length === 1 ? 'player' : 'players'}
        </span>
      </span>
      <span className="vote-faces">
        {members.map((p) => (
          <span key={p.id} className={`vote-face${p.connected ? '' : ' offline'}${p.id === myId ? ' is-me' : ''}`} title={p.handle}>
            <Avatar player={p} src={avatars[p.id]} size={26} />
          </span>
        ))}
      </span>
    </div>
  );
}

// Side-panel vote readout: the round timer for everyone, live tallies for
// the voting team only (the host redacts them from everyone else).
export function VotePanel({ snap, ctrl, hostNow }: PartyProps & { hostNow: number }) {
  const view = snap.view!;
  const g = view.game as VotingGame;
  const mine = me(view, snap.myId);
  const side = turnOf(g.fen);
  const team = teamOfSide(side, g.aIsWhite);
  const sanOf = useSanMap(g.fen);
  const myTurn = mine?.team === team;
  const started = hostNow >= g.startsAt;
  const paused = g.pausedAt != null;
  const at = g.pausedAt ?? hostNow;
  const left = Math.max(0, g.voteDeadline - Math.max(at, g.startsAt));
  const frac = Math.max(0, Math.min(1, left / g.voteMs));
  const rows = tallyVotes(g.votes);
  const voters = teamMembers(view, team, true);
  const cast = voters.filter((p) => g.votes[p.id]).length;
  const myVote = mine ? g.votes[mine.id] : undefined;
  const lr = g.lastResolution;
  const live = view.phase === 'playing' && !g.result;

  const lastLine = (() => {
    if (!lr) return null;
    const who = teamName(lr.team);
    if (!lr.detail) return `${who} played ${lr.san}.`;
    const d = lr.detail;
    if (d.random) return `Nobody voted — ${who} played a random move: ${lr.san}.`;
    if (d.tied.length > 1) return `Tie between ${d.tied.join(', ')} (${d.votes} each) — ${lr.san} picked at random.`;
    return `${who} played ${lr.san} with ${d.votes} of ${d.voters} ${d.voters === 1 ? 'vote' : 'votes'}.`;
  })();

  return (
    <div className={`party-panel vote-panel ${TEAM_CLASS[team]}`}>
      <div className="party-panel-head">
        <span className="label-caps">{live ? `${teamName(team)} is voting` : 'Voting'}</span>
        {live && (
          <span className={`party-clock${!paused && started ? ' running' : ''}${left < 3000 ? ' low' : ''}`} data-vote-timer>
            {started ? `${Math.ceil(left / 1000)}s` : '…'}
          </span>
        )}
      </div>
      {live && (
        <div className="vote-timer" aria-hidden>
          <div className="vote-timer-fill" style={{ transform: `scaleX(${started ? frac : 1})` }} />
        </div>
      )}
      {live && myTurn && (
        <>
          <div className={`party-hint${myVote ? '' : ' mine'}`}>
            {myVote ? (
              <>
                Your vote: <b className="mono">{sanOf.get(myVote) ?? myVote}</b> — make another move to change it.{' '}
                <button className="link-btn" onClick={() => ctrl.dispatch({ t: 'unvote' })}>withdraw</button>
              </>
            ) : (
              'Make a move on the board to cast your vote.'
            )}
          </div>
          <div className="vote-tally" data-vote-tally>
            {rows.length === 0 ? (
              <div className="muted small">No votes yet.</div>
            ) : (
              rows.map((r) => {
                const names = Object.entries(g.votes)
                  .filter(([, u]) => u === r.uci)
                  .map(([id]) => view.players.find((p) => p.id === id)?.handle ?? '?');
                return (
                  <div key={r.uci} className={`vote-row${r.uci === myVote ? ' mine' : ''}`}>
                    <span className="vote-san mono">{sanOf.get(r.uci) ?? r.uci}</span>
                    <span className="vote-bar">
                      <span style={{ width: `${(r.count / Math.max(1, voters.length)) * 100}%` }} />
                    </span>
                    <span className="vote-count mono">{r.count}</span>
                    <span className="vote-names muted small">{names.join(', ')}</span>
                  </div>
                );
              })
            )}
          </div>
          <div className="muted small mono">
            {cast}/{voters.length} voted
          </div>
        </>
      )}
      {live && !myTurn && (
        <div className="party-hint">
          {mine?.team ? `${teamName(team)} is deciding their move — their votes are private.` : `${teamName(team)} is voting.`}
        </div>
      )}
      {lastLine && <div className="vote-last small" data-vote-last>{lastLine}</div>}
    </div>
  );
}

export function VotingView({ snap, ctrl, hostNow }: PartyProps & { hostNow: number }) {
  const view = snap.view!;
  const g = view.game as VotingGame;
  const mine = me(view, snap.myId);
  const viewTeam: TeamId = mine?.team ?? 'A';
  const bottom = sideOfTeam(viewTeam, g.aIsWhite);
  const orientation = bottom === 'w' ? 'white' : 'black';
  const side = turnOf(g.fen);
  const moving = teamOfSide(side, g.aIsWhite);
  const live = view.phase === 'playing' && !g.result;
  const started = hostNow >= g.startsAt;
  const paused = g.pausedAt != null;
  const interactive = live && started && !paused && mine?.team === moving;
  const countdown = live && !started && !paused ? Math.ceil((g.startsAt - hostNow) / 1000) : null;
  const myVote = mine ? g.votes[mine.id] : undefined;

  const arrows: OverlayArrow[] = useMemo(() => {
    if (!live) return [];
    return tallyVotes(g.votes).map((r) => ({
      from: r.uci.slice(0, 2),
      to: r.uci.slice(2, 4),
      label: String(r.count),
      tone: r.uci === myVote ? 'mine' : 'team',
    }));
  }, [g.votes, myVote, live]);

  const finish = g.result
    ? {
        victor: g.result.winner ? `${teamName(g.result.winner)} wins` : g.result.reason === 'aborted' ? 'Aborted' : 'Draw',
        reason: resultReason(g.result, 'voting'),
        key: `${g.id}-end`,
      }
    : null;

  const strip = (s: Side) => {
    const team = teamOfSide(s, g.aIsWhite);
    return <TeamStrip view={view} team={team} side={s} active={live && side === s} avatars={snap.avatars} myId={snap.myId} />;
  };

  return (
    <section className="party-single">
      {strip(otherSide(bottom))}
      <PartyBoard
        boardId="vote"
        fen={g.fen}
        orientation={orientation}
        interactive={interactive}
        onMove={(uci) => ctrl.dispatch({ t: 'move', board: 0, uci })}
        lastMove={g.lastMove}
        overlay={<BoardOverlay orientation={orientation} arrows={arrows} />}
        countdown={countdown}
        paused={paused ? g.pause?.reason ?? 'Paused' : null}
        finish={finish}
      />
      {strip(bottom)}
    </section>
  );
}
