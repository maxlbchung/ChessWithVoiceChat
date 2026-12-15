// Host-authoritative party room: a pure reducer over RoomState.
//
// The host (src/lib/party/controller.ts) is the only place this runs. Every
// player action — including the host's own — goes through `reduce()`, which
// validates it against the actor's seat and the current position; timers
// (clock flags, vote deadlines) go through `tick()`; joins and disconnects
// through `addPlayer()` / `disconnectPlayer()`. Time and randomness are
// injected (`Ctx`) so the logic is deterministic under test.

import { addToHand, applyBugUci, initialBugBoard } from './bughouse.ts';
import {
  applyUci,
  legalMoves,
  otherSide,
  positionKey,
  standardEnd,
  START_FEN,
  turnOf,
  PIECE_NAMES,
  type Side,
} from './chessCore.ts';
import { mindSlotFor, moveMatchesType, movableTypes, teamTurnIndex } from './handBrain.ts';
import { decideVote, everyoneVoted, isMajority } from './voting.ts';
import {
  DEFAULT_SETTINGS,
  MAX_PARTY_PLAYERS,
  type BughouseGame,
  type ClockState,
  type HandBrainGame,
  type PartyAction,
  type PartyEventKind,
  type PartyGame,
  type PartyMode,
  type PartyPlayer,
  type PartyResult,
  type PartySettings,
  type RoomState,
  type RoomView,
  type TeamId,
  type VotingGame,
} from './types.ts';

export type Ctx = { now: number; rng: () => number };
export type ReduceResult = { room: RoomState; error?: string };

export const START_COUNTDOWN_MS = 3000;
const CHAT_CAP = 80;

// ── Teams & seats ────────────────────────────────────────────────────────

export function teamName(t: TeamId): string {
  return t === 'A' ? 'Indigo' : 'Sienna';
}

export function otherTeam(t: TeamId): TeamId {
  return t === 'A' ? 'B' : 'A';
}

export function isSeatMode(mode: PartyMode): boolean {
  return mode !== 'voting';
}

export const MODE_LABELS: Record<PartyMode, string> = {
  bughouse: 'Bughouse',
  handbrain: 'Mind and Hand',
  voting: 'Voting Chess',
};

// Bughouse: seat 0 of each team is on board 1, seat 1 on board 2. Partners
// play opposite colours: with aIsWhite, team A is white on board 1 and black
// on board 2 (team B the reverse).
export function bugColorFor(team: TeamId, slot: number, aIsWhite: boolean): Side {
  return ((slot === 0) === aIsWhite) === (team === 'A') ? 'w' : 'b';
}

export function bugSeatFor(board: 0 | 1, side: Side, aIsWhite: boolean): { team: TeamId; slot: number } {
  const team: TeamId = ((board === 0) === aIsWhite) === (side === 'w') ? 'A' : 'B';
  return { team, slot: board };
}

// Single-board modes.
export function teamOfSide(side: Side, aIsWhite: boolean): TeamId {
  return (side === 'w') === aIsWhite ? 'A' : 'B';
}

export function sideOfTeam(team: TeamId, aIsWhite: boolean): Side {
  return (team === 'A') === aIsWhite ? 'w' : 'b';
}

export function seatHolder(room: RoomState, team: TeamId, slot: number): PartyPlayer | undefined {
  return room.players.find((p) => p.team === team && p.slot === slot);
}

const SEAT_ORDER: { team: TeamId; slot: number }[] = [
  { team: 'A', slot: 0 },
  { team: 'B', slot: 0 },
  { team: 'A', slot: 1 },
  { team: 'B', slot: 1 },
];

export function teamMembers(room: RoomState, team: TeamId, connectedOnly = false): PartyPlayer[] {
  return room.players.filter((p) => p.team === team && (!connectedOnly || p.connected));
}

function vacantSeats(room: RoomState): { team: TeamId; slot: number }[] {
  return SEAT_ORDER.filter(({ team, slot }) => {
    const h = seatHolder(room, team, slot);
    return !h || !h.connected;
  });
}

// Mind and Hand roles for a team, for its current (if it's to move) or next
// turn.
export function handBrainRoles(g: HandBrainGame, team: TeamId): { mindSlot: 0 | 1; handSlot: 0 | 1 } {
  const side = sideOfTeam(team, g.aIsWhite);
  const toMove = turnOf(g.fen);
  // White's n-th move and black's n-th move both happen in fullmove n; when
  // black is to move, white's next move is already in fullmove n+1.
  const idx = teamTurnIndex(g.fen) + (toMove === 'b' && side === 'w' ? 1 : 0);
  const mindSlot = mindSlotFor(idx, g.swap);
  return { mindSlot, handSlot: (1 - mindSlot) as 0 | 1 };
}

