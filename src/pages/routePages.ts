import { lazyPage } from '../lib/lazyPage';

// Lazily-loaded top-level pages (everything but Home and the game pages —
// see router.tsx and gamePages.ts). Exported as one table so Layout can
// preload a page when the pointer heads for its nav link.
export const ROUTE_PAGES = {
  Join: lazyPage(() => import('./Join').then((m) => m.Join)),
  Sandbox: lazyPage(() => import('./Sandbox').then((m) => m.Sandbox)),
  Review: lazyPage(() => import('./Review').then((m) => m.Review)),
  Profile: lazyPage(() => import('./Profile').then((m) => m.Profile)),
  Settings: lazyPage(() => import('./Settings').then((m) => m.Settings)),
  Party: lazyPage(() => import('./Party').then((m) => m.Party)),
};
