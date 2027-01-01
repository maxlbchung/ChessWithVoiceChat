// The user-facing changelog. This list is the single source of truth: the
// `landing-announcements` plugin in vite.config.ts renders it into the root
// index.html at dev and build time, so shipping an announcement means adding
// one entry here — no HTML surgery, no demoting the previous lead card by hand.
// The page that ships is still plain static HTML; nothing is fetched or
// rendered at runtime.
//
// Writing an entry (see the `release` skill):
//   - big features and patches worth telling players about only — never
//     small tweaks (a colour, a size, a nudge, a restyle iteration). When
//     unsure, fold the change into an existing entry or skip it.
//   - `new` for features, `update` for changes and reworks.
//   - short punchy title + 1–2 sentence player-facing description. Write for a
//     player looking at the site, not in commit-message tone.
//
// Newest goes on top by convention, but the renderer sorts by date anyway, so
// an out-of-order entry still lands in the right place. Entries that fall off
// the end of the page stay in this file as history.

export type Announcement = {
  /** ISO `YYYY-MM-DD`. Rendered as "Jun 7, 2026"; also the `datetime` attr. */
  date: string;
  /** Drives the badge: `new` → green NEW, `update` → amber UPDATE. */
  kind: 'new' | 'update';
  title: string;
  body: string;
};

/**
 * How many entries follow the big lead card. Older ones drop off the page but
 * stay in the list below.
 */
export const GRID_COUNT = 5;

export const ANNOUNCEMENTS: Announcement[] = [
  {
    date: '2027-01-01',
    kind: 'update',
    title: 'A new look and sound: liquid glass',
    body: 'Everything is glass now: see-through crystal and onyx pieces that bend the board behind them, clear panels and buttons, and every ability effect rebuilt to match. Pick up a piece and it works like a magnifying glass (in Chrome and Edge on a computer). The sounds are new too, all played on glass and water, and softer on the ears.',
  },
  {
    date: '2026-12-16',
    kind: 'new',
    title: 'Gravity: pieces fall to their side',
    body: 'A new mode: standard chess, except every piece but the pawns drops toward its own back rank when nothing is under it, landing in a puff of dust on the first piece or the board edge. Knights still jump. Play it online, in free play or in the Sandbox.',
  },
  {
    date: '2026-12-14',
    kind: 'new',
    title: 'Party mode: chess for the whole group',
    body: 'Hit Party modes on the home page, open a room, share the code, and split into teams for Bughouse, Mind and Hand (one names the piece, one moves it) or Voting Chess, where the team plays whichever move gets the most votes. Voice chat included.',
  },
  {
    date: '2026-12-14',
    kind: 'update',
    title: 'Faster loads, a redrawn board',
    body: 'The app loads about 40% less code up front and runs lighter during games. The board is redrawn too: calligraphy-pen pieces filled with watercolor, and clear paint splats for the last move and your selection.',
  },
  {
    date: '2026-10-27',
    kind: 'update',
    title: 'A fresh coat of paint',
    body: 'Chessicles has a new look: watercolor on warm paper, hand-drawn ink lines and hand-lettered type. The pieces, hero auras and every board effect — frost, explosions, Hollow Purple and the rest — are painted to match.',
  },
  {
    date: '2026-08-20',
    kind: 'update',
    title: 'Better on your phone',
    body: 'Chessicles now fits your phone properly. The header reflows instead of spilling off the edge, nothing scrolls sideways any more, and the page no longer pinch-zooms out from under you mid-game. Boards, menus and settings all reshape themselves for small screens — tablets included.',
  },
  {
    date: '2026-08-17',
    kind: 'new',
    title: 'Secret Queen: one pawn is lying',
    body: 'Before the game starts, both players get 30 seconds to secretly crown one of their pawns. It moves like a queen from the very first move — but to your opponent it looks like an ordinary pawn until it makes a move no pawn could, and then the disguise drops for good. Pick your moment: an early reveal wins material, a late one wins games.',
  },
  {
    date: '2026-08-17',
    kind: 'new',
    title: 'Setup Chess: bring your own opening',
    body: 'A new variant where the opening is yours to invent. Both players get 60 secret seconds to arrange their army anywhere on their own half of the board — castle your king in a corner, stack the center, fan your pawns out wide. When the clock runs out the two halves are revealed and a normal game begins. No castling, no book lines, no mercy for a badly hidden king.',
  },
  {
    date: '2026-07-27',
    kind: 'new',
    title: 'Chesssweeper: there are mines on the board',
    body: "Four landmines sit buried across the middle of the board. A piece that travels over one is gone — the move stops dead on the crater, and only a knight's jump clears them. Landing safely tells you how many live mines that square touches, and you can flag the ones you don't trust, privately.",
  },
  {
    date: '2026-07-27',
    kind: 'new',
    title: 'Two new heroes: Kamakaze and Gojo',
    body: 'Kamakaze turns your own pieces into bombs that blow when they capture or get captured, setting each other off in chains. Gojo summons Hollow Purple, which drifts across the board annihilating everything it touches — your own pieces included.',
  },
];

// ── Rendering ───────────────────────────────────────────────────────────────
// Markup lives next to the copy rather than in vite.config.ts: the class names
// below are landing.css's, and both change together.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-06-07` → `Jun 7, 2026`. Parsed by hand — `new Date(iso)` reads as UTC
 *  and would render the previous day west of Greenwich. */
function displayDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) {
    throw new Error(`[announcements] bad date ${JSON.stringify(iso)} — expected YYYY-MM-DD`);
  }
  return `${month} ${Number(m[3])}, ${m[1]}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function card(a: Announcement, indent: string, lead: boolean): string {
  return [
    `${indent}<article class="${lead ? 'news news-latest' : 'news'}">`,
    `${indent}  <div class="news-meta">`,
    `${indent}    <span class="tag tag-${a.kind}">${a.kind === 'new' ? 'New' : 'Update'}</span>`,
    `${indent}    <time datetime="${a.date}">${displayDate(a.date)}</time>`,
    `${indent}  </div>`,
    `${indent}  <h3>${esc(a.title)}</h3>`,
    `${indent}  <p>${esc(a.body)}</p>`,
    `${indent}</article>`,
  ].join('\n');
}

/**
 * The Announcements cards as an HTML fragment: newest entry as the lead card,
 * the next `GRID_COUNT` in the column below it.
 *
 * `indent` is the source indentation of the marker it replaces — the first line
 * is left flush because it inherits the marker's own indentation.
 */
export function renderAnnouncementsHtml(indent = '        '): string {
  // Stable sort, so entries sharing a date keep the order they're listed in.
  const sorted = [...ANNOUNCEMENTS].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const [lead, ...rest] = sorted;
  if (!lead) return '';

  const blocks = [card(lead, indent, true)];
  const grid = rest.slice(0, GRID_COUNT);
  if (grid.length) {
    blocks.push(
      [
        `${indent}<div class="news-grid">`,
        ...grid.map((a) => card(a, `${indent}  `, false)),
        `${indent}</div>`,
      ].join('\n'),
    );
  }
  return blocks.join('\n\n').trimStart();
}
