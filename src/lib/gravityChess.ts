// Gravity chess — standard chess rules, plus one new law: every piece except a
// pawn is pulled toward its own back rank. After each move, any non-pawn piece
// with an empty square below it drops straight down until it rests on another
// piece or on the board edge (no sideways momentum). Pawns never fall, so they
// are the only fixed supports. Knights still jump, kings fall too, and a
// checkmate is an ordinary checkmate on the settled board.
//
// The class below is a drop-in for the chess.js subset the game pages use
// (turn / fen / get / board / moves / move / isCheck / isCheckmate / …), so
// GravityGame.tsx can be a copy of Game.tsx. Every move result additionally
// carries `falls`: the pieces that dropped, in board order, for animation.
//
// Board: flat 64 array in the house convention — index 0 = a8, 63 = h1.

export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type Piece = { type: PieceType; color: Color };
export type Fall = { from: string; to: string };

type Cell = Piece | null;
type Pos = {
  board: Cell[];
  turn: Color;
  // Subset of "KQkq" still available for castling.
  castle: string;
  // Index of the square a double-pushed pawn skipped over, or -1.
  ep: number;
  half: number;
  full: number;
};
type Cand = { from: number; to: number; promo?: PieceType; ep?: boolean; castle?: 'k' | 'q' };
type Resolved = { next: Pos; captured?: PieceType; falls: Fall[]; double: boolean };
type Legal = { cand: Cand; res: Resolved };

export const GRAVITY_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const FILES = 'abcdefgh';
const KNIGHT: [number, number][] = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING: [number, number][] = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ORTHO: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG: [number, number][] = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

export function squareIndex(sq: string): number {
  return (8 - Number(sq[1])) * 8 + FILES.indexOf(sq[0]);
}

export function indexSquare(i: number): string {
  return FILES[i & 7] + (8 - (i >> 3));
}

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

// ------------------------------------------------------------------
// Gravity
// ------------------------------------------------------------------

// The square a piece drops to, or -1 when it is already on the edge.
function dropTarget(i: number, color: Color): number {
  const row = i >> 3;
  if (color === 'w') return row < 7 ? i + 8 : -1;
  return row > 0 ? i - 8 : -1;
}

// Drops every non-pawn piece until it rests on something or the edge. Mutates
// `board` and returns the pieces that moved, as origin → resting square.
// Scan order is fixed (ascending index), so both peers settle identically.
export function settle(board: Cell[]): Fall[] {
  return settleWith(board, (p) => p.type === 'p');
}

// settle() for boards in the MergeBoard shape ({ color, letter }), e.g. the
// Sandbox. Returns a settled copy; the input is left alone.
export function settleLetterBoard<T extends { color: Color; letter: string }>(
  board: (T | null)[],
): { board: (T | null)[]; falls: Fall[] } {
  const copy = board.slice();
  const falls = settleWith(copy, (p) => p.letter.toUpperCase() === 'P');
  return { board: copy, falls };
}

function settleWith<T extends { color: Color }>(board: (T | null)[], isPawn: (p: T) => boolean): Fall[] {
  const origin = new Map<T, number>();
  board.forEach((p, i) => { if (p) origin.set(p, i); });
  let moved = true;
  while (moved) {
    moved = false;
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p || isPawn(p)) continue;
      const j = dropTarget(i, p.color);
      if (j >= 0 && !board[j]) {
        board[j] = p;
        board[i] = null;
        moved = true;
      }
    }
  }
  const falls: Fall[] = [];
  for (const [piece, from] of origin) {
    const to = board.indexOf(piece);
    if (to !== from) falls.push({ from: indexSquare(from), to: indexSquare(to) });
  }
  return falls;
}

// ------------------------------------------------------------------
// Attacks
// ------------------------------------------------------------------