// Null when the host may start (or rematch); otherwise why not.
export function startProblem(room: RoomState): string | null {
  if (isSeatMode(room.settings.mode)) {
    for (const { team, slot } of SEAT_ORDER) {
      const h = seatHolder(room, team, slot);
      if (!h) return 'Fill all four seats to start.';
      if (!h.connected) return `${h.handle} is disconnected.`;
    }
    return null;
  }
  if (teamMembers(room, 'A', true).length === 0 || teamMembers(room, 'B', true).length === 0) {
    return 'Each team needs at least one player.';
  }
  return null;
}

// ── Room lifecycle ───────────────────────────────────────────────────────

type PlayerInfo = { id: string; peerId: string; handle: string; rating: number };

function touch(room: RoomState): RoomState {
  return { ...room, seq: room.seq + 1 };
}

function sysChat(room: RoomState, text: string, now: number): RoomState {
  const id = room.chatSeq + 1;
  const chat = [...room.chat, { id, from: null, handle: '', text, at: now }].slice(-CHAT_CAP);
  return { ...room, chat, chatSeq: id };
}

function setPlayer(room: RoomState, id: string, patch: Partial<PartyPlayer>): RoomState {
  return { ...room, players: room.players.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

export function createRoom(code: string, host: PlayerInfo, now: number): RoomState {
  const room: RoomState = {
    code,
    hostId: host.id,
    players: [],
    settings: { ...DEFAULT_SETTINGS },
    phase: 'lobby',
    game: null,
    chat: [],
    chatSeq: 0,
    gamesPlayed: 0,
    score: { A: 0, B: 0 },
    seq: 0,
  };
  return addPlayer(room, host, now).room;
}

function firstFreeSeat(room: RoomState): { team: TeamId; slot: number } | null {
  if (isSeatMode(room.settings.mode)) {
    return SEAT_ORDER.find(({ team, slot }) => !seatHolder(room, team, slot)) ?? null;
  }
  const a = teamMembers(room, 'A').length;
  const b = teamMembers(room, 'B').length;
  return { team: b < a ? 'B' : 'A', slot: 0 };
}

// A player connects: new arrivals are auto-seated in the lobby (spectators
// mid-game); a returning client id reclaims its old player and seat.
export function addPlayer(room: RoomState, info: PlayerInfo, now: number): ReduceResult {
  const existing = room.players.find((p) => p.id === info.id);
  if (existing) {
    let next = setPlayer(room, info.id, {
      peerId: info.peerId,
      handle: info.handle,
      rating: info.rating,
      connected: true,
    });
    if (!existing.connected) next = sysChat(next, `${info.handle} reconnected`, now);
    next = maybeAutoResume(next, now);
    return { room: touch(next) };
  }
  if (room.players.length >= MAX_PARTY_PLAYERS) return { room, error: 'full' };
  const seat = room.phase === 'lobby' ? firstFreeSeat(room) : null;
  const player: PartyPlayer = {
    id: info.id,
    peerId: info.peerId,
    handle: info.handle,
    rating: info.rating,
    team: seat?.team ?? null,
    slot: seat?.slot ?? 0,
    connected: true,
    isHost: info.id === room.hostId,
    voice: { on: false, mic: true },
    joinedAt: now,
  };
  let next: RoomState = { ...room, players: [...room.players, player] };
  next = sysChat(next, `${info.handle} joined`, now);
  return { room: touch(next) };
}

// A player's connection dropped. In the lobby they simply leave; once a
// game has started they keep their seat (a reconnect reclaims it) and a
// two-seat game pauses until they're back or the host reseats.
export function disconnectPlayer(room: RoomState, id: string, now: number): RoomState {
  const p = room.players.find((x) => x.id === id);
  if (!p) return room;
  if (room.phase === 'lobby') {
    const next = { ...room, players: room.players.filter((x) => x.id !== id) };
    return touch(sysChat(next, `${p.handle} left`, now));
  }
  let next = setPlayer(room, id, { connected: false, voice: { on: false, mic: p.voice.mic } });
  next = sysChat(next, `${p.handle} disconnected`, now);
  if (p.team) next = maybeAutoPause(next, now, `Waiting for ${p.handle} to reconnect`);
  return touch(next);
}

function pauseGame(g: PartyGame, now: number, kind: 'auto' | 'host', reason: string): PartyGame {
  if (g.pausedAt != null || g.result) return g;
  return { ...g, pausedAt: now, pause: { kind, reason } };
}

function resumeGame(g: PartyGame, now: number): PartyGame {
  if (g.pausedAt == null) return g;
  const shift = Math.max(0, now - g.pausedAt);
  const sh = (c: ClockState): ClockState => ({ ...c, stamp: c.stamp + shift });
  const base = { ...g, pausedAt: null, pause: null, startsAt: g.startsAt + shift };
  if (g.mode === 'bughouse') {
    return { ...(base as BughouseGame), clocks: [sh(g.clocks[0]), sh(g.clocks[1])] };
  }
  if (g.mode === 'handbrain') {
    return { ...(base as HandBrainGame), clocks: g.clocks ? sh(g.clocks) : null };
  }
  return { ...(base as VotingGame), voteDeadline: g.voteDeadline + shift };
}

function maybeAutoPause(room: RoomState, now: number, reason: string): RoomState {
  const g = room.game;
  if (room.phase !== 'playing' || !g || g.result || g.pausedAt != null) return room;
  if (!isSeatMode(g.mode)) return room;
  if (vacantSeats(room).length === 0) return room;
  return { ...room, game: pauseGame(g, now, 'auto', reason) };
}

function maybeAutoResume(room: RoomState, now: number): RoomState {
  const g = room.game;
  if (room.phase !== 'playing' || !g || g.pause?.kind !== 'auto') return room;
  if (vacantSeats(room).length > 0) {
    // Still someone missing — keep waiting, but name who.
    const v = vacantSeats(room)[0];
    const h = seatHolder(room, v.team, v.slot);
    const reason = h ? `Waiting for ${h.handle} to reconnect` : 'Waiting for the host to fill an empty seat';
    return { ...room, game: { ...g, pause: { kind: 'auto', reason } } };
  }
  return { ...room, game: resumeGame(g, now) };
}

// Re-fit seats after a mode change: two-seat modes keep at most seats 0/1
// per team (extra players become spectators).
function reseat(room: RoomState, mode: PartyMode): RoomState {
  if (!isSeatMode(mode)) return room;
  let players = room.players.slice();
  for (const team of ['A', 'B'] as TeamId[]) {
    const members = players.filter((p) => p.team === team).sort((a, b) => a.joinedAt - b.joinedAt);
    const taken = new Set<number>();
    const placed = new Map<string, number | null>();
    for (const p of members) {
      if ((p.slot === 0 || p.slot === 1) && !taken.has(p.slot)) {
        taken.add(p.slot);
        placed.set(p.id, p.slot);
      }
    }
    for (const p of members) {
      if (placed.has(p.id)) continue;
      const free = [0, 1].find((s) => !taken.has(s));
      if (free != null) taken.add(free);
      placed.set(p.id, free ?? null);
    }
    players = players.map((p) => {
      if (!placed.has(p.id)) return p;
      const s = placed.get(p.id);
      return s == null ? { ...p, team: null, slot: 0 } : { ...p, slot: s };
    });
  }
  return { ...room, players };
}

function sanitizeSettings(cur: PartySettings, patch: Partial<PartySettings>): PartySettings {
  const next = { ...cur };
  const inRange = (v: unknown, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  if (patch.mode === 'bughouse' || patch.mode === 'handbrain' || patch.mode === 'voting') next.mode = patch.mode;
  if (inRange(patch.bughouseClockMs, 30_000, 3_600_000)) next.bughouseClockMs = patch.bughouseClockMs!;
  if (patch.handBrainClockMs === null) next.handBrainClockMs = null;
  else if (inRange(patch.handBrainClockMs, 30_000, 3_600_000)) next.handBrainClockMs = patch.handBrainClockMs!;
  if (typeof patch.handBrainSwap === 'boolean') next.handBrainSwap = patch.handBrainSwap;
  if (inRange(patch.voteMs, 3_000, 120_000)) next.voteMs = patch.voteMs!;
  return next;
}

function gameId(rng: () => number): string {
  let s = '';
  for (let i = 0; i < 10; i++) s += Math.floor(rng() * 36).toString(36);
  return s;
}

function newGame(room: RoomState, ctx: Ctx, aIsWhite: boolean): PartyGame {
  const startsAt = ctx.now + START_COUNTDOWN_MS;
  const base = {
    id: gameId(ctx.rng),
    aIsWhite,
    startsAt,
    pausedAt: null,
    pause: null,
    result: null,
    event: null,
  };
  const s = room.settings;
  if (s.mode === 'bughouse') {
    const clk = (): ClockState => ({ w: s.bughouseClockMs, b: s.bughouseClockMs, stamp: startsAt });
    return { ...base, mode: 'bughouse', boards: [initialBugBoard(), initialBugBoard()], clocks: [clk(), clk()] };
  }
  if (s.mode === 'handbrain') {
    const ms = s.handBrainClockMs;
    return {
      ...base,
      mode: 'handbrain',
      fen: START_FEN,
      history: [positionKey(START_FEN)],
      log: [],
      lastMove: null,
      swap: s.handBrainSwap,
      picked: null,
      pickedBy: null,
      clocks: ms ? { w: ms, b: ms, stamp: startsAt } : null,
    };
  }
  return {
    ...base,
    mode: 'voting',
    fen: START_FEN,
    history: [positionKey(START_FEN)],
    log: [],
    lastMove: null,
    voteMs: s.voteMs,
    voteDeadline: startsAt + s.voteMs,
    votes: {},
    resignVotes: { A: [], B: [] },
    lastResolution: null,
  };
}

function startGame(room: RoomState, ctx: Ctx, aIsWhite: boolean): RoomState {
  const game = newGame(room, ctx, aIsWhite);
  const n = room.gamesPlayed + 1;
  const next: RoomState = { ...room, phase: 'playing', game };
  return sysChat(next, `Game ${n}: ${MODE_LABELS[game.mode]} begins`, ctx.now);
}

// ── Clocks & results ─────────────────────────────────────────────────────

// Remaining time for `side` at host time `now` (the side's clock counts down
// only while it's running).
export function clockLeft(c: ClockState, side: Side, running: boolean, now: number): number {
  if (!running) return c[side];
  return c[side] - Math.max(0, now - c.stamp);
}

function settle(c: ClockState, side: Side, now: number): ClockState {
  return { ...c, [side]: Math.max(0, c[side] - Math.max(0, now - c.stamp)), stamp: now };
}

function nextEvent(g: PartyGame, board: 0 | 1, kind: PartyEventKind) {
  return { seq: (g.event?.seq ?? 0) + 1, board, kind };
}

// Just the "how" of a result ("by checkmate on board 2"), for the board
// overlay under the "<team> wins" headline.
export function resultReason(result: PartyResult, mode: PartyMode): string {
  if (result.reason === 'aborted') return 'aborted by the host';
  const full = resultText(result, mode);
  const i = full.indexOf(' by ');
  return i >= 0 ? full.slice(i + 1) : full;
}

export function resultText(result: PartyResult, mode: PartyMode): string {
  const reason: Record<string, string> = {
    checkmate: 'checkmate',
    stalemate: 'stalemate',
    insufficient: 'insufficient material',
    'fifty-move': 'the fifty-move rule',
    threefold: 'threefold repetition',
    timeout: 'time',
    resignation: 'resignation',
    aborted: 'host aborted',
  };
  if (result.reason === 'aborted') return 'Game aborted by the host';
  const where = mode === 'bughouse' && result.board != null ? ` on board ${result.board + 1}` : '';
  if (!result.winner) return `Draw by ${reason[result.reason]}`;
  return `${teamName(result.winner)} wins by ${reason[result.reason]}${where}`;
}

function endGame(room: RoomState, result: PartyResult, now: number): RoomState {
  let g = room.game;
  if (!g || g.result) return room;
  // Freeze the running clocks where they stood (at the pause, if paused).
  const at = g.pausedAt ?? now;
  if (g.mode === 'bughouse') {
    const [b0, b1] = g.boards;
    g = {
      ...g,
      clocks: [settle(g.clocks[0], turnOf(b0.fen), at), settle(g.clocks[1], turnOf(b1.fen), at)],
    };
  } else if (g.mode === 'handbrain' && g.clocks) {
    g = { ...g, clocks: settle(g.clocks, turnOf(g.fen), at) };
  }
  g = { ...g, result, pausedAt: null, pause: null, event: nextEvent(g, result.board ?? 0, 'end') };
  const score = { ...room.score };
  if (result.reason !== 'aborted') {
    if (result.winner) score[result.winner] += 1;
    else {
      score.A += 0.5;
      score.B += 0.5;
    }
  }
  const next: RoomState = { ...room, game: g, phase: 'ended', score, gamesPlayed: room.gamesPlayed + 1 };
  return sysChat(next, resultText(result, g.mode), now);
}

function stdEndResult(end: ReturnType<typeof standardEnd>, moverTeam: TeamId): PartyResult | null {
  if (!end) return null;
  if (end === 'checkmate') return { winner: moverTeam, reason: 'checkmate' };
  return { winner: null, reason: end };
}

// ── Voting resolution ────────────────────────────────────────────────────

function resolveVote(room: RoomState, ctx: Ctx): RoomState {
  const g = room.game;
  if (!g || g.mode !== 'voting' || g.result) return room;
  const side = turnOf(g.fen);
  const team = teamOfSide(side, g.aIsWhite);
  const memberIds = new Set(teamMembers(room, team).map((p) => p.id));
  const valid: Record<string, string> = {};
  for (const [id, uci] of Object.entries(g.votes)) if (memberIds.has(id)) valid[id] = uci;
  const legal = legalMoves(g.fen);
  const d = decideVote(valid, legal.map((m) => m.uci), ctx.rng);
  if (!d) return room;
  const applied = applyUci(g.fen, d.uci);
  if (!applied) return room;
  const sanOf = (uci: string) => legal.find((m) => m.uci === uci)?.san ?? uci;
  const history = [...g.history, positionKey(applied.fen)];
  const mv = applied.move;
  const kind: PartyEventKind = applied.check
    ? 'check'
    : mv.promotion
      ? 'promote'
      : mv.isCastle
        ? 'castle'
        : mv.isCapture
          ? 'capture'
          : 'move';
  const ng: VotingGame = {
    ...g,
    fen: applied.fen,
    history,
    log: [...g.log, mv.san],
    lastMove: { from: mv.from, to: mv.to },
    votes: {},
    voteDeadline: ctx.now + g.voteMs,
    lastResolution: {
      seq: (g.lastResolution?.seq ?? 0) + 1,
      team,
      side,
      uci: d.uci,
      san: mv.san,
      detail: {
        votes: d.votes,
        voters: Object.keys(valid).length,
        tied: d.tied.map(sanOf),
        random: d.random,
      },
    },
    event: nextEvent(g, 0, kind),
  };
  let next: RoomState = { ...room, game: ng };
  const res = stdEndResult(standardEnd(applied.fen, history), team);
  if (res) next = endGame(next, res, ctx.now);
  return next;
}

// ── Timers ───────────────────────────────────────────────────────────────

// Host heartbeat (a few times a second): clock flags and vote deadlines.
// Returns the same object when nothing changed so the host can skip a
// broadcast.
export function tick(room: RoomState, ctx: Ctx): RoomState {
  const g = room.game;
  if (room.phase !== 'playing' || !g || g.result || g.pausedAt != null) return room;
  if (ctx.now < g.startsAt) return room;
  if (g.mode === 'bughouse') {
    for (const b of [0, 1] as const) {
      const side = turnOf(g.boards[b].fen);
      if (clockLeft(g.clocks[b], side, true, ctx.now) <= 0) {
        const loser = bugSeatFor(b, side, g.aIsWhite);
        return touch(endGame(room, { winner: otherTeam(loser.team), reason: 'timeout', board: b, side }, ctx.now));
      }
    }
    return room;
  }
  if (g.mode === 'handbrain') {
    if (!g.clocks) return room;
    const side = turnOf(g.fen);
    if (clockLeft(g.clocks, side, true, ctx.now) <= 0) {
      const loser = teamOfSide(side, g.aIsWhite);
      return touch(endGame(room, { winner: otherTeam(loser), reason: 'timeout', side }, ctx.now));
    }
    return room;
  }
  const team = teamOfSide(turnOf(g.fen), g.aIsWhite);
  const voters = teamMembers(room, team, true).map((p) => p.id);
  if (ctx.now >= g.voteDeadline || everyoneVoted(voters, g.votes)) return touch(resolveVote(room, ctx));
  return room;
}

// ── Actions ──────────────────────────────────────────────────────────────

export function reduce(room: RoomState, actorId: string, action: PartyAction, ctx: Ctx): ReduceResult {
  const actor = room.players.find((p) => p.id === actorId);
  if (!actor) return { room, error: 'You are not in this party.' };
  const isHost = actorId === room.hostId;
  const err = (error: string): ReduceResult => ({ room, error });
  const ok = (next: RoomState): ReduceResult => ({ room: touch(next) });
  const now = ctx.now;

  switch (action.t) {
    case 'chat': {
      const text = String(action.text ?? '').trim().slice(0, 200);
      if (!text) return err('Empty message.');
      const id = room.chatSeq + 1;
      const chat = [...room.chat, { id, from: actor.id, handle: actor.handle, text, at: now }].slice(-CHAT_CAP);
      return ok({ ...room, chat, chatSeq: id });
    }

    case 'voice':
      return ok(setPlayer(room, actor.id, { voice: { on: !!action.on, mic: !!action.mic } }));

    case 'sit': {
      if (room.phase === 'playing') return err('A game is in progress — ask the host to seat you.');
      if (action.team !== 'A' && action.team !== 'B') return err('Unknown team.');
      if (!isSeatMode(room.settings.mode)) return ok(setPlayer(room, actor.id, { team: action.team, slot: 0 }));
      if (action.slot !== 0 && action.slot !== 1) return err('Unknown seat.');
      const holder = seatHolder(room, action.team, action.slot);
      if (holder && holder.id !== actor.id) return err(`${holder.handle} is sitting there.`);
      return ok(setPlayer(room, actor.id, { team: action.team, slot: action.slot }));
    }

    case 'stand':
      if (room.phase === 'playing') return err('A game is in progress.');
      return ok(setPlayer(room, actor.id, { team: null, slot: 0 }));

    case 'assign': {
      if (!isHost) return err('Only the host can move players.');
      const target = room.players.find((p) => p.id === action.playerId);
      if (!target) return err('No such player.');
      let next = room;
      if (action.team == null) {
        next = setPlayer(next, target.id, { team: null, slot: 0 });
      } else if (!isSeatMode(room.settings.mode)) {
        next = setPlayer(next, target.id, { team: action.team, slot: 0 });
      } else {
        if (action.slot !== 0 && action.slot !== 1) return err('Unknown seat.');
        const holder = seatHolder(room, action.team, action.slot);
        if (holder && holder.id !== target.id) {
          // Swap: the displaced player takes the mover's old place.
          next = setPlayer(next, holder.id, { team: target.team, slot: target.slot });
        }
        next = setPlayer(next, target.id, { team: action.team, slot: action.slot });
      }
      // A voter who changes team mid-round loses their pending vote.
      if (next.game?.mode === 'voting' && next.game.votes[target.id]) {
        const votes = { ...next.game.votes };
        delete votes[target.id];
        next = { ...next, game: { ...next.game, votes } };
      }
      next = maybeAutoPause(next, now, 'Waiting for the host to fill an empty seat');
      next = maybeAutoResume(next, now);
      return ok(next);
    }

    case 'kick': {
      if (!isHost) return err('Only the host can remove players.');
      if (action.playerId === room.hostId) return err('The host cannot be removed.');
      const target = room.players.find((p) => p.id === action.playerId);
      if (!target) return err('No such player.');
      let next: RoomState = { ...room, players: room.players.filter((p) => p.id !== target.id) };
      next = sysChat(next, `${target.handle} was removed by the host`, now);
      if (target.team) next = maybeAutoPause(next, now, 'Waiting for the host to fill an empty seat');
      return ok(next);
    }

    case 'settings': {
      if (!isHost) return err('Only the host can change settings.');
      if (room.phase === 'playing') return err('Finish or abort the game first.');
      const settings = sanitizeSettings(room.settings, action.patch ?? {});
      let next: RoomState = { ...room, settings };
      if (settings.mode !== room.settings.mode) next = reseat(next, settings.mode);
      return ok(next);
    }

    case 'start':
    case 'rematch': {
      if (!isHost) return err('Only the host can start a game.');
      if (room.phase === 'playing') return err('A game is already in progress.');
      if (action.t === 'rematch' && room.phase !== 'ended') return err('No game to rematch.');
      const problem = startProblem(room);
      if (problem) return err(problem);
      // Rematches swap colours; a fresh start from the lobby resets them.
      const aIsWhite = action.t === 'rematch' && room.game ? !room.game.aIsWhite : true;
      return ok(startGame(room, ctx, aIsWhite));
    }

    case 'lobby':
      if (!isHost) return err('Only the host can do that.');
      if (room.phase === 'playing') return err('Finish or abort the game first.');
      return ok({
        ...room,
        phase: 'lobby',
        game: null,
        // Disconnected players drop out of the lobby, as they would on leave.
        players: room.players.filter((p) => p.connected),
      });

    case 'abort':
      if (!isHost) return err('Only the host can abort.');
      if (room.phase !== 'playing') return err('No game in progress.');
      return ok(endGame(room, { winner: null, reason: 'aborted', by: actor.id }, now));

    case 'pause': {
      if (!isHost) return err('Only the host can pause.');
      const g = room.game;
      if (room.phase !== 'playing' || !g || g.result) return err('No game in progress.');
      if (g.pausedAt != null) return err('Already paused.');
      return ok({ ...room, game: pauseGame(g, now, 'host', 'Paused by the host') });
    }

    case 'resume': {
      if (!isHost) return err('Only the host can resume.');
      const g = room.game;
      if (room.phase !== 'playing' || !g || g.pausedAt == null) return err('Not paused.');
      return ok({ ...room, game: resumeGame(g, now) });
    }

    case 'resign':
      return resign(room, actor, ctx);

    case 'unvote': {
      const g = room.game;
      if (!g || g.mode !== 'voting' || !g.votes[actor.id]) return err('No vote to withdraw.');
      const votes = { ...g.votes };
      delete votes[actor.id];
      return ok({ ...room, game: { ...g, votes } });
    }

    case 'pick':
      return pick(room, actor, action.piece, ctx);

    case 'move':
      return move(room, actor, action.board, String(action.uci ?? ''), ctx);
  }
  return err('Unknown action.');
}

function gameGate(room: RoomState, actor: PartyPlayer, now: number): string | null {
  const g = room.game;
  if (room.phase !== 'playing' || !g || g.result) return 'No game in progress.';
  if (!actor.team) return 'Spectators can only watch.';
  if (g.pausedAt != null) return 'The game is paused.';
  if (now < g.startsAt) return 'The game is about to start.';
  return null;
}

function resign(room: RoomState, actor: PartyPlayer, ctx: Ctx): ReduceResult {
  const g = room.game;
  if (room.phase !== 'playing' || !g || g.result) return { room, error: 'No game in progress.' };
  if (!actor.team) return { room, error: 'Spectators cannot resign.' };
  const team = actor.team;
  if (g.mode === 'voting') {
    const list = g.resignVotes[team];
    const nextList = list.includes(actor.id) ? list.filter((id) => id !== actor.id) : [...list, actor.id];
    const resignVotes = { ...g.resignVotes, [team]: nextList };
    let next: RoomState = { ...room, game: { ...g, resignVotes } };
    const members = teamMembers(room, team, true).length;
    if (isMajority(nextList.filter((id) => room.players.some((p) => p.id === id && p.connected)).length, members)) {
      next = endGame(next, { winner: otherTeam(team), reason: 'resignation', side: sideOfTeam(team, g.aIsWhite) }, ctx.now);
    }
    return { room: touch(next) };
  }
  if (g.mode === 'bughouse') {
    const side = bugColorFor(team, actor.slot, g.aIsWhite);
    return {
      room: touch(endGame(room, { winner: otherTeam(team), reason: 'resignation', board: actor.slot as 0 | 1, side, by: actor.id }, ctx.now)),
    };
  }
  return {
    room: touch(endGame(room, { winner: otherTeam(team), reason: 'resignation', side: sideOfTeam(team, g.aIsWhite), by: actor.id }, ctx.now)),
  };
}

function pick(room: RoomState, actor: PartyPlayer, piece: string, ctx: Ctx): ReduceResult {
  const gate = gameGate(room, actor, ctx.now);
  if (gate) return { room, error: gate };
  const g = room.game!;
  if (g.mode !== 'handbrain') return { room, error: 'Not a Mind and Hand game.' };
  const side = turnOf(g.fen);
  const team = teamOfSide(side, g.aIsWhite);
  if (actor.team !== team) return { room, error: "It's not your team's turn." };
  const { mindSlot } = handBrainRoles(g, team);
  if (actor.slot !== mindSlot) return { room, error: 'Only the mind names the piece.' };
  if (g.picked) return { room, error: 'A piece has already been named this turn.' };
  const types = movableTypes(g.fen);
  if (!types.includes(piece as never)) return { room, error: `No ${PIECE_NAMES[piece as 'p'] ?? 'piece'} can move.` };
  const ng: HandBrainGame = { ...g, picked: piece as HandBrainGame['picked'], pickedBy: actor.id, event: nextEvent(g, 0, 'pick') };
  return { room: touch({ ...room, game: ng }) };
}

function move(room: RoomState, actor: PartyPlayer, boardIdx: number, uci: string, ctx: Ctx): ReduceResult {
  const gate = gameGate(room, actor, ctx.now);
  if (gate) return { room, error: gate };
  const g = room.game!;
  const now = ctx.now;
  const team = actor.team!;

  if (g.mode === 'bughouse') {
    const b = actor.slot as 0 | 1;
    if (boardIdx !== b) return { room, error: 'That is not your board.' };
    const side = bugColorFor(team, actor.slot, g.aIsWhite);
    const board = g.boards[b];
    if (turnOf(board.fen) !== side) return { room, error: "It's not your turn." };
    const left = clockLeft(g.clocks[b], side, true, now);
    if (left <= 0) {
      return { room: touch(endGame(room, { winner: otherTeam(team), reason: 'timeout', board: b, side }, now)) };
    }
    const res = applyBugUci(board, uci);
    if (!res) return { room, error: 'Illegal move.' };
    const boards = [...g.boards] as BughouseGame['boards'];
    boards[b] = res.board;
    if (res.captured) {
      const ob = (1 - b) as 0 | 1;
      boards[ob] = addToHand(boards[ob], otherSide(side), res.captured);
    }
    const clocks = [...g.clocks] as BughouseGame['clocks'];
    clocks[b] = { ...g.clocks[b], [side]: left, stamp: now };
    const ng: BughouseGame = { ...g, boards, clocks, event: nextEvent(g, b, res.check ? 'check' : res.kind) };
    let next: RoomState = { ...room, game: ng };
    if (res.mate) {
      next = endGame(next, { winner: team, reason: 'checkmate', board: b, side: otherSide(side) }, now);
    }
    return { room: touch(next) };
  }

  const side = turnOf(g.fen);
  const moverTeam = teamOfSide(side, g.aIsWhite);
  if (team !== moverTeam) return { room, error: "It's not your team's turn." };

  if (g.mode === 'voting') {
    if (!legalMoves(g.fen).some((m) => m.uci === uci)) return { room, error: 'Illegal move.' };
    let next: RoomState = { ...room, game: { ...g, votes: { ...g.votes, [actor.id]: uci } } };
    const voters = teamMembers(next, team, true).map((p) => p.id);
    if (everyoneVoted(voters, (next.game as VotingGame).votes)) next = resolveVote(next, ctx);
    return { room: touch(next) };
  }

  // Mind and Hand: only the hand moves, and only the named piece type.
  const { handSlot } = handBrainRoles(g, team);
  if (actor.slot !== handSlot) return { room, error: 'Only the hand moves the pieces.' };
  if (!g.picked) return { room, error: 'Wait for your mind to name a piece.' };
  if (!moveMatchesType(g.fen, uci, g.picked)) return { room, error: `You must move a ${PIECE_NAMES[g.picked].toLowerCase()}.` };
  let clocks = g.clocks;
  if (clocks) {
    const left = clockLeft(clocks, side, true, now);
    if (left <= 0) {
      return { room: touch(endGame(room, { winner: otherTeam(team), reason: 'timeout', side }, now)) };
    }
    clocks = { ...clocks, [side]: left, stamp: now };
  }
  const applied = applyUci(g.fen, uci);
  if (!applied) return { room, error: 'Illegal move.' };
  const mv = applied.move;
  const history = [...g.history, positionKey(applied.fen)];
  const kind: PartyEventKind = applied.check
    ? 'check'
    : mv.promotion
      ? 'promote'
      : mv.isCastle
        ? 'castle'
        : mv.isCapture
          ? 'capture'
          : 'move';
  const ng: HandBrainGame = {
    ...g,
    fen: applied.fen,
    history,
    log: [...g.log, mv.san],
    lastMove: { from: mv.from, to: mv.to },
    picked: null,
    pickedBy: null,
    clocks,
    event: nextEvent(g, 0, kind),
  };
  let next: RoomState = { ...room, game: ng };
  const res = stdEndResult(standardEnd(applied.fen, history), team);
  if (res) next = endGame(next, res, now);
  return { room: touch(next) };
}

// ── Views ────────────────────────────────────────────────────────────────

// Personalised snapshot: in Voting, live votes and resign votes are only
// visible to the viewer's own team, and the other team's resolution details
// (vote counts, ties) are withheld.
export function viewFor(room: RoomState, viewerId: string): RoomView {
  const g = room.game;
  if (!g || g.mode !== 'voting') return room;
  const vt = room.players.find((p) => p.id === viewerId)?.team ?? null;
  const moving = teamOfSide(turnOf(g.fen), g.aIsWhite);
  const lr = g.lastResolution;
  const view: VotingGame = {
    ...g,
    votes: vt && vt === moving && !g.result ? g.votes : {},
    resignVotes: { A: vt === 'A' ? g.resignVotes.A : [], B: vt === 'B' ? g.resignVotes.B : [] },
    lastResolution: lr && lr.team !== vt ? { ...lr, detail: null } : lr,
  };
  return { ...room, game: view };
}
