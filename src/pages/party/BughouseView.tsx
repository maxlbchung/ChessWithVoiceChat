import { useEffect, useState } from 'react';
import { renderPiece, type PieceKey } from '../../lib/pieceSvgs';
import type { PieceLetter } from '../../lib/mergeChess';
import { otherSide, turnOf, type Side } from '../../lib/party/chessCore';
import { canAct, dropUci, HAND_TYPES, legalDrops, type BugBoard, type Hand, type HandType } from '../../lib/party/bughouse';
import { bugColorFor, bugSeatFor, clockLeft, resultReason, seatHolder, teamName } from '../../lib/party/room';
import type { BughouseGame, PartyPlayer, TeamId } from '../../lib/party/types';
import { Avatar, ClockText, me, PartyBoard, TEAM_CLASS, type PartyProps } from './shared';

type Armed = { board: 0 | 1; type: HandType };

function HandTray({
  hand,
  side,
  usable,
  armed,
  onArm,
  dragLetter,
}: {
  hand: Hand;
  side: Side;
  // Which types can be dropped right now (null = display only).
  usable: Set<HandType> | null;
  armed: HandType | null;
  onArm: (t: HandType | null) => void;
  dragLetter: (t: HandType) => string;
}) {
  const types = HAND_TYPES.filter((t) => hand[t] > 0);
  if (types.length === 0) return <span className="bug-hand empty muted small">no pieces in hand</span>;
  return (
    <span className="bug-hand" aria-label="Pieces in hand">
      {types.map((t) => {
        const key = `${side}${t.toUpperCase()}` as PieceKey;
        const can = !!usable?.has(t);
        if (!usable) {
          return (
            <span key={t} className="bug-hand-piece static" data-hand={t}>
              {renderPiece(key, 26)}
              {hand[t] > 1 && <span className="bug-hand-count mono">{hand[t]}</span>}
            </span>
          );
        }
        return (
          <button
            key={t}
            type="button"
            className={`bug-hand-piece${armed === t ? ' armed' : ''}`}
            disabled={!can}
            draggable={can}
            data-hand={t}
            data-no-sfx
            title={can ? 'Click, then click an empty square — or drag it onto the board' : 'No legal square for this piece'}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', `spawn:${dragLetter(t)}`);
              e.dataTransfer.effectAllowed = 'move';
              onArm(t);
            }}
            onClick={() => onArm(armed === t ? null : t)}
          >
            {renderPiece(key, 30)}
            {hand[t] > 1 && <span className="bug-hand-count mono">{hand[t]}</span>}
          </button>
        );
      })}
    </span>
  );
}

function Strip({
  player,
  team,
  side,
  ms,
  running,
  hand,
  tray,
  snapAvatars,
  isMe,
}: {
  player: PartyPlayer | undefined;
  team: TeamId;
  side: Side;
  ms: number;
  running: boolean;
  hand: Hand;
  tray: React.ReactNode;
  snapAvatars: Record<string, string>;
  isMe: boolean;
}) {
  return (
    <div className={`party-strip ${TEAM_CLASS[team]}${running ? ' active' : ''}`}>
      {player ? <Avatar player={player} src={snapAvatars[player.id]} size={30} /> : <span className="party-avatar empty" />}
      <span className="party-strip-who">
        <span className="party-strip-name">
          {player?.handle ?? 'empty seat'}
          {isMe && <span className="party-you"> (you)</span>}
          {player && !player.connected && <span className="neg small"> · offline</span>}
        </span>
        <span className="party-strip-sub mono">
          {teamName(team)} · {side === 'w' ? 'White' : 'Black'}
        </span>
      </span>
      {tray}
      <span className="party-spacer" />
      <ClockText ms={ms} running={running} />
      <span hidden>{hand.p}</span>
    </div>
  );
}