function attacked(board: Cell[], target: number, by: Color): boolean {
  // No such square (e.g. a side with no king in a Sandbox position).
  if (target < 0 || target > 63) return false;
  const r = target >> 3;
  const c = target & 7;
  const at = (rr: number, cc: number): Cell | undefined =>
    rr < 0 || rr > 7 || cc < 0 || cc > 7 ? undefined : board[rr * 8 + cc];

  // A pawn attacks diagonally forward, i.e. toward the rank it is moving to.
  const pr = by === 'w' ? r + 1 : r - 1;
  for (const dc of [-1, 1]) {
    const p = at(pr, c + dc);
    if (p && p.color === by && p.type === 'p') return true;
  }
  for (const [dr, dc] of KNIGHT) {
    const p = at(r + dr, c + dc);
    if (p && p.color === by && p.type === 'n') return true;
  }
  for (const [dr, dc] of KING) {
    const p = at(r + dr, c + dc);
    if (p && p.color === by && p.type === 'k') return true;
  }
  const ray = (dirs: [number, number][], a: PieceType, b: PieceType): boolean => {
    for (const [dr, dc] of dirs) {
      let rr = r + dr;
      let cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
        const p = board[rr * 8 + cc];
        if (p) {
          if (p.color === by && (p.type === a || p.type === b)) return true;
          break;
        }
        rr += dr;
        cc += dc;
      }
    }
    return false;
  };
  return ray(ORTHO, 'r', 'q') || ray(DIAG, 'b', 'q');
}

function kingIndex(board: Cell[], color: Color): number {
  return board.findIndex((p) => p?.type === 'k' && p.color === color);
}

// ------------------------------------------------------------------
// Move generation (pseudo-legal, then filtered on the settled board)
// ------------------------------------------------------------------

function pushPromoOr(out: Cand[], from: number, to: number, promotes: boolean) {
  if (!promotes) { out.push({ from, to }); return; }
  for (const promo of ['q', 'r', 'b', 'n'] as PieceType[]) out.push({ from, to, promo });
}

function candidates(pos: Pos): Cand[] {
  const { board, turn: me } = pos;
  const opp = other(me);
  const out: Cand[] = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || p.color !== me) continue;
    const r = i >> 3;
    const c = i & 7;

    if (p.type === 'p') {
      const dir = me === 'w' ? -8 : 8;
      const lastRow = me === 'w' ? 0 : 7;
      const startRow = me === 'w' ? 6 : 1;
      const one = i + dir;
      if (one >= 0 && one < 64 && !board[one]) {
        pushPromoOr(out, i, one, one >> 3 === lastRow);
        if (r === startRow && !board[one + dir]) out.push({ from: i, to: one + dir });
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (cc < 0 || cc > 7 || one < 0 || one > 63) continue;
        const t = one + dc;
        const tgt = board[t];
        if (tgt && tgt.color !== me) pushPromoOr(out, i, t, one >> 3 === lastRow);
        else if (!tgt && t === pos.ep) out.push({ from: i, to: t, ep: true });
      }
      continue;
    }

    if (p.type === 'n' || p.type === 'k') {
      for (const [dr, dc] of p.type === 'n' ? KNIGHT : KING) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
        const t = rr * 8 + cc;
        if (board[t]?.color === me) continue;
        out.push({ from: i, to: t });
      }
    }

    if (p.type === 'b' || p.type === 'r' || p.type === 'q') {
      const dirs = p.type === 'b' ? DIAG : p.type === 'r' ? ORTHO : [...ORTHO, ...DIAG];
      for (const [dr, dc] of dirs) {
        let rr = r + dr;
        let cc = c + dc;
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
          const t = rr * 8 + cc;
          const tgt = board[t];
          if (tgt?.color === me) break;
          out.push({ from: i, to: t });
          if (tgt) break;
          rr += dr;
          cc += dc;
        }
      }
    }

    if (p.type === 'k') {
      const home = me === 'w' ? 60 : 4;
      if (i === home && !attacked(board, home, opp)) {
        const kingSide = me === 'w' ? 'K' : 'k';
        const queenSide = me === 'w' ? 'Q' : 'q';
        const rook = (sq: number) => board[sq]?.type === 'r' && board[sq]?.color === me;
        if (
          pos.castle.includes(kingSide) && rook(home + 3) &&
          !board[home + 1] && !board[home + 2] &&
          !attacked(board, home + 1, opp) && !attacked(board, home + 2, opp)
        ) out.push({ from: i, to: home + 2, castle: 'k' });
        if (
          pos.castle.includes(queenSide) && rook(home - 4) &&
          !board[home - 1] && !board[home - 2] && !board[home - 3] &&
          !attacked(board, home - 1, opp) && !attacked(board, home - 2, opp)
        ) out.push({ from: i, to: home - 2, castle: 'q' });
      }
    }
  }
  return out;
}

