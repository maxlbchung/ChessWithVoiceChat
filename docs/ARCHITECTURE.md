# Architecture

Chessicles (formerly Voice Chat Chess / VCC): nine chess variants played P2P over WebRTC with optional voice
chat. Vite 5 + React 18 + TypeScript, zustand, react-router-dom v6 (hash router),
peerjs, chess.js, idb-keyval. Front end deploys to Cloudflare Pages; a small Cloudflare
Worker + D1 handles matchmaking and TURN credential minting.

There is no test framework and no linter config. Verification is `tsc -b`, hand-rolled
engine smoke tests, and Playwright drivers in the gitignored `scripts/` folder
(see `.claude/skills/verify-ui`).

## Game modes

`GameVariant` lives in `src/lib/timeControls.ts`:
`'normal' | 'merge' | 'two' | 'cash' | 'hero' | 'sweeper' | 'setup' | 'secret' | 'gravity'`.

| Variant id | UI name | Page | Engine |
| --- | --- | --- | --- |
| `normal` | Normal | `src/pages/Game.tsx` | chess.js directly |
| `merge` | Merge | `src/pages/MergeGame.tsx` | `src/lib/mergeChess.ts` |
| `two` | Guerrilla | `src/pages/TwoGame.tsx` | `src/lib/chess2.ts` |
| `cash` | Cash Money | `src/pages/CashGame.tsx` | `src/lib/cashChess.ts` |
| `hero` | Hero | `src/pages/HeroGame.tsx` | `src/lib/heroChess.ts` |
| `sweeper` | Chesssweeper | `src/pages/SweeperGame.tsx` | `src/lib/sweeperChess.ts` |
| `setup` | Setup | `src/pages/SetupGame.tsx` | `src/lib/setupChess.ts` |
| `secret` | Secret Queen | `src/pages/SecretGame.tsx` | `src/lib/secretChess.ts` |
| `gravity` | Gravity | `src/pages/GravityGame.tsx` | `src/lib/gravityChess.ts` |

Naming skew to remember: variant id `two`, engine file `chess2.ts`, UI name "Guerrilla".

Setup and Secret Queen have a pre-play stage online (60s hidden placement /
30s secret-pawn pick). In Home free play and the Sandbox they're fully
playable single-player with nothing hidden: an untimed placement stage for
both armies (Setup) and picking both fakes, each rendered with the
owner-shadow pawn marker (Secret Queen).

### Routing (`src/router.tsx`)

Hash router, single `Layout` parent: `/` → Home (lobby + free play for all variants),
`play/:gameId` → GameRoute, `join/:hostPeerId` → Join, `sandbox`, `review`, `profile`,
`settings`, and `video` → VideoEditor (**DEV-only**, lazy-gated behind
`import.meta.env.DEV` so `react-dom/server` never ships to prod).

There is no route per variant. `GameRoute` reads the lobby handoff's `timeControlId`
and dispatches on its variant (`getTimeControl(id).variant`; no handoff → normal).
Time-control ids encode variant × control; 3 controls per variant, 24 total, in
`TIME_CONTROLS` (`src/lib/timeControls.ts`).

**Code splitting.** Only Home (+ Layout, GameRoute) is in the entry chunk. Join,
Sandbox, Review, Profile and Settings (`src/pages/routePages.ts`) and the nine game
pages (`src/pages/gamePages.ts`) are separate chunks built with `lazyPage()`
(`src/lib/lazyPage.ts`): a `React.lazy` that renders synchronously once `preload()`
has resolved, and reloads once if a chunk 404s after a deploy. Layout wraps the
`<Outlet>` in `<Suspense>` and preloads nav targets on hover/focus; `router.tsx`
starts a lazy route's chunk at boot on direct entry. **Hand-off contract:** game
pages take over a live `PeerSession`, and messages that arrive before their
`setEvents()` are dropped, so the lobby must not navigate to `/play/` before the
page is loaded — Home calls `preloadGamePage(tcId)` when search/hosting starts and
awaits it before `navigate()`; Join `preloadAllGamePages()` before connecting (it
only learns the variant from `lobby-confirm`). Keep that if you add a new entry
into a game. `vite.config.ts` `manualChunks` puts vendors in long-lived chunks
(`react` incl. router + zustand, `chess`, `peerjs` — the last one lazy).

