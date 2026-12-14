import type { MutableRefObject } from 'react';

// The online game pages' chess clocks.
//
// Elapsed time is still measured every animation frame and charged to
// whichever side is on move during that frame, exactly as before — but it is
// committed to React state at most every CLOCK_COMMIT_MS instead of on every
// frame. Each commit re-renders the whole game page (board included), so the
// old per-frame commit (plus a per-frame forceTick) meant 60–144 full-page
// renders a second for the entire game. 100 ms is the clock's finest display
// unit (tenths under 10 s), so what the player sees is unchanged.
//
// Uncommitted time lives in a ClockAccumulator owned by the page (a ref):
//  - A turn change flushes it to the side that was running, so a batch never
//    straddles two players.
//  - Code that reads a clock between commits (the clocks stamped onto an
//    outgoing move) adds it back via liveClockMs().
//  - Code that overwrites a clock outright (per-move reset, adopting the
//    opponent's reported clocks) drops it via discardPendingClock() — the new
//    value already supersedes it.
// It keeps requestAnimationFrame (not a timer), so a hidden tab still pauses
// and then catches up in one step on return, as before.

export const CLOCK_COMMIT_MS = 100;

export type ClockSide = 'w' | 'b';
export type ClockAccumulator = { side: ClockSide | null; ms: number };

export const newClockAccumulator = (): ClockAccumulator => ({ side: null, ms: 0 });

export function liveClockMs(acc: ClockAccumulator, side: ClockSide, committedMs: number): number {
  return acc.side === side ? committedMs - acc.ms : committedMs;
}

export function discardPendingClock(acc: ClockAccumulator): void {
  acc.side = null;
  acc.ms = 0;
}

// Starts the loop; returns its cleanup. On cleanup (game over / unmount) any
// uncommitted time is committed, so the final clocks match the last frame.
export function startClockLoop(opts: {
  lastTickRef: MutableRefObject<number>;
  acc: ClockAccumulator;
  // Whose clock runs this frame; null while clocks are paused.
  runningSide: () => ClockSide | null;
  // Subtract `elapsedMs` from `side`'s clock (state update).
  commit: (side: ClockSide, elapsedMs: number) => void;
  // Called on every commit tick (the page's forceTick).
  onTick: () => void;
}): () => void {
  const { lastTickRef, acc, runningSide, commit, onTick } = opts;
  let raf = 0;
  let lastCommitAt = lastTickRef.current;

  const flush = () => {
    if (acc.side && acc.ms > 0) commit(acc.side, acc.ms);
    acc.side = null;
    acc.ms = 0;
  };

  const loop = (t: number) => {
    const dt = t - lastTickRef.current;
    lastTickRef.current = t;
    const side = runningSide();
    let turnChanged = false;
    if (acc.side && acc.side !== side) {
      flush();
      turnChanged = true;
    }
    if (side) {
      acc.side = side;
      acc.ms += dt;
    }
    if (turnChanged || t - lastCommitAt >= CLOCK_COMMIT_MS) {
      flush();
      lastCommitAt = t;
      onTick();
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    flush();
  };
}