// Plays one candidate, settles gravity, and reports whether the mover's own
// king is safe on the resulting board.
function resolve(pos: Pos, cand: Cand): Resolved & { legal: boolean } {
  const board = pos.board.slice();
  const mover = board[cand.from] as Piece;
  const me = mover.color;
  let captured: Cell = board[cand.to];
  if (cand.ep) {
    const capIdx = cand.to + (me === 'w' ? 8 : -8);
    captured = board[capIdx];
    board[capIdx] = null;
  }
  board[cand.from] = null;
  if (cand.castle) {
    const row = cand.from & ~7;
    const rookFrom = cand.castle === 'k' ? row + 7 : row;
    const rookTo = cand.castle === 'k' ? row + 5 : row + 3;
    board[rookTo] = board[rookFrom];
    board[rookFrom] = null;
  }
  board[cand.to] = { type: cand.promo ?? mover.type, color: me };

  const falls = settle(board);

  // Castling rights: a king move drops both; a rook leaving or being taken on
  // its corner drops that side.
  let castle = pos.castle;
  if (mover.type === 'k') castle = castle.replace(me === 'w' ? /[KQ]/g : /[kq]/g, '');
  for (const sq of [cand.from, cand.to]) {
    if (sq === 63) castle = castle.replace('K', '');
    if (sq === 56) castle = castle.replace('Q', '');
    if (sq === 7) castle = castle.replace('k', '');
    if (sq === 0) castle = castle.replace('q', '');
  }

  const double = mover.type === 'p' && Math.abs(cand.to - cand.from) === 16;
  let ep = -1;
  if (double) {
    const mid = (cand.from + cand.to) / 2;
    if (!board[mid]) ep = mid;
  }
  const next: Pos = {
    board,
    turn: other(me),
    castle,
    ep,
    half: mover.type === 'p' || captured ? 0 : pos.half + 1,
    full: me === 'b' ? pos.full + 1 : pos.full,
  };
  const king = kingIndex(board, me);
  const legal = king < 0 || !attacked(board, king, other(me));
  return { next, captured: captured?.type, falls, double, legal };
}

function legalMoves(pos: Pos): Legal[] {
  const out: Legal[] = [];
  for (const cand of candidates(pos)) {
    const res = resolve(pos, cand);
    if (res.legal) out.push({ cand, res });
  }
  return out;
}

// ------------------------------------------------------------------
// SAN
// ------------------------------------------------------------------

function sanFor(pos: Pos, { cand, res }: Legal, all: Legal[]): string {
  const mover = pos.board[cand.from] as Piece;
  let s: string;
  if (cand.castle) {
    s = cand.castle === 'k' ? 'O-O' : 'O-O-O';
  } else {
    const isCapture = !!res.captured;
    if (mover.type === 'p') {
      s = isCapture ? FILES[cand.from & 7] + 'x' : '';
    } else {
      s = mover.type.toUpperCase();
      const rivals = all.filter((o) =>
        o.cand.to === cand.to && o.cand.from !== cand.from && pos.board[o.cand.from]?.type === mover.type,
      );
      if (rivals.length) {
        const sameFile = rivals.some((o) => (o.cand.from & 7) === (cand.from & 7));
        const sameRank = rivals.some((o) => (o.cand.from >> 3) === (cand.from >> 3));
        if (!sameFile) s += FILES[cand.from & 7];
        else if (!sameRank) s += String(8 - (cand.from >> 3));
        else s += indexSquare(cand.from);
      }
      if (isCapture) s += 'x';
    }
    s += indexSquare(cand.to);
    if (cand.promo) s += '=' + cand.promo.toUpperCase();
  }
  const next = res.next;
  if (attacked(next.board, kingIndex(next.board, next.turn), other(next.turn))) {
    s += legalMoves(next).length === 0 ? '#' : '+';
  }
  return s;
}