The site has three HTML entries (`vite.config.ts` rollup inputs): root `index.html` is a
static marketing landing (styles in `landing/landing.css`), `app/index.html` is the real
app, and `party/index.html` is the standalone Party page (Bughouse, Mind and Hand,
Voting Chess) — its own React root (`src/party/main.tsx` → `PartyShell` →
`pages/Party.tsx`), no router, linked only from the landing. Live URLs look like
`…/app/#/sandbox` and `…/party/?room=CODE`; in dev the app is at
`http://localhost:<port>/app/#/` and the party at `http://localhost:<port>/party/`.
Old in-app `#/party` links are forwarded to `/party/` by `router.tsx`. Shared
document setup for both React entries (pinch-zoom block, click SFX) is in
`lib/pageSetup.ts`.

## Engine layer

There is **no shared engine base class**. Each variant engine is an independent module
that converges on a duck-typed interface:

- `sqToIdx(sq)` / `idxToSq(idx)` — board is a flat 64 array, **index 0 = a8, 63 = h1**
- `initialState(...)` → `GameState` with `board: (Piece|null)[]`
- `legalMovesFrom(state, from)`, `allLegalMoves`/`allLegalBoardMoves`
- `applyMove(state, uci)` → `{ state, result } | null`
- `toFen(state)` / `fromFen(fen)`, plus draw/end detectors (`isCheckmate`, etc.)

Relationships:

- `mergeChess.ts` is the de-facto canonical `Piece`/board shape; `sweeperChess.ts`
  imports and re-exports its types; other engines redeclare compatible locals.
- `sweeperChess.ts`, `setupChess.ts`, and `secretChess.ts` delegate legality to
  chess.js. Sweeper keeps an authoritative FEN and removes mine-blast victims on
  top; mines derive deterministically from the gameId (`minesForGame`), 4 mines
  in ranks 4–5. Setup builds its opening FEN from two placement strings
  (`placementToString`/`parsePlacement`; no castling) and adds the king-capture
  rule (`kingCaptured` — an exposed king may be taken outright). Secret
  substitutes each side's fake pawn as a REAL queen for chess.js and carries
  the fake squares + revealed flags alongside (extended FEN suffix in `toFen`);
  a hidden fake's pawn-shaped moves (incl. en passant, both directions) are
  executed with a temporary queen→pawn substitution so they keep pawn SAN and
  the disguise — it reveals only on a move (or check) a pawn couldn't make,
  on reaching the last rank, or on capture.
- `heroChess.ts` is the largest engine (standard chess + all hero state; own castling,
  freeze/stun/missile/slime/earthquake/explosive substate). See "Hero system".
- `cashChess.ts` adds the economy (`SHOP_PRICES`, `CASH_IN_REWARD`, `buyUci`).
- `gravityChess.ts` is standard chess plus gravity: after every move `settle()` drops each
  non-pawn piece until it rests on a piece or the edge (`falls` on the move result drive the
  drop animation + landing dust puff in MergeBoard, via `gravityMotion()`). Its
  `GravityChess` class mirrors the chess.js calls the pages use, so `GravityGame.tsx` is a
  copy of `Game.tsx`; Home free play uses the snapshot API (`gravityInitial` /
  `gravityApply` / `gravityLegal`), the Sandbox settles freeform boards with
  `settleLetterBoard`; Review replays store a FEN per ply.
- Specials ride the normal move pipeline as pseudo-UCI strings: hero abilities are
  `!`-prefixed (`!F<sq>`, `!L<from><to>`…), cash purchases use `buyUci()` codes.
- `src/lib/boardAttacks.ts` is display-only (checkmate arrows for the video editor),
  not part of move generation.

The single board component for all variants and Review/Sandbox is
`src/components/MergeBoard.tsx` (custom drag/drop, highlights, overlays, ability
anims). Squares carry `data-sq="<square>"` — the selector every Playwright script uses.

## Hero system

Source of truth: `HERO_INFO` in `src/lib/heroChess.ts`; player-facing rules and
cooldowns in `hero.md` (root). 12 heroes in `HeroKind`/`HERO_KINDS`. Each
`HeroInfo` = `{ kind, name, blurb, glowColor, cooldownTurns, initialCooldownTurns? }`
(`null` cooldown = passive; cooldowns authored in own-turns, ×2 to plies internally).

