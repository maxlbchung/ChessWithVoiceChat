// Bughouse board engine (one of the two boards). Pure, chess.js-backed.
//
// Rules implemented (standard bughouse):
// - A capture sends the captured piece to the capturer's PARTNER, who plays
//   the opposite colour on the other board, so it joins the hand of
//   `otherSide(capturer)` on the other board (the room reducer does the
//   cross-board hop; this module reports what was captured).
// - On your turn you may drop a piece from your hand onto any empty square
//   instead of moving. Pawns may not be dropped on the 1st or 8th rank. A
//   drop may give check or even mate. A pawn dropped on its 2nd rank may
//   still double-step (chess.js decides that from the rank).
// - Promoted pieces are tracked by square and revert to pawns when captured.
// - Checkmate is only declared when no move AND no drop of ANY piece could
//   get out of check (the usual bughouse convention: if a drop could block,
//   you may wait for your partner to send a piece while your clock runs).
// - There is no stalemate: a side with no legal move simply waits for a
//   piece to drop. Repetition / 50-move / insufficient-material draws don't
//   apply either (reserves make them meaningless).
//
// Drop moves travel as standard bughouse notation `N@f3` (pseudo-UCI, like
// the hero `!F<sq>` codes elsewhere in the app).

import { applyUci, load, otherSide, turnOf, START_FEN, type Side } from './chessCore.ts';

export type HandType = 'p' | 'n' | 'b' | 'r' | 'q';
// Display order: most valuable first.
export const HAND_TYPES: HandType[] = ['q', 'r', 'b', 'n', 'p'];
export type Hand = Record<HandType, number>;

export type BugBoard = {
  fen: string;
  // Squares currently holding a piece that reached its rank by promotion.
  promoted: string[];
  // Pieces in hand for each colour on THIS board.
  hands: { w: Hand; b: Hand };
  // `from` is null for a drop.
  lastMove: { from: string | null; to: string } | null;
  // Move list in SAN; drops as "N@f3".
  log: string[];
};

export type BugMoveKind = 'move' | 'capture' | 'castle' | 'drop' | 'promote';

export type BugApplied = {
  board: BugBoard;
  side: Side;
  // Piece type to hand to the partner, already demoted ('p') if it had been
  // promoted. Null when nothing was captured.
  captured: HandType | null;
  check: boolean;
  mate: boolean;
  kind: BugMoveKind;
  san: string;
};

const FILES = 'abcdefgh';

export function emptyHand(): Hand {
  return { p: 0, n: 0, b: 0, r: 0, q: 0 };
}

export function initialBugBoard(): BugBoard {
  return {
    fen: START_FEN,
    promoted: [],
    hands: { w: emptyHand(), b: emptyHand() },
    lastMove: null,
    log: [],
  };
}

export function handCount(h: Hand): number {
  return h.p + h.n + h.b + h.r + h.q;
}

export function addToHand(board: BugBoard, side: Side, type: HandType): BugBoard {
  const hand = { ...board.hands[side], [type]: board.hands[side][type] + 1 };
  return { ...board, hands: { ...board.hands, [side]: hand } };
}

export function isDropUci(uci: string): boolean {
  return /^[PNBRQ]@[a-h][1-8]$/.test(uci);
}

export function dropUci(type: HandType, sq: string): string {
  return `${type.toUpperCase()}@${sq}`;
}

export function parseDrop(uci: string): { type: HandType; sq: string } | null {
  if (!isDropUci(uci)) return null;
  return { type: uci[0].toLowerCase() as HandType, sq: uci.slice(2) };
}

function allSquares(): string[] {
  const out: string[] = [];
  for (let r = 8; r >= 1; r--) for (let f = 0; f < 8; f++) out.push(`${FILES[f]}${r}`);
  return out;
}
const ALL_SQUARES = allSquares();

