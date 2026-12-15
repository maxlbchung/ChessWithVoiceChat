import type { Chess } from 'chess.js';

// Plies played on a chess.js board: `chess.history().length` without the
// cost. history() rebuilds the whole game to produce SAN (undo every move,
// then replay each one with full move generation), so it grows with the
// game: ~5 ms at 80 plies on a desktop, several times that on a phone. The
// Normal game pages asked for the count several times per render and
// re-render ~10x a second while the clocks run, which pinned a phone's main
// thread in long games. chess.js keeps the move stack in `_history`
// (private in its types, present at runtime); fall back to history() if a
// future version renames it.
export function plyCount(chess: Chess): number {
  const stack = (chess as unknown as { _history?: unknown })._history;
  return Array.isArray(stack) ? stack.length : chess.history().length;
}
