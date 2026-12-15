// Shared chess helpers for the Party modes (Bughouse, Mind and Hand, Voting).
//
// Every party board is a plain FEN string plus mode-specific extras; legality
// is delegated to chess.js (like setupChess / secretChess / sweeperChess).
// This module stays pure and DOM-free so the host reducer and the smoke test
// (scripts/test-party-engine.ts, run under `node --experimental-strip-types`)
// can share it. Relative imports therefore carry an explicit `.ts`.

import { Chess, type Move as ChessJsMove } from 'chess.js';
import type { Piece, PieceLetter } from '../mergeChess';

export type Side = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const PIECE_NAMES: Record<PieceType, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

export function otherSide(s: Side): Side {
  return s === 'w' ? 'b' : 'w';
}

export function turnOf(fen: string): Side {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

// Position identity for repetition counting: placement, side to move,
// castling and en-passant (chess.js only prints an ep square when a capture
// is actually possible, which is what the repetition rule wants).
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

// chess.js throws on an invalid FEN unless validation is skipped. Bughouse
// positions are legal chess positions but can carry, e.g., nine knights, so
// party code always loads its own FENs unvalidated.
export function load(fen: string): Chess {
  return new Chess(fen, { skipValidation: true });
}

// FEN → the 64-entry board MergeBoard renders (index 0 = a8, 63 = h1).
export function fenToBoard(fen: string): (Piece | null)[] {
  const out: (Piece | null)[] = [];
  const placement = fen.split(' ')[0];
  for (const ch of placement) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') {
      for (let i = 0; i < Number(ch); i++) out.push(null);
      continue;
    }
    const color: Side = ch === ch.toUpperCase() ? 'w' : 'b';
    out.push({ color, letter: ch as PieceLetter });
  }
  while (out.length < 64) out.push(null);
  return out.slice(0, 64);
}

export type PartyMove = {
  from: string;
  to: string;
  uci: string;
  san: string;
  piece: PieceType;
  color: Side;
  captured?: PieceType;
  promotion?: PieceType;
  isCapture: boolean;
  isCastle: boolean;
  isEnPassant: boolean;
};

function toPartyMove(m: ChessJsMove): PartyMove {
  return {
    from: m.from,
    to: m.to,
    uci: m.from + m.to + (m.promotion ?? ''),
    san: m.san,
    piece: m.piece as PieceType,
    color: m.color as Side,
    captured: m.captured as PieceType | undefined,
    promotion: m.promotion as PieceType | undefined,
    isCapture: !!m.captured,
    isCastle: m.isKingsideCastle() || m.isQueensideCastle(),
    isEnPassant: m.isEnPassant(),
  };
}

export function legalMoves(fen: string): PartyMove[] {
  return load(fen).moves({ verbose: true }).map(toPartyMove);
}

export function legalMovesFrom(fen: string, from: string): PartyMove[] {
  return load(fen)
    .moves({ verbose: true, square: from as never })
    .map(toPartyMove);
}

export function parseUci(uci: string): { from: string; to: string; promotion?: PieceType } | null {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!m) return null;
  return { from: m[1], to: m[2], promotion: m[3] as PieceType | undefined };
}

export type AppliedMove = {
  fen: string;
  move: PartyMove;
  check: boolean;
};

// Plays a UCI move on a FEN. Returns null when the move is illegal. A pawn
// reaching the last rank with no promotion suffix is rejected rather than
// auto-queened — the UI always asks.
export function applyUci(fen: string, uci: string): AppliedMove | null {
  const p = parseUci(uci);
  if (!p) return null;
  const c = load(fen);
  let m: ChessJsMove;
  try {
    m = c.move({ from: p.from, to: p.to, promotion: p.promotion });
  } catch {
    return null;
  }
  if (!m) return null;
  // chess.js silently ignores a promotion suffix on a non-promoting move;
  // treat that as malformed so votes/moves stay canonical.
  if (p.promotion && !m.promotion) return null;
  return { fen: c.fen(), move: toPartyMove(m), check: c.inCheck() };
}

export function isPromotionMove(fen: string, from: string, to: string): boolean {
  return legalMovesFrom(fen, from).some((m) => m.to === to && !!m.promotion);
}

export type StdEnd = 'checkmate' | 'stalemate' | 'insufficient' | 'fifty-move' | 'threefold';

// Standard-chess game end for Mind and Hand and Voting. `history` holds the
// positionKey of every position reached so far (including the current one).
export function standardEnd(fen: string, history: string[]): StdEnd | null {
  const c = load(fen);
  if (c.isCheckmate()) return 'checkmate';
  if (c.isStalemate()) return 'stalemate';
  if (c.isInsufficientMaterial()) return 'insufficient';
  if (c.isDrawByFiftyMoves()) return 'fifty-move';
  const key = positionKey(fen);
  let n = 0;
  for (const h of history) if (h === key) n++;
  if (n >= 3) return 'threefold';
  return null;
}

export function inCheck(fen: string): boolean {
  return load(fen).inCheck();
}

export function kingSquare(fen: string, side: Side): string | null {
  const sq = load(fen).findPiece({ type: 'k', color: side });
  return sq[0] ?? null;
}