// Squares where the side to move could legally drop a `type` piece (hand
// count is NOT checked here — see `legalDrops`). Not in check: every empty
// square (a drop can never expose your own king). In check: only squares
// where the dropped piece blocks every checking line.
export function dropSquares(fen: string, type: HandType): string[] {
  const c = load(fen);
  const side = c.turn() as Side;
  let empties = ALL_SQUARES.filter((sq) => !c.get(sq as never));
  if (type === 'p') empties = empties.filter((sq) => sq[1] !== '1' && sq[1] !== '8');
  if (!c.inCheck()) return empties;
  const out: string[] = [];
  for (const sq of empties) {
    c.put({ type, color: side }, sq as never);
    if (!c.inCheck()) out.push(sq);
    c.remove(sq as never);
  }
  return out;
}

// Drops the side to move can actually make right now (has the piece in hand).
export function legalDrops(board: BugBoard, type: HandType): string[] {
  const side = turnOf(board.fen);
  if (board.hands[side][type] <= 0) return [];
  return dropSquares(board.fen, type);
}

// Bughouse mate: in check, no legal board move, and no square where a drop
// of any piece (owned or not) would block.
export function isBugMate(fen: string): boolean {
  const c = load(fen);
  if (!c.inCheck()) return false;
  if (c.moves().length > 0) return false;
  return dropSquares(fen, 'n').length === 0;
}

// Whether the side to move has anything to do right now (a board move or a
// drop from hand). False means "wait for your partner to send a piece".
export function canAct(board: BugBoard): boolean {
  const c = load(board.fen);
  if (c.moves().length > 0) return true;
  const side = c.turn() as Side;
  return HAND_TYPES.some((t) => board.hands[side][t] > 0 && dropSquares(board.fen, t).length > 0);
}

function withMateMark(san: string, check: boolean, mate: boolean): string {
  const base = san.replace(/[+#]$/, '');
  return base + (mate ? '#' : check ? '+' : '');
}

export function applyBugUci(board: BugBoard, uci: string): BugApplied | null {
  const side = turnOf(board.fen);
  const drop = parseDrop(uci);
  if (drop) {
    if (board.hands[side][drop.type] <= 0) return null;
    if (!dropSquares(board.fen, drop.type).includes(drop.sq)) return null;
    const c = load(board.fen);
    c.put({ type: drop.type, color: side }, drop.sq as never);
    const t = c.fen().split(' ');
    t[1] = otherSide(side);
    t[3] = '-';
    t[4] = String(Number(t[4] || '0') + 1);
    if (side === 'b') t[5] = String(Number(t[5] || '1') + 1);
    const fen = t.join(' ');
    const check = load(fen).inCheck();
    const mate = check && isBugMate(fen);
    const hand = { ...board.hands[side], [drop.type]: board.hands[side][drop.type] - 1 };
    const san = withMateMark(dropUci(drop.type, drop.sq), check, mate);
    return {
      board: {
        fen,
        promoted: board.promoted,
        hands: { ...board.hands, [side]: hand },
        lastMove: { from: null, to: drop.sq },
        log: [...board.log, san],
      },
      side,
      captured: null,
      check,
      mate,
      kind: 'drop',
      san,
    };
  }

  const applied = applyUci(board.fen, uci);
  if (!applied) return null;
  const mv = applied.move;
  let promoted = board.promoted.slice();
  let captured: HandType | null = null;
  if (mv.captured) {
    const capSq = mv.isEnPassant ? `${mv.to[0]}${mv.from[1]}` : mv.to;
    const wasPromoted = promoted.includes(capSq);
    captured = wasPromoted ? 'p' : (mv.captured as HandType);
    promoted = promoted.filter((s) => s !== capSq);
  }
  if (promoted.includes(mv.from)) {
    promoted = promoted.filter((s) => s !== mv.from);
    promoted.push(mv.to);
  }
  if (mv.promotion) promoted.push(mv.to);
  const mate = applied.check && isBugMate(applied.fen);
  const san = withMateMark(mv.san, applied.check, mate);
  const kind: BugMoveKind = mv.promotion
    ? 'promote'
    : mv.isCastle
      ? 'castle'
      : mv.isCapture
        ? 'capture'
        : 'move';
  return {
    board: {
      fen: applied.fen,
      promoted,
      hands: board.hands,
      lastMove: { from: mv.from, to: mv.to },
      log: [...board.log, san],
    },
    side,
    captured,
    check: applied.check,
    mate,
    kind,
    san,
  };
}

