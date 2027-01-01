import type { CSSProperties, ReactNode } from 'react';
import { getTimeControl, timeControlsForVariant, type GameVariant, type TimeControl } from '../lib/timeControls';
import * as sfx from '../lib/sfx';

type Props = {
  selectedId: string | null;
  onSelect: (tc: TimeControl) => void;
  disabled?: boolean;
  activityCounts?: Record<string, number>;
};

// `short` (optional) replaces the blurb on phones — the .copy-long /
// .copy-short pair in styles.css swaps them below 600px.
const MODES: { variant: GameVariant; name: string; blurb: ReactNode; short?: ReactNode }[] = [
  { variant: 'normal', name: 'Normal', blurb: 'Standard chess.' },
  { variant: 'merge', name: 'Merge', blurb: <>Merge by capturing your own pieces! Pawns and kings can&apos;t merge.</> },
  {
    variant: 'two',
    name: 'Guerrilla',
    blurb: <>Queens step like kings. Bishops slide 1–2 squares any way. Knights hop an adjacent piece and capture it checkers-style. Rooks step one square and push their own pieces. No castling. Lose every piece and you lose.</>,
    short: <>Queens step like kings, bishops slide 1–2, knights hop and capture checkers-style, rooks step and push. Lose every piece and you lose.</>,
  },
  { variant: 'cash', name: 'Cash Money', blurb: <>Spend gold in the shop to upgrade your pawns into pieces. Upgrading uses your turn. Pawns promote into 10 coins.</> },
  { variant: 'hero', name: 'Hero', blurb: <>Pick a hero king with a unique ability. Abilities take up your turn, and have cooldowns.</> },
  { variant: 'sweeper', name: 'Chesssweeper', blurb: <>Landmines are hidden in the board — any piece that travels over one explodes.</> },
  {
    variant: 'setup',
    name: 'Setup',
    blurb: <>Place your army anywhere on your half of the board. You have 60 seconds, and your opponent&apos;s setup stays hidden until the game begins.</>,
    short: <>Place your army anywhere on your half in 60 seconds. Your opponent&apos;s setup stays hidden.</>,
  },
  {
    variant: 'secret',
    name: 'Secret Queen',
    blurb: <>Secretly pick one of your pawns to be a hidden queen. It looks like a pawn until it makes a move a pawn couldn&apos;t.</>,
  },
  {
    variant: 'gravity',
    name: 'Gravity',
    blurb: <>Every piece except the pawns falls toward its own side until it lands on a piece or the board edge. Knights still jump.</>,
  },
];

// The lobby card: game modes down the left, with one glass bubble that slides
// to the chosen one; that mode's time controls down the right.
export function TimeModeSelector({ selectedId, onSelect, disabled, activityCounts }: Props) {
  const variant = (selectedId && getTimeControl(selectedId)?.variant) || 'normal';
  const index = Math.max(0, MODES.findIndex((m) => m.variant === variant));
  const mode = MODES[index];
  const controls = timeControlsForVariant(variant);

  const pickMode = (next: GameVariant) => {
    if (next === variant) return;
    sfx.playSelect();
    // Keep the time setting: every mode offers the same ones, in one order.
    const at = Math.max(0, controls.findIndex((tc) => tc.id === selectedId));
    onSelect(timeControlsForVariant(next)[at]);
  };

  return (
    <div className="mode-card">
      <div
        className="mode-list"
        role="group"
        aria-label="Game mode"
        style={{ '--n': MODES.length, '--i': index } as CSSProperties}
      >
        <span className="mode-bubble" aria-hidden />
        {MODES.map((m) => (
          <button
            key={m.variant}
            type="button"
            className={`mode-btn${m.variant === variant ? ' selected' : ''}`}
            aria-pressed={m.variant === variant}
            data-no-sfx
            disabled={disabled}
            onClick={() => pickMode(m.variant)}
          >
            {m.name}
          </button>
        ))}
      </div>

      <div className="mode-times">
        <div className="mode-time-list" role="group" aria-label="Time setting">
          {controls.map((tc) => {
            const count = activityCounts?.[tc.id];
            return (
              <button
                key={tc.id}
                type="button"
                className={`time-mode-btn${selectedId === tc.id ? ' selected' : ''}`}
                aria-pressed={selectedId === tc.id}
                data-no-sfx
                disabled={disabled}
                onClick={() => {
                  if (selectedId !== tc.id) sfx.playSelect();
                  onSelect(tc);
                }}
              >
                <span>{tc.label}</span>
                <span className="time-mode-count">
                  {count === undefined ? '' : `${count} ${count === 1 ? 'player' : 'players'}`}
                </span>
              </button>
            );
          })}
        </div>
        <p className="muted small mode-blurb">
          {mode.short ? (
            <>
              <span className="copy-long">{mode.blurb}</span>
              <span className="copy-short">{mode.short}</span>
            </>
          ) : (
            mode.blurb
          )}
        </p>
      </div>
    </div>
  );
}