function flagsFor(cand: Cand, res: Resolved): string {
  if (cand.castle) return cand.castle;
  let f = res.captured ? (cand.ep ? 'e' : 'c') : 'n';
  if (res.double) f += 'b';
  if (cand.promo) f += 'p';
  return f;
}

// ------------------------------------------------------------------
// FEN
// ------------------------------------------------------------------

function parseFen(fen: string): { pos: Pos; half: number; full: number } {
  const [placement, turn, castle, ep, half, full] = fen.trim().split(/\s+/);
  const board: Cell[] = new Array(64).fill(null);
  let i = 0;
  for (const ch of placement) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') { i += Number(ch); continue; }
    const color: Color = ch === ch.toUpperCase() ? 'w' : 'b';
    board[i++] = { type: ch.toLowerCase() as PieceType, color };
  }
  const pos: Pos = {
    board,
    turn: turn === 'b' ? 'b' : 'w',
    castle: castle && castle !== '-' ? castle : '',
    ep: ep && ep !== '-' ? squareIndex(ep) : -1,
    half: Number(half) || 0,
    full: Number(full) || 1,
  };
  return { pos, half: pos.half, full: pos.full };
}

function placementOf(board: Cell[]): string {
  let out = '';
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = board[r * 8 + c];
      if (!p) { empty++; continue; }
      if (empty) { out += empty; empty = 0; }
      out += p.color === 'w' ? p.type.toUpperCase() : p.type;
    }
    if (empty) out += empty;
    if (r < 7) out += '/';
  }
  return out;
}

function toFen(pos: Pos): string {
  const ep = pos.ep >= 0 ? indexSquare(pos.ep) : '-';
  return `${placementOf(pos.board)} ${pos.turn} ${pos.castle || '-'} ${ep} ${pos.half} ${pos.full}`;
}

function positionKey(pos: Pos): string {
  return `${placementOf(pos.board)} ${pos.turn} ${pos.castle || '-'} ${pos.ep}`;
}

// ------------------------------------------------------------------
// Public API (chess.js-shaped)
// ------------------------------------------------------------------

export type GravityMove = {
  color: Color;
  from: string;
  to: string;
  piece: PieceType;
  san: string;
  // chess.js-style flags: n normal, c capture, e en passant, b double push,
  // p promotion, k / q castling.
  flags: string;
  captured?: PieceType;
  promotion?: PieceType;
  // Pieces that dropped after this move, origin → resting square.
  falls: Fall[];
  fenAfter: string;
};

export type GravityVerboseMove = Omit<GravityMove, 'falls' | 'fenAfter'>;

export class GravityChess {
  private pos: Pos;
  private log: GravityMove[] = [];
  private keys: string[];

  // `keys` carries earlier position keys (for threefold repetition) when a
  // game is resumed from a snapshot; it must end with this position's key.
  constructor(fen: string = GRAVITY_START_FEN, keys?: string[]) {
    this.pos = parseFen(fen).pos;
    this.keys = keys?.length ? keys.slice() : [positionKey(this.pos)];
  }

  // Position keys so far, oldest first (see the constructor).
  positionKeys(): string[] {
    return this.keys.slice();
  }

  turn(): Color {
    return this.pos.turn;
  }

  fen(): string {
    return toFen(this.pos);
  }

  get(square: string): Piece | undefined {
    const p = this.pos.board[squareIndex(square)];
    return p ? { type: p.type, color: p.color } : undefined;
  }

  // Rows from rank 8 down to rank 1, like chess.js.
  board(): ({ type: PieceType; color: Color; square: string } | null)[][] {
    const rows: ({ type: PieceType; color: Color; square: string } | null)[][] = [];
    for (let r = 0; r < 8; r++) {
      const row: ({ type: PieceType; color: Color; square: string } | null)[] = [];
      for (let c = 0; c < 8; c++) {
        const i = r * 8 + c;
        const p = this.pos.board[i];
        row.push(p ? { type: p.type, color: p.color, square: indexSquare(i) } : null);
      }
      rows.push(row);
    }
    return rows;
  }

