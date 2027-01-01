export type GameVariant = 'normal' | 'merge' | 'two' | 'cash' | 'hero' | 'sweeper' | 'setup' | 'secret' | 'gravity';

export type TimeControl = {
  id: string;
  label: string;
  initialMs: number;
  incrementMs: number;
  // When set, the clock resets to this value at the start of every turn
  // (i.e. the player has perMoveMs to make each individual move).
  perMoveMs?: number;
  // Window used by the home-page activity counter — roughly the typical
  // duration of a game in this mode, so "N joined recently" stays meaningful.
  activityWindowMs: number;
  variant: GameVariant;
};

const MIN = 60_000;
const VARIANTS: GameVariant[] = ['normal', 'merge', 'two', 'cash', 'hero', 'sweeper', 'setup', 'secret', 'gravity'];
// Ids are the matchmaking queue names and are saved in game records, so they
// never change meaning. Normal's carry no prefix.
const idFor = (variant: GameVariant, base: string) => (variant === 'normal' ? base : `${variant}-${base}`);

// Setup and Secret Queen start these clocks only after their own opening phase
// (SETUP_PHASE_MS in setupChess.ts, SECRET_PHASE_MS in secretChess.ts). Cash
// and Hero games run longer, hence the wider activity windows; the worker
// keeps 30 minutes of history, so no window may exceed that.
const control = (variant: GameVariant, base: string, label: string, minutes: number, incrementSec: number, windowMin: number): TimeControl => ({
  id: idFor(variant, base),
  label,
  initialMs: minutes * MIN,
  incrementMs: incrementSec * 1000,
  activityWindowMs: Math.min(30, variant === 'cash' || variant === 'hero' ? windowMin * 1.5 : windowMin) * MIN,
  variant,
});

// What the lobby offers: the same four settings, in this order, for every mode
// (TimeModeSelector relies on both when the mode changes).
export const TIME_CONTROLS: TimeControl[] = VARIANTS.flatMap((v) => [
  control(v, 'blitz-3+0', '3 min', 3, 0, 8),
  control(v, 'blitz-3+2', '3 + 2', 3, 2, 10),
  control(v, 'rapid-10+0', '10 min', 10, 0, 20),
  control(v, 'rapid-10+15', '10 + 15', 10, 15, 30),
]);

// No longer offered, but saved games, old invites and Sandbox exports still
// name them.
const RETIRED: TimeControl[] = VARIANTS.flatMap((v) => [
  control(v, 'blitz-5+0', '5 min', 5, 0, 10),
  { ...control(v, 'per-move-60', '+ 1 min', 1, 0, 30), perMoveMs: MIN },
]);

export function getTimeControl(id: string): TimeControl | undefined {
  return TIME_CONTROLS.find((tc) => tc.id === id) ?? RETIRED.find((tc) => tc.id === id);
}

export function isMergeTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'merge';
}

export function isTwoTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'two';
}

export function isCashTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'cash';
}

export function isHeroTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'hero';
}

export function isSweeperTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'sweeper';
}

export function isSetupTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'setup';
}

export function isSecretTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'secret';
}

export function isGravityTimeControl(id: string): boolean {
  return getTimeControl(id)?.variant === 'gravity';
}

export function timeControlsForVariant(variant: GameVariant): TimeControl[] {
  return TIME_CONTROLS.filter((tc) => tc.variant === variant);
}

// Threshold below which the clock is considered "low" — drives the urgent
// red styling on PlayerCard and the per-second ticking SFX. Scales with the
// time control so a 60s per-move game doesn't sit in the red zone for half
// of every turn.
export function lowTimeThresholdMs(tc: TimeControl): number {
  if (tc.perMoveMs != null) {
    // Last 20% of the move budget — 12s for a 60s/move control.
    return Math.max(5_000, Math.round(tc.perMoveMs * 0.2));
  }
  // Last 10% of the initial budget, clamped 10–60s — 30s for 5min, 60s for 10min.
  return Math.min(60_000, Math.max(10_000, Math.round(tc.initialMs * 0.1)));
}

export function formatClock(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 10) {
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  }
  // show tenths under 10s when little time left
  if (safe < 10_000) {
    const tenths = Math.floor((safe % 1000) / 100);
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${tenths}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