Runtime: `GameState.heroes = { w, b }` (`AbilitySide`), plus per-mechanic arrays
(`frozen`, `missiles`, `masked`, `slimes`, `stunned`, `earthquakes`, `explosives`,
`jugTier`). Abilities are pseudo-UCI (`isAbilityUci`/`parseAbility`/`abilityUci`);
targeting via `abilityTargets(state)`. Online rosters are deterministic per game:
`heroPoolForGame(gameId)` picks `ONLINE_POOL_SIZE = 4` heroes both peers agree on.
Twin-Jutsu's shuffled back ranks come from `shuffledBackRank`/`backRanksForGame`.

UI: `HeroPicker.tsx` (cards from `HERO_INFO`, optional `pool` prop) and
`HeroAbilities.tsx` (ability buttons, cooldown display, per-hero `noTargetHint()`).

Adding a hero: see `.claude/skills/add-hero`.

## Networking

- **P2P**: `src/lib/peer.ts` — `class PeerSession` over PeerJS (public broker), one
  reliable DataConnection + one MediaConnection for voice. `setEvents()` lets Home hand
  the live session to the game page without teardown (via `src/store/lobbyHandoff.ts`,
  a plain module singleton — not zustand). Wire protocol: `WireMessage` union in
  `src/lib/types.ts`.
- **Matchmaking**: `src/lib/matchmaking.ts` posts `join | poll | cancel | stats` to one
  endpoint — in dev an in-memory matchmaker mounted at `/api/matchmake` by
  `devMatchmakerPlugin()` inside `vite.config.ts`; in prod the Worker
  (`worker/src/index.ts`, D1 tables `waiting`/`matched`/`queue_log` in
  `worker/schema.sql`).
- **TURN/ICE**: `src/lib/iceConfig.ts` — Google STUN always, plus Cloudflare Realtime
  TURN creds minted by the Worker (`action: 'turn'`), falling back to
  `VITE_TURN_URL/USER/PASS`, then STUN-only.
- **Voice**: `src/lib/voice.ts` (getUserMedia helpers) + `voiceMeter.ts`
  (`useVolume(stream)` hook). Game pages pass the streams to `PlayerCard`
  (`volumeStream`), which meters them itself so a ~30 Hz meter update re-renders
  only the card, not the page.
- PeerJS (+ webrtc-adapter/sdp, ~90 KB) is never on the first-paint path: Home and
  Join `import('../lib/peer')` when a player goes online (in parallel with the TURN
  fetch); everything else imports `type PeerSession` only. Keep it that way.