export function BughouseView({ snap, ctrl, hostNow }: PartyProps & { hostNow: number }) {
  const view = snap.view!;
  const g = view.game as BughouseGame;
  const mine = me(view, snap.myId);
  const viewTeam: TeamId = mine?.team ?? 'A';
  const myBoard: 0 | 1 | null = mine?.team ? (mine.slot as 0 | 1) : null;
  const order: (0 | 1)[] = myBoard === 1 ? [1, 0] : [0, 1];
  const [armed, setArmed] = useState<Armed | null>(null);

  const live = view.phase === 'playing' && !g.result;
  const started = hostNow >= g.startsAt;
  const paused = g.pausedAt != null;
  const at = g.pausedAt ?? hostNow;
  const countdown = live && !started && !paused ? Math.ceil((g.startsAt - hostNow) / 1000) : null;

  // A new position on my board, or losing the turn, disarms a held drop.
  const myFen = myBoard != null ? g.boards[myBoard].fen : '';
  useEffect(() => setArmed(null), [myFen, g.id]);

  const finish = g.result
    ? {
        victor: g.result.winner ? `${teamName(g.result.winner)} wins` : g.result.reason === 'aborted' ? 'Aborted' : 'Draw',
        reason: resultReason(g.result, 'bughouse'),
        key: `${g.id}-end`,
      }
    : null;

  return (
    <div className="bug-boards">
      {order.map((b, i) => {
        const board: BugBoard = g.boards[b];
        const orientation = bugColorFor(viewTeam, b, g.aIsWhite) === 'w' ? 'white' : 'black';
        const bottom: Side = orientation === 'white' ? 'w' : 'b';
        const top = otherSide(bottom);
        const turn = turnOf(board.fen);
        const running = (s: Side) => live && started && !paused && turn === s;
        const ms = (s: Side) => clockLeft(g.clocks[b], s, running(s), at);
        const holder = (s: Side) => {
          const seat = bugSeatFor(b, s, g.aIsWhite);
          return { team: seat.team, player: seatHolder(view, seat.team, seat.slot) };
        };
        const iAmHere = myBoard === b;
        const myColor = iAmHere && mine?.team ? bugColorFor(mine.team, mine.slot, g.aIsWhite) : null;
        const myTurn = iAmHere && live && started && !paused && turn === myColor;
        const usable = myTurn && myColor ? new Set(HAND_TYPES.filter((t) => legalDrops(board, t).length > 0)) : null;
        const armedHere = armed && armed.board === b && myTurn ? armed : null;
        const letterFor = (t: HandType) => (myColor === 'w' ? t.toUpperCase() : t);
        const armedDrop = armedHere ? { letter: letterFor(armedHere.type), squares: legalDrops(board, armedHere.type) } : null;
        const drop = (t: HandType, sq: string) => {
          ctrl.dispatch({ t: 'move', board: b, uci: dropUci(t, sq) });
          setArmed(null);
        };
        const stuck = myTurn && !canAct(board);
        const label = iAmHere ? 'Your board' : myBoard != null ? "Partner's board" : `Board ${b + 1}`;

        const stripFor = (s: Side) => {
          const h = holder(s);
          const isMine = iAmHere && s === myColor;
          return (
            <Strip
              player={h.player}
              team={h.team}
              side={s}
              ms={ms(s)}
              running={running(s)}
              hand={board.hands[s]}
              snapAvatars={snap.avatars}
              isMe={h.player?.id === snap.myId}
              tray={
                <HandTray
                  hand={board.hands[s]}
                  side={s}
                  usable={isMine ? usable ?? new Set() : null}
                  armed={isMine && armedHere ? armedHere.type : null}
                  onArm={(t) => setArmed(t ? { board: b, type: t } : null)}
                  dragLetter={letterFor}
                />
              }
            />
          );
        };

        return (
          <section key={b} className={`bug-board-panel${i === 0 ? ' primary' : ' secondary'}`} data-bug-board={b}>
            <div className="bug-board-label">
              <span className="label-caps">{label}</span>
              <span className="muted small mono">Board {b + 1}</span>
            </div>
            {stripFor(top)}
            <PartyBoard
              boardId={`bug-${b}`}
              fen={board.fen}
              orientation={orientation}
              interactive={myTurn}
              onMove={(uci) => ctrl.dispatch({ t: 'move', board: b, uci })}
              lastMove={board.lastMove}
              armedDrop={armedDrop}
              onDrop={(sq) => armedHere && drop(armedHere.type, sq)}
              onCancelDrop={() => setArmed(null)}
              onSpawnDrop={
                myTurn
                  ? (letter: PieceLetter, sq: string) => {
                      const t = letter.toLowerCase() as HandType;
                      if (legalDrops(board, t).includes(sq)) drop(t, sq);
                      else setArmed(null);
                    }
                  : undefined
              }
              countdown={countdown}
              paused={paused ? g.pause?.reason ?? 'Paused' : null}
              finish={finish}
            />
            {stripFor(bottom)}
            {stuck && <div className="party-hint">No legal move — wait for your partner to send you a piece.</div>}
            {myTurn && !stuck && <div className="party-hint mine">Your move{usable && usable.size > 0 ? ' — or drop a piece from your hand' : ''}.</div>}
          </section>
        );
      })}
    </div>
  );
}