  moves(): string[];
  moves(opts: { square?: string; verbose: true }): GravityVerboseMove[];
  moves(opts: { square?: string; verbose?: false }): string[];
  moves(opts?: { square?: string; verbose?: boolean }): string[] | GravityVerboseMove[] {
    const all = this.describe();
    const picked = opts?.square
      ? all.filter((m) => m.from === opts.square)
      : all;
    if (!opts?.verbose) return picked.map((m) => m.san);
    return picked.map(({ falls: _f, fenAfter: _a, ...rest }) => rest);
  }

  // Accepts {from,to,promotion}, UCI ("e7e8q") or SAN ("Nf3"). Throws on an
  // illegal move, like chess.js.
  move(arg: string | { from: string; to: string; promotion?: string }): GravityMove {
    const legal = this.describe();
    let chosen: GravityMove | undefined;
    if (typeof arg === 'string') {
      const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(arg);
      chosen = uci
        ? legal.find((m) => m.from + m.to + (m.promotion ?? '') === arg)
        : legal.find((m) => stripSuffix(m.san) === stripSuffix(arg));
    } else {
      const candidates = legal.filter((m) => m.from === arg.from && m.to === arg.to);
      const want = arg.promotion?.toLowerCase();
      chosen = candidates.find((m) => m.promotion === want) ?? candidates.find((m) => m.promotion === 'q') ?? candidates[0];
    }
    if (!chosen) throw new Error(`Illegal move: ${typeof arg === 'string' ? arg : `${arg.from}${arg.to}`}`);
    this.pos = parsePosFromFen(chosen.fenAfter);
    this.keys.push(positionKey(this.pos));
    this.log.push(chosen);
    return chosen;
  }

  history(): string[] {
    return this.log.map((m) => m.san);
  }

  isCheck(): boolean {
    return attacked(this.pos.board, kingIndex(this.pos.board, this.pos.turn), other(this.pos.turn));
  }

  isCheckmate(): boolean {
    return this.isCheck() && legalMoves(this.pos).length === 0;
  }

  isStalemate(): boolean {
    return !this.isCheck() && legalMoves(this.pos).length === 0;
  }

  isThreefoldRepetition(): boolean {
    const last = this.keys[this.keys.length - 1];
    return this.keys.filter((k) => k === last).length >= 3;
  }

  // Fifty-move rule only; the other draws have their own checks.
  isDraw(): boolean {
    return this.pos.half >= 100;
  }

  isInsufficientMaterial(): boolean {
    const minors: PieceType[] = [];
    const bishopSquareColours = new Set<number>();
    for (let i = 0; i < 64; i++) {
      const p = this.pos.board[i];
      if (!p || p.type === 'k') continue;
      if (p.type === 'p' || p.type === 'r' || p.type === 'q') return false;
      minors.push(p.type);
      if (p.type === 'b') bishopSquareColours.add(((i >> 3) + (i & 7)) % 2);
    }
    if (minors.length <= 1) return true;
    return minors.every((t) => t === 'b') && bishopSquareColours.size === 1;
  }

  private describe(): GravityMove[] {
    const pos = this.pos;
    const all = legalMoves(pos);
    return all.map((entry) => {
      const { cand, res } = entry;
      const mover = pos.board[cand.from] as Piece;
      return {
        color: mover.color,
        from: indexSquare(cand.from),
        to: indexSquare(cand.to),
        piece: mover.type,
        san: sanFor(pos, entry, all),
        flags: flagsFor(cand, res),
        captured: res.captured,
        promotion: cand.promo,
        falls: res.falls,
        fenAfter: toFen(res.next),
      };
    });
  }
}

function parsePosFromFen(fen: string): Pos {
  return parseFen(fen).pos;
}

