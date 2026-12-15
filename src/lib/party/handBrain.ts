// Mind and Hand (a.k.a. Hand and Brain) — piece-type filtering. Pure.
//
// Each turn the team's "mind" names a piece type; the "hand" must then move
// any one piece of that type to any legal square. A type with no legal move
// can't be named (the UI greys it out and the host rejects it). Once named,
// the pick is binding for that turn.

import { legalMoves, parseUci, load, type PartyMove, type PieceType } from './chessCore.ts';

// Picker order shown to the mind.
export const MIND_TYPES: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k'];

// Piece types (of the side to move) that have at least one legal move.
export function movableTypes(fen: string): PieceType[] {
  const seen = new Set<PieceType>();
  for (const m of legalMoves(fen)) seen.add(m.piece);
  return MIND_TYPES.filter((t) => seen.has(t));
}

export function movesOfType(fen: string, type: PieceType): PartyMove[] {
  return legalMoves(fen).filter((m) => m.piece === type);
}

// Squares holding a piece of `type` (side to move) that can legally move.
export function movableSquaresOfType(fen: string, type: PieceType): string[] {
  return Array.from(new Set(movesOfType(fen, type).map((m) => m.from)));
}

export function moveMatchesType(fen: string, uci: string, type: PieceType): boolean {
  const p = parseUci(uci);
  if (!p) return false;
  const piece = load(fen).get(p.from as never);
  return !!piece && piece.type === type;
}

// Which seat (0 / 1 within the team) is the mind on the team's n-th turn
// (0-based). With `swap`, the roles alternate every move; otherwise seat 0
// is always the mind and seat 1 always the hand.
export function mindSlotFor(teamTurnIndex: number, swap: boolean): 0 | 1 {
  if (!swap) return 0;
  return (teamTurnIndex % 2) as 0 | 1;
}

// A team's 0-based turn index from the FEN's fullmove counter (games always
// start from the standard position, so white's and black's n-th moves both
// happen during fullmove n).
export function teamTurnIndex(fen: string): number {
  const full = Number(fen.split(' ')[5] || '1');
  return Math.max(0, full - 1);
}