- **Clocks**: every online page drives its two clocks through `startClockLoop()`
  (`src/lib/clockLoop.ts`): rAF-measured, charged per frame to the side on move,
  but committed to state at most every 100 ms (the display's finest unit) instead
  of per frame — each commit re-renders the whole page. Read a clock between
  commits with `liveClockMs()` (outgoing move stamps), and call
  `discardPendingClock()` before overwriting one (per-move reset, adopting the
  opponent's reported clocks).

## State & persistence

- zustand: `identityStore.ts` (handle/rating/avatar; `signUp`), `settingsStore.ts`
  (localStorage key `vcc.settings.v1`).
- Everything else is IndexedDB via idb-keyval: `chess.identity.v1`,
  `chess.rating.v1`, `chess.record.v1.<gameId>`, `chess.summaries.v2.*`
  (day-bucketed history with index + aggregate, 365-day cap) — see
  `src/lib/storage.ts`.
- **Identity gate**: not a router guard — an early return in `Home.tsx` and `Join.tsx`
  rendering a sign-up form (`input[placeholder="your handle"]` + Continue). Sandbox,
  Review, Settings, and Video are not gated.
- ELO in `src/lib/elo.ts` (`STARTING_ELO = 100`, K 32→24 after 30 games).

Stale-docs warning: README still describes Ed25519 move signing and `gameRecord.ts` —
that system was removed; `identity.ts` now stores only a handle. Some old comments
(e.g. `vite.config.ts` mentioning `functions/api/matchmake.ts`) are stale too.

## Replay / video pipeline

record → export → replay → snapshot → scene → canvas → WebM:

1. `gameExport.ts` — `buildGameExport()`/`parseGameImport()` (versioned JSON), and
   `buildReplay(exp)` re-executes UCIs through the right engine into a discriminated
   `Replay`.
2. `replayView.ts` — `displayAt(replay, ply)` flattens any variant to a
   `DisplaySnapshot` (board + overlay lists: glows, frozen, missiles, sweeper counts…).
3. `Review.tsx` scrubs that in the DOM; `VideoEditor.tsx` (DEV-only) renders it to
   canvas via `videoProject.ts` (serializable `EditProject`: ply range, move timing,
   effects, music) → `videoRenderer.ts` (`SceneModel`, easing, sprites from
   `pieceSprites.ts`/`tokenSprites.ts`) → `videoExport.ts` (MediaRecorder muxing canvas
   + the SFX master bus).
4. `sandboxExport.ts` serves only the Sandbox page (8 variants, no sweeper; JSON + PNG
   export). v2 added the `setup`/`secret` variants (`setupPlacements` /
   `secretFakes` fields), v3 the `gravity` variant; there is no sandbox JSON
   importer, the version stamp just distinguishes shapes.

## Conventions

- **Versioning** is four separate systems — know which one you're touching:
  1. `APP_VERSION` in `src/lib/version.ts` (decoupled from package.json). Bump rules
     are commented in the file; shown in `Layout.tsx` corner tag and stamped on
     exports.
  2. Export format versions — `EXPORT_FORMAT_VERSION` (`gameExport.ts`),
     `SANDBOX_EXPORT_VERSION` (`sandboxExport.ts`), `VIDEO_PROJECT_FORMAT`
     (`videoProject.ts`), stamped as `formatVersion` on saved JSON. Bump when the
     schema changes shape, and keep `parse*Import` accepting older versions (parsers
     currently default missing `formatVersion` to 1).
  3. Storage key versions — IndexedDB/localStorage keys embed a version
     (`chess.summaries.v2.*`, `chess.identity.v1`, `vcc.settings.v1`,
     `vcc.washes.v1` — the watercolor next-visit cache). Never mutate a
     stored shape in place: bump the key version and write a migration; the pattern is
     `ensureMigrated()` in `storage.ts` (memoized one-shot v1→v2 fan-out).
  4. Landing-page Announcements — the news column at `/` is the user-facing
     changelog. Entries live in `landing/announcements.ts`; the
     `landing-announcements` plugin in `vite.config.ts` renders them into the
     `<!--announcements-->` marker in the root `index.html` at dev and build time,
     so the landing page ships as static HTML with no JS. Sorting, the lead-card
     split and date formatting are derived — adding an entry is the whole edit
     (see the `release` skill). Entries are for big features and patches only,
     never small tweaks.
- **CSS**: one monolithic `src/styles.css`. No modules/Tailwind. `:root` design tokens,
  BEM-ish kebab-case classes, per-instance color via inline CSS vars
  (`['--hero-color' as any]`). Landing page has its own `landing/landing.css`, which
  **mirrors the app's tokens** — change one, change both.
- **Design system ("Sketchbook")** — a light watercolor + line-art look: cold-press
  paper ground, sepia-ink structure, transparent watercolor washes for color.
  **One type family, three roles**: Shantell Sans (variable, **self-hosted** in
  `src/fonts/` — Google's own unicode-range subsets + OFL, `@font-face` in
  `src/fonts/fonts.css`, imported by `main.tsx` and `landing.css`; both HTML entries
  `<link rel="preload">` the Latin subset) backs `--font-display`, `--font-body` and
  `--font-mono`, so the faces read as one hand. Keep using the right token anyway —
  the roles differ by variation axes and each token has its own offline fallback:
  - `--font-display` — page titles, section heads, outcome announcements, avatar
    initials, big stats. Display selectors get `font-variation-settings: "INFM" 100,
    "BNCE" 45` (fully informal, bouncy) and zero tracking — the list is in the
    "Sketchbook overrides" block at the end of `src/styles.css`.
  - `--font-body` — all UI and prose; `html, body` run `"INFM" 35`.
  - `--font-mono` — **anything read as data** (clocks, ratings, coordinates, move
    lists, dates, counts) and the tracked micro-caps idiom (`--track-label`,
    `.label-caps`). Shantell has real tabular figures, which `body` turns on
    globally, so columns of numbers still line up.
- **Procedural watercolor** — `src/lib/watercolor.ts` `paintWashes()` builds random
  SVG-filter paintings and publishes them as CSS variables on `<html>`:
  `--wash-page` (the page splotches, `body::before`; regenerated on every load and
  route change — `Layout.tsx`, `landing/wash.ts`), and once per document
  `--wash-primary-{1,2,3}` / `--wash-secondary-{1,2,3}` (fill swatches covering a
  button/dropdown face, inset a few px inside the ink outline), `--wash-ring-{1,2,3}`
  (the inverse — paint only round the edge — for selected states: `.selected`,
  `.active`), all rotated by `:nth-child`, `--wash-panel` (tileable mottle on plates),
  `--paper` (cold-press paper from `src/textures/paper.svg`: lit tooth + pulp
  cloudiness + fibres, as sepia-with-alpha; `body::after`, landing `.grain`, every
  plate), and `--blot-{1,2,3}` (watercolor splash shapes
  used only as CSS **masks**: hero auras and every hero/minefield burst, flash, orb
  and ring are masked by a blot so their gradients land as paint splashes — the
  "Watercolor effects" block in `src/styles.css` lists the masked classes; a new
  effect element should join it). Hero colors (`HERO_INFO.glowColor`) are muted
  pigments, and piece "glows" are hard off-register `drop-shadow`s with no blur.
  **The board is "Ink & wash"** (v2.43.2): no SVG filters at runtime. Its
  watercolor comes from small static bitmaps in `src/textures/wash/` (made by
  `generate.mjs` beside them — rerun it to change them): `piece-{w,b}`, `board`
  and the `glaze-{1,2,3}` masks. Pieces in `src/lib/pieceSvgs.tsx`: a smooth
  gradient lit from the upper left (ivory / slate-indigo), the `piece-{w,b}.webp`
  wash as an SVG `<pattern>` over it (offset per piece kind), pigment pooled inside
  the outline (a stroke clipped to the body), a faint off-register tint, and
  broad-nib outlines (each ink line drawn 3× nudged along a ~37° nib →
  calligraphic thick-thin). The **ground is painted on `.merge-board` itself**
  (`boardGround` in `MergeBoard.tsx`: icy `#d4e0e5` / steel `#7599af` conic
  checker, Chesssweeper's mine band, and `board.webp` — cool mottle + faint paper
  tooth); the squares are transparent and the board is `isolation: isolate`.
  Square highlights (`.sq-wash`, the "Board marks" block in `styles.css`) are
  single, near-circular paint splats masked by `glaze-*` (the page-background
  splotch recipe — pooled edge, mottle, paper tooth; the image spans 1.5
  squares; purple last move, green selection) at `z-index: -1` — between the ground and
  the squares, so they poke a little into neighbours under
  every piece and mark. Don't give squares an opaque
  background again: it would hide the splotches. Move targets are the classic
  pre-watercolor dot and rings. Every board wrapper wears `--board-frame`
  (`styles.css` `:root`, a thick-thin rule). Mode-specific ability effects keep
  their full watercolor treatment.
  The structural parts of effects are **line-art sprites** in `src/textures/fx/`
  (ice crystal, snowflake, shards, sword blade, wings, rubble, specks, slime droplet,
  drops, flag, bomb, star, paper shreds): sepia ink outlines over pigment washes,
  plain paths/gradients, no filters. The "Watercolor effects: line art" block in
  `src/styles.css` maps them onto the effect classes; emoji glyphs in the board
  (snowflake, stun stars, sweeper flag, minefield bombs) are replaced by sprites.
  House rule for new effects: no `0 0 <blur>` glows (box-, text- or drop-shadow) —
  use a pigment wash, an ink line, or a hard pencil offset (`2px 3px 0`).
  `scripts/fx-harness.tsx` (gitignored, open at `/scripts/fx-harness.html#<scene>` on
  the dev server) renders every effect in isolation; `scripts/verify-fx.mjs` scrubs
  each animation and screenshots frames.
  `ink-rule.svg` (the `.page-title` underline) is
  a plain SVG with no filters. Board square colors are inline in `MergeBoard.tsx`
  and mirrored in `videoRenderer.ts`.

  **Performance rules** (the first version of this cost 0.5 s main-thread stalls on
  load and on every route change):
  1. Never hand CSS an SVG that contains filters. Chrome re-runs the filter graph
     whenever it rasterizes the image — at device resolution, per element size,
     after invalidations. Everything goes through `bake()` (SVG → canvas → PNG blob
     URL), once.
  2. Keep each bake under ~50 ms and run it in an idle callback: the page wash
     bakes at 0.35× CSS resolution with 3 noise octaves; swatches/textures at 1×.
  3. No `mix-blend-mode` / `background-blend-mode` on large or frequently
     repainted layers (the full-screen paper, the board) — textures are authored
     as color + alpha and use plain alpha blending.
  4. Every `var(--wash-*)` / `var(--paper)` use needs a cheap fallback (`none` or a
     gradient), never an SVG file.
  Measure with `scripts/perf-theme.mjs` against `npm run preview` (long tasks and
  frame times; pre-rebrand baseline: FCP ~0.4 s, no long tasks during navigation).
  5. Publish custom properties on `<html>` in batches: each write restyles the
     whole document (`bakeOnce` sets all fourteen at the end). `--wash-page`
     is declared on `body::before` by a small `<style data-wash>` sheet
     instead, so a route change restyles one element.
  6. Keep bakes off the critical path: each visit bakes the NEXT visit's full
     set (IndexedDB `vcc.washes.v1`, taken and deleted on load, so no painting
     is ever shown twice) and the next route's page wash, both only after the
     player has left the page alone for a few seconds (`whenUndisturbed`).

  **Board performance** (v2.43.3–2.43.4; measured on a Pixel 7 profile with
  4× CPU throttling — tap-to-paint, long tasks, clock-tick cost):
  - Pieces are drawn from one SVG sprite sheet (all 13 kinds, textures
    inlined as data URIs) once it has been decoded in idle time after the
    first paint: each piece is `<svg viewBox=cell><image href=sheet/></svg>`,
    2 nodes instead of ~45 (a board went from ~1,600 elements to ~240). Until
    then the inline SVG stands in; `renderPieceSvg()` keeps the inline markup
    for the video exporter. Inside the inline drawing: no `transform` or
    `opacity` on shapes (each makes a paint property node — offsets are
    baked into the coordinates, single-shape opacity is fill-/stroke-opacity)
    and `pointer-events: none` on the `<svg>`. `renderPiece()` returns a
    cached element per piece + size so React skips the subtree.
  - `MergeBoard` is a thin wrapper around a memoized board: callbacks are
    made stable (they call the page's latest ones) and data props are
    compared by value, so page re-renders that don't change the board (clock
    commits every 100 ms, chat, voice) cost nothing. Pages must keep building
    props immutably — mutating a prop array in place would no longer
    re-render the board.
  - A piece drag moves the floater by writing its position to the DOM; the
    board re-renders only when the square under it changes. Piece sprites
    are memoized with stable pointer handlers, keep their React key after a
    slide/pop animation clears (no remount), and hover tracking ignores
    touch pointers.
  - Clocks: with `committedMs` (every game page passes it), `clockLoop.ts`
    commits only when the running clock's display would change — once a
    second above 10 s — instead of every 100 ms.
  - Never call `chess.history()` (verbose or not): it replays the whole game
    with SAN generation (~5 ms at 80 plies on a desktop). Use `plyCount()`
    (`src/lib/plyCount.ts`) for lengths, and keep a per-ply log next to the
    chess.js instance for SAN / last move (`freeLogRef` in `Home.tsx`,
    `sanLogRef` + `moves` in `Game.tsx`).
  - `[data-sq]:active *` (the grabbing cursor) restyles a whole square per
    press; it is gated to `(any-pointer: fine)`.

- **Scrollbars** (block at the top of `src/styles.css`, mirrored in `landing.css`).
  Three things that are easy to get wrong:
  1. *Document gutter* uses `html { overflow-y: scroll }`, **not**
     `scrollbar-gutter: stable`. The root element's `overflow` propagates to the
     viewport, so `html` computes `overflow: visible`, isn't a scroll container, and
     the gutter property is silently a no-op there (measured in Chrome 148).
  2. *Panel gutters* use `scrollbar-gutter: stable`, which does work — those are real
     `overflow-y: auto` containers. Set by name, never via `*`, or every
     `overflow: hidden` box gets a phantom gutter.
  3. *Styling*: `scrollbar-width`/`scrollbar-color` and `::-webkit-scrollbar` are
     **mutually exclusive in Chromium** — setting `scrollbar-width` switches it to the
     native renderer and the pseudo-element rules are ignored (OS stepper arrows come
     back). The standard properties are therefore gated behind
     `@supports not selector(::-webkit-scrollbar)` so only Firefox takes them.

  Scroll containers today: the document (app + landing), `.moves-panel`, `.chat-log`,
  `.custom-select-popover`, `.vid-timeline-scroll`, and `textarea`. A new one needs
  adding to the gutter list and, if vertical, the hairline-track-rule list.
- Surface tokens: `--rule` / `--rule-strong` are the ink lines that structure every
  panel (prefer them over `--border`); `--plate` is the offset pencil shadow that
  makes a card read as a sheet laid on paper; `--sketch-radius-sm` is the wobbly
  hand-drawn corner applied to plates and buttons (list in the overrides block — a
  new panel class should join it). `--accent` is an indigo wash; `--brass` (burnt
  sienna) is the warm counter-accent (dates, secondary tags). Don't add glows —
  emphasis is ink and wash, not light. `.app-shell` sits above the paper tooth.
  `.page`/`.page-narrow` children get a staggered route-reveal animation, so page
  content is expected to be a handful of direct-child blocks.
- **SFX**: `src/lib/sfx.ts` — fully procedural Web Audio, no audio files, one master
  gain. `Layout.tsx` plays a click for every `button, a` via a capture-phase listener;
  opt out with `data-no-sfx`.
- **Sprites**: pieces are SVG (`pieceSvgs.tsx`; drawn from a sprite-sheet image once
  it's ready — see "Board performance"): Cburnett geometry (CC BY-SA)
  redrawn as ink line art over watercolor — off-register bleed, gradient body wash,
  pooled edge, ink outline, seeded-jitter sketch pass. Plain fills/strokes only, never
  SVG filters (pieces repaint every move); the video
  editor rasterizes them (`pieceSprites.ts`). Only video badges are real PNGs
  (`public/tokens/`).
- **Types**: `src/lib/types.ts` holds cross-cutting app types only; each engine owns
  its own `Piece`/`GameState` and consumers alias on import.
- **Comments** carry real decision history — read them before refactoring; a few are
  stale (flagged above).

## Build & deploy

- `npm run dev` — Vite dev server (config port 5173, but see the port gotcha in
  CLAUDE.md). `npm run build` = `tsc -b && vite build`.
- `npm run deploy` — build + `wrangler pages deploy dist --project-name=chess-vc`
  (Cloudflare Pages). `npm run deploy:worker` — the matchmaker Worker
  (`worker/wrangler.toml`, D1 binding).
- `.github/workflows/deploy.yml` additionally auto-deploys to **GitHub Pages** on push
  to main (build with `GITHUB_PAGES=true`, which flips Vite's `base`).
- `public/_headers` marks `/assets/*` (content-hashed) `immutable` for a year on
  Cloudflare Pages; HTML keeps the revalidating default. `public/_routes.json` keeps
  static assets from invoking `functions/_middleware.ts` (the pages.dev redirect).
  The `landing-prefetch-app` plugin makes the landing page prefetch the app's
  entry chunks + CSS after its own `load` (idle), so "Start playing" is cached.
- Measuring: `scripts/perf-load.mjs` (cold loads per route, CPU/network throttled,
  against `npm run preview -- --port <p>`), `scripts/perf-landing-to-app.mjs`, and
  `scripts/verify-online.mjs` / `verify-friend.mjs` (two-client games via the dev
  matchmaker + a local broker: `npx peerjs --port 9100 --host 127.0.0.1`, build with
  `VITE_PEER_HOST=127.0.0.1 VITE_PEER_PORT=9100 VITE_MATCHMAKE_URL=/api/matchmake`).
- Two wrangler configs: root `wrangler.toml` (Pages) vs `worker/wrangler.toml`
  (Worker). D1 setup steps are in README.
