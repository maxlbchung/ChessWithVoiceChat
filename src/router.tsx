import { lazy, Suspense, useEffect } from 'react';
import { createHashRouter, Navigate } from 'react-router-dom';
import { Home } from './pages/Home';
import { GameRoute } from './pages/GameRoute';
import { Layout } from './components/Layout';
import { ROUTE_PAGES } from './pages/routePages';

// Home (lobby + free play) is the landing route for nearly every visit, so it
// stays in the entry chunk. Every other page is its own lazily-loaded chunk
// (routePages.ts; the eight game pages behind GameRoute are in gamePages.ts).
// Layout wraps the <Outlet> in <Suspense> and preloads a page's chunk on nav
// intent (hover / focus / touch), so a click rarely has to wait for it.
const { Join, Sandbox, Review, Profile, Settings } = ROUTE_PAGES;

// Party used to be an in-app route (#/party?room=CODE); it's now its own page
// at /party/, one level up from /app/. Forward old links — invites already
// shared — keeping the room code: at boot for a fresh load, and via the
// `party` route below when the hash changes inside an open app.
function forwardToPartyPage(): boolean {
  const path = window.location.hash.replace(/^#/, '');
  if (!path.startsWith('/party')) return false;
  const q = path.indexOf('?');
  window.location.replace('../party/' + (q >= 0 ? path.slice(q) : ''));
  return true;
}
forwardToPartyPage();
function PartyMoved() {
  useEffect(() => { forwardToPartyPage(); }, []);
  return null;
}

// Opened straight onto a lazy route (a shared join link, a bookmarked
// sandbox)? Start that chunk now, while React is still booting, rather than
// when the router first renders the route.
{
  const path = window.location.hash.replace(/^#/, '');
  const direct =
    path.startsWith('/join/') ? Join :
    path.startsWith('/sandbox') ? Sandbox :
    path.startsWith('/review') ? Review :
    path.startsWith('/profile') ? Profile :
    path.startsWith('/settings') ? Settings :
    null;
  direct?.preload();
}

// DEV-only video editor. Gating the lazy() behind the statically-false
// `import.meta.env.DEV` lets Rollup constant-fold it to null in production and
// drop the dynamic import entirely — so neither the page nor its heavy
// react-dom/server dependency ship in the prod build.
const VideoEditor = import.meta.env.DEV
  ? lazy(() => import('./pages/VideoEditor').then((m) => ({ default: m.VideoEditor })))
  : null;

const devRoutes = VideoEditor
  ? [
      {
        path: 'video',
        element: (
          <Suspense fallback={<div className="page muted">Loading editor…</div>}>
            <VideoEditor />
          </Suspense>
        ),
      },
    ]
  : [];

export const router = createHashRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'play/:gameId', element: <GameRoute /> },
      { path: 'join/:hostPeerId', element: <Join /> },
      { path: 'sandbox', element: <Sandbox /> },
      { path: 'party', element: <PartyMoved /> },
      { path: 'review', element: <Review /> },
      { path: 'profile', element: <Profile /> },
      { path: 'settings', element: <Settings /> },
      ...devRoutes,
      // Unknown routes (including retired ones, e.g. the old /civilization
      // game) fall back to Home instead of react-router's error screen.
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);