function stripSuffix(san: string): string {
  return san.replace(/[+#]$/, '');
}

// ------------------------------------------------------------------
// Snapshot API (free play / Sandbox): immutable states + per-ply results,
// the same shape the other variant engines use.
// ------------------------------------------------------------------

export type GravityBoardPiece = { color: Color; letter: string };

export type GravityState = {
  fen: string;
  // Position keys up to and including this one (threefold repetition).
  keys: string[];
  board: (GravityBoardPiece | null)[];
  turn: Color;
};

export type GravityResult = GravityMove & {
  uci: string;
  check: boolean;
  checkmate: boolean;
  stalemate: boolean;
  threefold: boolean;
  insufficient: boolean;
  fiftyMove: boolean;
};

function snapshot(g: GravityChess): GravityState {
  const board: (GravityBoardPiece | null)[] = [];
  for (const row of g.board()) {
    for (const c of row) board.push(c ? { color: c.color, letter: c.color === 'w' ? c.type.toUpperCase() : c.type } : null);
  }
  return { fen: g.fen(), keys: g.positionKeys(), board, turn: g.turn() };
}

// FEN for a freeform board (Sandbox): `turn` to move, optional en-passant
// square, no castling (the Sandbox moves one piece at a time).
export function gravityFenFromBoard(
  board: ({ color: Color; letter: string } | null)[],
  turn: Color,
  enPassant: string | null = null,
): string {
  const cells: Cell[] = board.map((p) => (p ? { type: p.letter.toLowerCase() as PieceType, color: p.color } : null));
  return `${placementOf(cells)} ${turn} - ${enPassant ?? '-'} 0 1`;
}

export function gravityInitial(fen: string = GRAVITY_START_FEN): GravityState {
  return snapshot(new GravityChess(fen));
}

export function gravityLegal(s: GravityState, from: string): { to: string; isCapture: boolean; promotion?: PieceType }[] {
  const seen = new Set<string>();
  const out: { to: string; isCapture: boolean }[] = [];
  for (const m of new GravityChess(s.fen, s.keys).moves({ square: from, verbose: true })) {
    if (seen.has(m.to)) continue; // promotions list one target four times
    seen.add(m.to);
    out.push({ to: m.to, isCapture: !!m.captured });
  }
  return out;
}

// `uci` is from+to plus an optional promotion letter (either case).
export function gravityApply(s: GravityState, uci: string): { state: GravityState; result: GravityResult } | null {
  const g = new GravityChess(s.fen, s.keys);
  let mv: GravityMove;
  try {
    mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4]?.toLowerCase() });
  } catch {
    return null;
  }
  const result: GravityResult = {
    ...mv,
    uci: mv.from + mv.to + (mv.promotion ?? ''),
    check: g.isCheck(),
    checkmate: g.isCheckmate(),
    stalemate: g.isStalemate(),
    threefold: g.isThreefoldRepetition(),
    insufficient: g.isInsufficientMaterial(),
    fiftyMove: g.isDraw(),
  };
  return { state: snapshot(g), result };
}

// ------------------------------------------------------------------
// Board motion (MergeBoard slideMoves) for one move
// ------------------------------------------------------------------

export type GravitySlide = { from: string; to: string; fall?: boolean; via?: string };

// The mover slides onto `to` when `slideMover` (a click, or an opponent's
// move); a drag already shows it there. A mover that also dropped hops to `to`
// and falls from there. Every other piece that dropped falls from its old
// square. A castling rook slides beside the king along with it.
export function gravityMotion(
  m: Pick<GravityMove, 'falls' | 'flags'>,
  from: string,
  to: string,
  slideMover: boolean,
): GravitySlide[] {
  const out: GravitySlide[] = [];
  const moverFell = m.falls.find((f) => f.from === to);
  if (moverFell) {
    out.push(slideMover
      ? { from, to: moverFell.to, fall: true, via: to }
      : { from: to, to: moverFell.to, fall: true });
  } else if (slideMover) {
    out.push({ from, to });
    const rank = to[1];
    if (m.flags.includes('k')) out.push({ from: `h${rank}`, to: `f${rank}` });
    else if (m.flags.includes('q')) out.push({ from: `a${rank}`, to: `d${rank}` });
  }
  for (const f of m.falls) {
    if (f !== moverFell) out.push({ from: f.from, to: f.to, fall: true });
  }
  return out;
}
