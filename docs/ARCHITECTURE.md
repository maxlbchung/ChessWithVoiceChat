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
`TIME_CONTROLS` (`src/lib/timeControls.ts`): 3, 3+2, 10 and 10+15 for every mode; retired
controls stay resolvable by id for saved games.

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
     (`chess.summaries.v2.*`, `chess.identity.v1`, `vcc.settings.v1`). Never mutate a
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
- **Design system ("Liquid glass")** — see-through glass over plain white glass waves
  (kept faint so they never compete with the board); deep-water teal (`--accent`) with copper
  (`--brass`) against it.
  - **Tokens** live in `src/glass.css`, imported by both `src/styles.css` and
    `landing/landing.css` (nothing is mirrored by hand): `--pane` / `--pane-edge` (a
    panel's body and bevel), `--lozenge` / `--lozenge-edge` (clear controls), `--tint` /
    `--tint-edge` (the primary control), `--ring` (chosen), `--r-*` (corners),
    `--board-frame`, `--spring` (press motion). `prefers-reduced-transparency` swaps
    the panes for solid fills there.
  - **Dark mode** (Settings, off by default) is `data-theme="dark"` on `<html>`, set before
    first paint by a small inline script (`src/lib/theme.ts`, injected into all three pages by
    `vite.config.ts`). Tokens are overridden in `glass.css`; surfaces that spell out a light
    color have an override in the "Dark mode" blocks at the end of `styles.css`, `party.css`
    and `landing.css`, so a new one needs a dark counterpart. The board, its marks and effects
    are the same in both themes. Anything that holds a piece off the board stays pale: black
    pieces vanish on a dark pane.
  - **Board size**: on desktop (≥1101px) the "the board gets the screen" block in `styles.css`
    (and its twin in `party.css`) sets `--max-board` to the window height minus whatever
    shares it, and lifts `.main`'s 1320px cap on board pages. Adding anything above or below a
    board there means adjusting that number. Phones and tablets have their own rules.
  - **The theme layer** is the "Glass layer" block near the end of `src/styles.css`. A
    new panel class should join its pane list; a new button, its control list.
  - **Type**: Manrope (variable, self-hosted in `src/fonts/`) for all three roles; glass
    titles alone use round-ended Nunito (`--font-title`).
    Labels are plain sentence case — no tracked micro-caps. Keep using the right token:
    `--font-display`, `--font-body`, `--font-mono` (anything read as a figure; `body`
    turns on tabular figures globally).
  - **Baked bitmaps** in `src/textures/glass/`, all rendered by `generate.mjs` beside
    them (rerun it to change them): `pieces.webp` (the 13 pieces), `board.webp` (a 2x2
    block of tiles), `backdrop.webp`, `lens.webp`, and `fx/*` (effect sprites). One lighting model
    (`shade`: domed height field -> normals -> softbox reflection, Fresnel, light
    focused on the far side, edge absorption) makes pieces, ice, shards, bombs and
    stars look cast from the same material. Piece geometry is edited there.
  - **Lenses** (`src/lib/glass.ts`): glass that really bends what is behind it, via SVG
    displacement maps in `backdrop-filter`. Chromium with a mouse only; elsewhere the
    same glass is see-through but doesn't bend.
    - *Panes* (the `LENS` selector list): a map per element size, bending the rim. A new
      pane class should join the list.
    - *Pieces* (`pieceLens`, `GlassPiece` in `MergeBoard.tsx`): baked maps from
      `lens.webp`. Top row = on the board; bottom row = in hand, a 2x magnifying glass.
    - *The liquid lens*: one drop on `<body>` that glides to the hovered control (`HOVER`
      list) and bends its edges; the label's swell is CSS ("Under the lens").
    - *Titles* (`src/lib/glassText.ts`): `.page-title`, `.hero-title` and `.section-title`
      are cast in glass at runtime, one canvas per letter over the (transparent) real
      text, each on a spring that the pointer kicks. Every browser; the jiggle respects
      reduced motion.
    - An ancestor with `filter`, `opacity` < 1 or a mask cuts a lens off from the page
      behind it. Put those on the artwork beside the lens (`GlassPiece`'s `filter` prop).
  - **The board**: the ground is painted on `.merge-board` itself (`boardGround` in
    `MergeBoard.tsx`), the squares are transparent and the board is
    `isolation: isolate`. Square highlights (`.sq-wash`, the "Board marks" block) are
    tinted glass tiles at `z-index: -1`, between the ground and the squares; don't give
    squares an opaque background or they vanish. Tile colors are mirrored in
    `videoRenderer.ts` for exports.
  - **Effects** (the "Glass effects" block): nothing is a flat glow. A burst is a
    `splash-*` sprite, an orb or puff an `orb-*` bubble, a shockwave a `ring-*`, each in
    up to eight tints (`HUES` in `generate.mjs`); solid parts (ice, rubble, blade) are
    their own `fx/` sprites. `Bubble` in `MergeBoard.tsx` adds a live lens.

  **Theme performance rules**:
  1. In stylesheets, `backdrop-filter` only on panes that float over content; lenses are
     added by `glass.ts`, which skips touch devices and very large panes.
  2. Never hand CSS an SVG that contains filters, and no `mix-blend-mode` on large or
     frequently repainted layers. Bake it in `generate.mjs` instead.
  3. Nothing in the backdrop animates: it sits behind every pane.

  **Board performance** (v2.43.3–2.43.4; measured on a Pixel 7 profile with
  4× CPU throttling — tap-to-paint, long tasks, clock-tick cost):
  - Pieces are cells of one bitmap sheet: each is
    `<svg viewBox=cell><image href=sheet/></svg>`, 2 nodes (a board is ~240 elements).
    The HTML entries preload the sheet. `renderPiece()` returns a cached element per
    piece + size so React skips the subtree, and the `<svg>` ignores pointer events.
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
- Hairlines: `--rule` / `--rule-strong` divide rows inside a pane. Panes themselves have
  no border; `--pane-edge` is their edge. `.page`/`.page-narrow` children get a
  staggered route-reveal animation, so page content is expected to be a handful of
  direct-child blocks.
- **SFX**: `src/lib/sfx.ts` — fully procedural Web Audio, no audio files. One small
  instrument (struck glass, rubbed rim, drops and bubbles, a little breath, sub), tuned to D major pentatonic so
  overlapping cues stay consonant. Everything goes through a short synthetic room and a
  soft limiter (`getMix`) into one master gain. Cues are builders `(dest, t)`; lines
  marked SYNC are timed to an animation or another cue. `Layout.tsx` plays a click for
  every `button, a` via a capture-phase listener; opt out with `data-no-sfx`. Links
  between documents (landing, app, Party) play a cue that finishes before the page is
  replaced (`src/lib/leavePage.ts`), and glass titles chime
  as the pointer brushes them (`playChime`).
- **Sprites**: pieces are `src/textures/glass/pieces.webp` (Cburnett geometry, CC BY-SA),
  drawn by `pieceSvgs.tsx` and cut up for canvas exports by `pieceSprites.ts`. Only video
  badges are separate PNGs (`public/tokens/`).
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
