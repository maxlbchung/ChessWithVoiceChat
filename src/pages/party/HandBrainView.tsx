import { useMemo } from 'react';
import { renderPiece, type PieceKey } from '../../lib/pieceSvgs';
import { fenToBoard, otherSide, PIECE_NAMES, turnOf, type Side } from '../../lib/party/chessCore';
import { MIND_TYPES, movableSquaresOfType, movableTypes } from '../../lib/party/handBrain';
import { clockLeft, handBrainRoles, resultReason, seatHolder, sideOfTeam, teamName, teamOfSide } from '../../lib/party/room';
import type { HandBrainGame, PartyPlayer, RoomView, TeamId } from '../../lib/party/types';
import { Avatar, BoardOverlay, ClockText, me, PartyBoard, TEAM_CLASS, type PartyProps } from './shared';

function rolesOf(view: RoomView, g: HandBrainGame, team: TeamId): { mind?: PartyPlayer; hand?: PartyPlayer } {
  const r = handBrainRoles(g, team);
  return { mind: seatHolder(view, team, r.mindSlot), hand: seatHolder(view, team, r.handSlot) };
}

function TeamStrip({ view, g, team, side, running, ms, avatars, myId }: {
  view: RoomView;
  g: HandBrainGame;
  team: TeamId;
  side: Side;
  running: boolean;
  ms: number;
  avatars: Record<string, string>;
  myId: string;
}) {
  const { mind, hand } = rolesOf(view, g, team);
  const who = (p: PartyPlayer | undefined, role: string) => (
    <span className={`hb-role${p && !p.connected ? ' offline' : ''}`}>
      {p ? <Avatar player={p} src={avatars[p.id]} size={26} /> : <span className="party-avatar empty" />}
      <span className="hb-role-text">
        <span className="label-caps">{role}</span>
        <span className="hb-role-name">
          {p?.handle ?? 'empty'}
          {p?.id === myId && <span className="party-you"> (you)</span>}
        </span>
      </span>
    </span>
  );
  return (
    <div className={`party-strip ${TEAM_CLASS[team]}${running ? ' active' : ''}`}>
      <span className="party-strip-who">
        <span className="party-strip-name">{teamName(team)}</span>
        <span className="party-strip-sub mono">{side === 'w' ? 'White' : 'Black'}</span>
      </span>
      {who(mind, 'Mind')}
      {who(hand, 'Hand')}
      <span className="party-spacer" />
      <ClockText ms={ms} running={running} untimed={!g.clocks} />
    </div>
  );
}

// The mind's piece picker. Everyone sees it (the named piece is public, as
// when the brain says it out loud over the board); only the mind on move
// can click it, and types with no legal move are greyed out.
export function MindPanel({ snap, ctrl, hostNow }: PartyProps & { hostNow: number }) {
  const view = snap.view!;
  const g = view.game as HandBrainGame;
  const mine = me(view, snap.myId);
  const side = turnOf(g.fen);
  const team = teamOfSide(side, g.aIsWhite);
  const { mind, hand } = rolesOf(view, g, team);
  const live = view.phase === 'playing' && !g.result && g.pausedAt == null && hostNow >= g.startsAt;
  const iAmMind = !!mine && mine.id === mind?.id;
  const iAmHand = !!mine && mine.id === hand?.id;
  const movable = useMemo(() => new Set(movableTypes(g.fen)), [g.fen]);
  const canPick = live && iAmMind && !g.picked;

  let status: string;
  if (g.result) status = 'Game over.';
  else if (!live) status = g.pausedAt != null ? 'Paused.' : 'Get ready…';
  else if (!g.picked) status = iAmMind ? 'You are the mind — name a piece type.' : `${mind?.handle ?? 'The mind'} is choosing a piece…`;
  else if (iAmHand) status = `Move any ${PIECE_NAMES[g.picked].toLowerCase()}.`;
  else status = `${hand?.handle ?? 'The hand'} must move a ${PIECE_NAMES[g.picked].toLowerCase()}.`;

  return (
    <div className={`party-panel hb-mind ${TEAM_CLASS[team]}`}>
      <div className="party-panel-head">
        <span className="label-caps">{teamName(team)} to move</span>
        {g.swap && <span className="muted small">roles swap every move</span>}
      </div>
      <div className="hb-picker" role="group" aria-label="Name a piece">
        {MIND_TYPES.map((t) => {
          const ok = movable.has(t);
          const picked = g.picked === t;
          return (
            <button
              key={t}
              type="button"
              className={`hb-pick${picked ? ' picked' : ''}${ok ? '' : ' dead'}`}
              disabled={!canPick || !ok}
              aria-pressed={picked}
              data-pick={t}
              title={ok ? PIECE_NAMES[t] : `${PIECE_NAMES[t]} — no legal move`}
              onClick={() => ctrl.dispatch({ t: 'pick', piece: t })}
            >
              {renderPiece(`${side}${t.toUpperCase()}` as PieceKey, 40)}
              <span className="hb-pick-name">{PIECE_NAMES[t]}</span>
            </button>
          );
        })}
      </div>
      <div className={`party-hint${(iAmMind && !g.picked) || (iAmHand && g.picked) ? ' mine' : ''}`}>{status}</div>
    </div>
  );
}

