// Party room model + wire protocol. The host holds the authoritative
// RoomState, runs every action through `reduce()` (room.ts) and sends each
// client a personalised RoomView (votes of the other team redacted).

import type { BugBoard } from './bughouse.ts';
import type { PieceType, Side } from './chessCore.ts';

export type PartyMode = 'bughouse' | 'handbrain' | 'voting';
export type TeamId = 'A' | 'B';

export const MAX_PARTY_PLAYERS = 12;

export type PartyPlayer = {
  // Stable per-tab client id (sessionStorage), so a reload reclaims the seat.
  id: string;
  // Current PeerJS peer id — the voice mesh dials this.
  peerId: string;
  handle: string;
  rating: number;
  team: TeamId | null; // null = spectator
  // Seat within the team in two-seat modes (0 / 1). Ignored in Voting.
  slot: number;
  connected: boolean;
  isHost: boolean;
  voice: { on: boolean; mic: boolean };
  joinedAt: number;
};

export type PartySettings = {
  mode: PartyMode;
  // Bughouse: per-player clock.
  bughouseClockMs: number;
  // Mind and Hand: per-team clock (null = untimed).
  handBrainClockMs: number | null;
  // Mind and Hand: mind and hand swap roles after every move of their team.
  handBrainSwap: boolean;
  // Voting: how long each vote round lasts.
  voteMs: number;
};

export const BUGHOUSE_CLOCKS = [120_000, 180_000, 300_000];
export const HANDBRAIN_CLOCKS: (number | null)[] = [null, 300_000, 600_000, 900_000];
export const VOTE_TIMERS = [5_000, 10_000, 15_000, 30_000];

export const DEFAULT_SETTINGS: PartySettings = {
  mode: 'bughouse',
  bughouseClockMs: 180_000,
  handBrainClockMs: 600_000,
  handBrainSwap: true,
  voteMs: 10_000,
};

// Remaining ms per side as of `stamp` (host clock). Only the side to move
// is counting down; elapsed = max(0, now - stamp).
export type ClockState = { w: number; b: number; stamp: number };

export type PartyEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'insufficient'
  | 'fifty-move'
  | 'threefold'
  | 'timeout'
  | 'resignation'
  | 'aborted';

export type PartyResult = {
  winner: TeamId | null; // null = draw / aborted
  reason: PartyEndReason;
  board?: 0 | 1; // Bughouse: the board that decided it
  side?: Side; // the losing (or resigning / flagging) colour on that board
  by?: string; // player id that resigned / aborted
};

export type PartyEventKind = 'move' | 'capture' | 'castle' | 'drop' | 'promote' | 'check' | 'pick' | 'end';
export type PartyEvent = { seq: number; board: 0 | 1; kind: PartyEventKind };

type GameBase = {
  id: string;
  // Team A plays white (Bughouse: white on board 1, black on board 2).
  aIsWhite: boolean;
  // Host time at which play (and the clocks) start — a short countdown.
  startsAt: number;
  pausedAt: number | null;
  pause: { kind: 'auto' | 'host'; reason: string } | null;
  result: PartyResult | null;
  event: PartyEvent | null;
};

export type BughouseGame = GameBase & {
  mode: 'bughouse';
  boards: [BugBoard, BugBoard];
  clocks: [ClockState, ClockState];
};

export type HandBrainGame = GameBase & {
  mode: 'handbrain';
  fen: string;
  history: string[]; // position keys, for threefold
  log: string[]; // SAN
  lastMove: { from: string; to: string } | null;
  swap: boolean;
  picked: PieceType | null;
  pickedBy: string | null;
  clocks: ClockState | null;
};

export type VoteResolution = {
  seq: number;
  team: TeamId;
  side: Side;
  uci: string;
  san: string;
  // Redacted (null) for viewers outside the team that voted.
  detail: { votes: number; voters: number; tied: string[]; random: boolean } | null;
};

export type VotingGame = GameBase & {
  mode: 'voting';
  fen: string;
  history: string[];
  log: string[];
  lastMove: { from: string; to: string } | null;
  voteMs: number;
  voteDeadline: number; // host time
  // playerId → UCI, for the team to move. Redacted to {} for other viewers.
  votes: Record<string, string>;
  // Team-resign votes (strict majority of connected members resigns).
  // Each viewer only sees their own team's list.
  resignVotes: { A: string[]; B: string[] };
  lastResolution: VoteResolution | null;
};

export type PartyGame = BughouseGame | HandBrainGame | VotingGame;

export type ChatLine = {
  id: number;
  from: string | null; // null = system line
  handle: string;
  text: string;
  at: number;
};

export type RoomState = {
  code: string;
  hostId: string;
  players: PartyPlayer[];
  settings: PartySettings;
  phase: 'lobby' | 'playing' | 'ended';
  game: PartyGame | null;
  chat: ChatLine[];
  chatSeq: number;
  gamesPlayed: number;
  // Match score across rematches (a draw is half a point each).
  score: { A: number; B: number };
  // Bumped on every change; the host only broadcasts when it moves.
  seq: number;
};

// What a client sees. Same shape; `votes` / `resignVotes` / resolution
// details are filtered to the viewer's team.
export type RoomView = RoomState;

export type PartyAction =
  | { t: 'sit'; team: TeamId; slot: number }
  | { t: 'stand' }
  | { t: 'assign'; playerId: string; team: TeamId | null; slot: number }
  | { t: 'kick'; playerId: string }
  | { t: 'settings'; patch: Partial<PartySettings> }
  | { t: 'start' }
  // Bughouse move or drop (`N@f3`), Mind and Hand hand move, or a Voting vote.
  | { t: 'move'; board: 0 | 1; uci: string }
  | { t: 'unvote' }
  | { t: 'pick'; piece: PieceType }
  | { t: 'resign' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'abort' }
  | { t: 'rematch' }
  | { t: 'lobby' }
  | { t: 'chat'; text: string }
  | { t: 'voice'; on: boolean; mic: boolean };

// ── Wire protocol ────────────────────────────────────────────────────────
export const PARTY_PROTOCOL = 1;

export type ToHost =
  | {
      type: 'hello';
      v: number;
      clientId: string;
      handle: string;
      rating: number;
      avatar: string | null;
    }
  | { type: 'action'; action: PartyAction };

export type ToClient =
  | { type: 'welcome'; youId: string; code: string }
  | { type: 'state'; view: RoomView; now: number }
  | { type: 'avatars'; avatars: Record<string, string> }
  | { type: 'error'; text: string }
  | { type: 'bye'; reason: 'kicked' | 'full' | 'closed' | 'version' };
