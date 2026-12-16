import { lazyPage } from '../lib/lazyPage';
import { getTimeControl, type GameVariant } from '../lib/timeControls';

// One lazily-loaded chunk per online game page, so a lobby visit doesn't pay
// for eight game UIs and a Hero match doesn't download Setup's. GameRoute
// renders these; the lobby (Home, Join) calls preloadGamePage() while it is
// still matchmaking / connecting and awaits it before navigate(), so the page
// mounts synchronously and takes over the PeerSession as promptly as before.
export const GAME_PAGES = {
  normal: lazyPage(() => import('./Game').then((m) => m.Game)),
  merge: lazyPage(() => import('./MergeGame').then((m) => m.MergeGame)),
  two: lazyPage(() => import('./TwoGame').then((m) => m.TwoGame)),
  cash: lazyPage(() => import('./CashGame').then((m) => m.CashGame)),
  hero: lazyPage(() => import('./HeroGame').then((m) => m.HeroGame)),
  sweeper: lazyPage(() => import('./SweeperGame').then((m) => m.SweeperGame)),
  setup: lazyPage(() => import('./SetupGame').then((m) => m.SetupGame)),
  secret: lazyPage(() => import('./SecretGame').then((m) => m.SecretGame)),
  gravity: lazyPage(() => import('./GravityGame').then((m) => m.GravityGame)),
} satisfies Record<GameVariant, unknown>;

// Resolves once the page for this time control is loaded. Never rejects: a
// failed background fetch just leaves the route to retry (and, if the build
// changed under a stale tab, reload) when it renders.
export function preloadGamePage(timeControlId: string): Promise<void> {
  const variant = getTimeControl(timeControlId)?.variant ?? 'normal';
  return GAME_PAGES[variant].preload().catch(() => {});
}

// Join can't know the variant until the host's lobby-confirm arrives, and the
// host navigates the moment it sends it — so the joiner fetches every game
// page up front, while the broker/ICE handshake is still in flight.
export function preloadAllGamePages(): Promise<void> {
  return Promise.all(Object.values(GAME_PAGES).map((p) => p.preload().catch(() => {}))).then(() => {});
}