export function HandBrainView({ snap, ctrl, hostNow }: PartyProps & { hostNow: number }) {
  const view = snap.view!;
  const g = view.game as HandBrainGame;
  const mine = me(view, snap.myId);
  const viewTeam: TeamId = mine?.team ?? 'A';
  const bottom = sideOfTeam(viewTeam, g.aIsWhite);
  const orientation = bottom === 'w' ? 'white' : 'black';
  const side = turnOf(g.fen);
  const moverTeam = teamOfSide(side, g.aIsWhite);
  const live = view.phase === 'playing' && !g.result;
  const started = hostNow >= g.startsAt;
  const paused = g.pausedAt != null;
  const at = g.pausedAt ?? hostNow;
  const { hand } = rolesOf(view, g, moverTeam);
  const iAmHand = !!mine && mine.id === hand?.id;
  const interactive = live && started && !paused && iAmHand && !!g.picked;
  const board = useMemo(() => fenToBoard(g.fen), [g.fen]);
  const rings = useMemo(() => (g.picked && live ? movableSquaresOfType(g.fen, g.picked) : []), [g.fen, g.picked, live]);
  const countdown = live && !started && !paused ? Math.ceil((g.startsAt - hostNow) / 1000) : null;
  const running = (s: Side) => live && started && !paused && side === s;
  const ms = (s: Side) => (g.clocks ? clockLeft(g.clocks, s, running(s), at) : 0);
  const teamFor = (s: Side) => teamOfSide(s, g.aIsWhite);
  const finish = g.result
    ? {
        victor: g.result.winner ? `${teamName(g.result.winner)} wins` : g.result.reason === 'aborted' ? 'Aborted' : 'Draw',
        reason: resultReason(g.result, 'handbrain'),
        key: `${g.id}-end`,
      }
    : null;

  const strip = (s: Side) => (
    <TeamStrip view={view} g={g} team={teamFor(s)} side={s} running={running(s)} ms={ms(s)} avatars={snap.avatars} myId={snap.myId} />
  );

  return (
    <section className="party-single">
      {strip(otherSide(bottom))}
      <PartyBoard
        boardId="hb"
        fen={g.fen}
        orientation={orientation}
        interactive={interactive}
        canSelect={(sq) => {
          const p = board[(8 - Number(sq[1])) * 8 + (sq.charCodeAt(0) - 97)];
          return !!p && !!g.picked && p.letter.toLowerCase() === g.picked;
        }}
        onMove={(uci) => ctrl.dispatch({ t: 'move', board: 0, uci })}
        lastMove={g.lastMove}
        overlay={<BoardOverlay orientation={orientation} rings={rings} />}
        countdown={countdown}
        paused={paused ? g.pause?.reason ?? 'Paused' : null}
        finish={finish}
      />
      {strip(bottom)}
    </section>
  );
}
