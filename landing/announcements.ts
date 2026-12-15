// The user-facing changelog. This list is the single source of truth: the
// `landing-announcements` plugin in vite.config.ts renders it into the root
// index.html at dev and build time, so shipping an announcement means adding
// one entry here — no HTML surgery, no demoting the previous lead card by hand.
// The page that ships is still plain static HTML; nothing is fetched or
// rendered at runtime.
//
// Writing an entry (see the `release` skill):
//   - roughly one per notable feature — anything worth a minor APP_VERSION
//     bump. Patch-level fixes don't get announcements.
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
    date: '2026-12-15',
    kind: 'update',
    title: 'An ink & wash board',
    body: 'The board has a new look: elegant pieces drawn with a calligraphy pen and filled with real watercolor, an icy-blue board with a light watercolor texture, textured watercolor splats in purple (last move) and green (your selection), just poking past the square, and the classic dots and rings for moves, captures and abilities.',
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
    title: 'Faster loads, clearer board',
    body: 'The app loads about 40% less code up front and runs lighter during games. Last-move paint now fills the whole square, and selection, captures, check and move hints are easier to read at a glance.',
  },
  {
    date: '2026-10-28',
    kind: 'update',
    title: 'Every effect, hand-drawn',
    body: 'All the board effects are now ink-and-watercolor: frozen pieces sit in a sketched ice crystal, the Warlord swings an inked sword, slime kings float in a droplet of green water, explosions bloom in paint, and the Chesssweeper flags, move hints and highlights are painted to match.',
  },
  {
    date: '2026-10-28',
    kind: 'update',
    title: 'Heroes in watercolor',
    body: 'Hero auras are now splashes of paint under each king, in a pigment for every hero, and the ability effects — frost, explosions, Hollow Purple and the rest — burst as watercolor instead of glowing light.',
  },
  {
    date: '2026-10-28',
    kind: 'update',
    title: 'Hand-painted pieces',
    body: 'Every chess piece has been redrawn to match the new look: inked outlines with a watercolor wash, cream for white and deep indigo for black. Same shapes you know, just painted.',
  },
  {
    date: '2026-10-27',
    kind: 'update',
    title: 'A fresh coat of paint',
    body: 'Chessicles has a new look: watercolor on warm paper, hand-drawn ink lines and hand-lettered type. The washes are painted fresh every time you open a page — buttons included — so it never looks quite the same twice.',
  },
  {
    date: '2026-08-20',
    kind: 'update',
    title: 'Better on your phone',
    body: 'Chessicles now fits your phone properly. The header reflows instead of spilling off the edge, nothing scrolls sideways any more, and the page no longer pinch-zooms out from under you mid-game. Boards, menus and settings all reshape themselves for small screens — tablets included.',
  },
  {
    date: '2026-08-19',
    kind: 'update',
    title: 'Secret Queen: deep cover',
    body: 'The disguise just got better. Your secret queen now stays hidden as long as it moves like a pawn — single steps, the double-step, diagonal captures, even en passant. Only a move a pawn could never make blows its cover. March it up the board in plain sight, then strike.',
  },
  {
    date: '2026-08-18',
    kind: 'update',
    title: 'Setup & Secret Queen, now solo too',
    body: 'The two newest variants have joined free play and the Sandbox. Drill Setup Chess by arranging both armies yourself before the merged game begins, or crown both secret queens and watch the disguise drop — nothing is hidden when you drive both sides, so it’s the perfect place to rehearse your schemes.',
  },
  {
    date: '2026-08-17',
    kind: 'new',
    title: 'Secret Queen: one pawn is lying',
    body: 'Before the game starts, both players get 30 seconds to secretly crown one of their pawns. It moves like a queen from the very first move — but to your opponent it looks like an ordinary pawn until it strikes, and then the disguise drops for good. Pick your moment: an early reveal wins material, a late one wins games.',
  },
  {
    date: '2026-08-17',
    kind: 'new',
    title: 'Setup Chess: bring your own opening',
    body: 'A new variant where the opening is yours to invent. Both players get 60 secret seconds to arrange their army anywhere on their own half of the board — castle your king in a corner, stack the center, fan your pawns out wide. When the clock runs out the two halves are revealed and a normal game begins. No castling, no book lines, no mercy for a badly hidden king.',
  },
  {
    date: '2026-07-29',
    kind: 'update',
    title: 'A new look, everywhere',
    body: 'The whole app has been redrawn as a chess bulletin: an editorial serif for headings, a proper monospace for everything you read as a number — clocks, ratings, board coordinates, move lists — and panels that sit on the page like printed plates instead of frosted glass. Same board, same rules, considerably better dressed.',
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
    title: 'Kamakaze arms your own pieces',
    body: 'Mark one of your pieces as a bomb. It detonates when it captures or gets captured, clearing everything within a square — and any other armed piece caught in the blast goes off too.',
  },
  {
    date: '2026-07-27',
    kind: 'new',
    title: 'Gojo spawns Hollow Purple',
    body: 'It appears next to your king and drifts one square every ply in a straight line to the edge of the board, annihilating everything it touches on the way. Your own pieces included.',
  },
  {
    date: '2026-07-27',
    kind: 'update',
    title: 'Goofball forces two moves',
    body: 'One activation now puppets your opponent twice — any pieces, the same piece twice allowed — before they get a move of their own back.',
  },
  {
    date: '2026-06-07',
    kind: 'new',
    title: 'Emoji reactions in online games',
    body: `Fire off a reaction mid-game and it pops up as a speech bubble on your opponent's board — the fastest way to say "really?" without unmuting.`,
  },
  {
    date: '2026-06-06',
    kind: 'new',
    title: 'Juggernaut joins the Hero roster',
    body: 'A king that eats the pieces sent to kill it. Every absorbed attacker tiers it up — earthquake, then edge charge, then the slam.',
  },
  {
    date: '2026-06-06',
    kind: 'update',
    title: 'Captured-piece counters',
    body: "Both sides' captures are tracked next to the board, so material is readable at a glance instead of counted from memory.",
  },
  {
    date: '2026-06-03',
    kind: 'update',
    title: 'Flight rework',
    body: 'Flight now teleports any one of your pieces to any empty square, instead of only the squares next to your king.',
  },
  {
    date: '2026-05-28',
    kind: 'new',
    title: 'Pinned games on your profile',
    body: 'Pin the games worth keeping. They stay at the top of your history and open straight into the review board.',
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
