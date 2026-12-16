import { useState } from 'react';
import type { ReactNode } from 'react';
import { timeControlsForVariant, type TimeControl } from '../lib/timeControls';
import * as sfx from '../lib/sfx';

type Props = {
  selectedId: string | null;
  onSelect: (tc: TimeControl) => void;
  disabled?: boolean;
  activityCounts?: Record<string, number>;
};

type SectionKey = 'normal' | 'merge' | 'two' | 'cash' | 'hero' | 'sweeper' | 'setup' | 'secret' | 'gravity';

export function TimeModeSelector({ selectedId, onSelect, disabled, activityCounts }: Props) {
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    normal: true,
    merge: false,
    two: false,
    cash: false,
    hero: false,
    sweeper: false,
    setup: false,
    secret: false,
    gravity: false,
  });
  const toggle = (k: SectionKey) => {
    if (open[k]) sfx.playClose(); else sfx.playOpen();
    setOpen((s) => ({ ...s, [k]: !s[k] }));
  };

  const renderGrid = (controls: TimeControl[]) => (
    <div className="time-mode-grid">
      {controls.map((tc) => {
        const count = activityCounts?.[tc.id];
        const player = count === 1 ? 'Player' : 'Players';
        const label = count === undefined ? ' ' : `${count} ${player}`;
        return (
          <div key={tc.id} className="time-mode-cell">
            <button
              className={`time-mode-btn ${selectedId === tc.id ? 'selected' : ''}`}
              data-no-sfx
              onClick={() => {
                if (selectedId !== tc.id) sfx.playSelect();
                onSelect(tc);
              }}
              disabled={disabled}
            >
              {tc.label}
            </button>
            <div className="time-mode-count muted">{label}</div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="time-mode-box">
      <Section title="Normal" open={open.normal} onToggle={() => toggle('normal')}>
        {renderGrid(timeControlsForVariant('normal'))}
      </Section>

      <Section title="Merge" open={open.merge} onToggle={() => toggle('merge')}>
        <Blurb>Merge by capturing your own pieces! Pawns and kings can&apos;t merge.</Blurb>
        {renderGrid(timeControlsForVariant('merge'))}
      </Section>

      <Section title="Guerrilla" open={open.two} onToggle={() => toggle('two')}>
        <Blurb
          short={<>Queens step like kings, bishops slide 1–2, knights hop and capture checkers-style, rooks step and push. Lose every piece and you lose.</>}
        >
          Queen moves like a king. Bishops slide 1-2 squares in any direction.
          Knights jump over an adjacent piece and land directly behind it,
          capturing the hopped enemy checkers-style and any enemy on the
          landing square. Rooks move 1 square orthogonally and push own
          pieces. No castling. Lose all pieces = checkmate.
        </Blurb>
        {renderGrid(timeControlsForVariant('two'))}
      </Section>

      <Section title="Cash Money" open={open.cash} onToggle={() => toggle('cash')}>
        <Blurb short={<>Spend gold to upgrade pawns into pieces (it uses your turn). Promoting pays 10 coins.</>}>
          Spend gold in the shop to upgrade your pawns into pieces.
          Upgrading uses your turn. Pawns promote into 10 coins.
        </Blurb>
        {renderGrid(timeControlsForVariant('cash'))}
      </Section>

      <Section title="Hero" open={open.hero} onToggle={() => toggle('hero')}>
        <Blurb>
          Pick a hero king with a unique ability. Abilities take up your turn,
          and have cooldowns.
        </Blurb>
        {renderGrid(timeControlsForVariant('hero'))}
      </Section>

      <Section title="Chesssweeper" open={open.sweeper} onToggle={() => toggle('sweeper')}>
        <Blurb>
          Landmines are hidden in the board — any piece that travels over one
          explodes.
        </Blurb>
        {renderGrid(timeControlsForVariant('sweeper'))}
      </Section>

      <Section title="Setup" open={open.setup} onToggle={() => toggle('setup')}>
        <Blurb short={<>Place your army anywhere on your half in 60 seconds. Your opponent&apos;s setup stays hidden.</>}>
          Place your army anywhere on your half of the board — you have 60
          seconds, and your opponent&apos;s setup stays hidden until the game
          begins.
        </Blurb>
        {renderGrid(timeControlsForVariant('setup'))}
      </Section>

      <Section title="Secret Queen" open={open.secret} onToggle={() => toggle('secret')}>
        <Blurb short={<>One of your pawns is secretly a queen. It stays disguised until it makes a move a pawn couldn&apos;t.</>}>
          Secretly pick one of your pawns to be a hidden queen. It looks like
          a pawn to your opponent as long as it moves like one — the moment
          it makes a move a pawn couldn&apos;t, the disguise drops.
        </Blurb>
        {renderGrid(timeControlsForVariant('secret'))}
      </Section>

      <Section title="Gravity" open={open.gravity} onToggle={() => toggle('gravity')}>
        <Blurb short={<>Every piece but the pawns falls to its own back rank when there is nothing under it.</>}>
          Standard chess with gravity: every piece except the pawns is pulled
          toward its own side. Move a bishop over empty air and it drops until
          it lands on a piece or the board edge. Knights still jump.
        </Blurb>
        {renderGrid(timeControlsForVariant('gravity'))}
      </Section>
    </div>
  );
}

// Variant blurb. `short` (optional) replaces the full copy on phones — the
// .copy-long / .copy-short pair in styles.css swaps them below 600px.
function Blurb({ children, short }: { children: ReactNode; short?: ReactNode }) {
  return (
    <div className="muted small time-mode-blurb">
      {short ? (
        <>
          <span className="copy-long">{children}</span>
          <span className="copy-short">{short}</span>
        </>
      ) : (
        children
      )}
    </div>
  );
}

function Section({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className={`time-mode-section ${open ? 'open' : 'closed'}`}>
      <button
        type="button"
        className="time-mode-section-header"
        data-no-sfx
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className="time-mode-section-title">{title}</span>
        <span className={`time-mode-section-chevron ${open ? 'open' : ''}`} aria-hidden>
          ▸
        </span>
      </button>
      {open && <div className="time-mode-section-body">{children}</div>}
    </div>
  );
}
