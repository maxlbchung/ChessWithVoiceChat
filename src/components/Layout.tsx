import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useIdentityStore } from '../store/identityStore';
import { APP_VERSION } from '../lib/version';
import * as sfx from '../lib/sfx';
import { paintWashes } from '../lib/watercolor';
import { ROUTE_PAGES } from '../pages/routePages';

// Nav links start fetching their page's chunk on intent (pointer over / keyboard
// focus), which on desktop usually finishes before the click lands.
const preloadOnIntent = (page: { preload: () => Promise<void> }) => {
  const preload = () => { page.preload(); };
  return { onPointerEnter: preload, onFocus: preload };
};

// Suspense fallback for a lazily-loaded page. Most chunk fetches finish well
// inside the delay, so the common case is a brief blank instead of a flash of
// "Loading…" before the page's own reveal animation.
function RouteFallback() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShow(true), 250);
    return () => clearTimeout(t);
  }, []);
  return show ? <div className="page-narrow muted">Loading…</div> : null;
}

export function Layout() {
  const { identity, rating, avatar, loaded, load } = useIdentityStore();
  const location = useLocation();

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  // A fresh watercolor painting (page splotches + button/panel washes) on
  // every open and every route change.
  useEffect(() => {
    paintWashes();
  }, [location.pathname]);

  // On phones the nav is a sideways-scrolling strip (styles.css); keep the
  // current page's link in view so you can see where you are. Only the strip
  // scrolls — never the page.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('a.active');
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const left = active.offsetLeft - nav.offsetLeft;
    nav.scrollLeft = left - (nav.clientWidth - active.offsetWidth) / 2;
  }, [location.pathname]);
  // …and fade whichever edge has more links past it, so a strip that happens
  // to end on a whole word still reads as scrollable.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => {
      const max = nav.scrollWidth - nav.clientWidth;
      const edges = [];
      if (max > 2 && nav.scrollLeft > 2) edges.push('start');
      if (max > 2 && nav.scrollLeft < max - 2) edges.push('end');
      nav.dataset.fade = edges.join(' ');
    };
    update();
    nav.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      nav.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  // Global click SFX for any interactive control — buttons + router links
  // (the nav <Link>s render as <a>). Anything that opts out via data-no-sfx
  // or is disabled is skipped, so action-specific SFX (queue, select,
  // open/close, chat send) don't double up.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const el = target.closest('button, a');
      if (!el) return;
      if (el.tagName === 'BUTTON' && (el as HTMLButtonElement).disabled) return;
      if (el.hasAttribute('data-no-sfx')) return;
      sfx.playClick();
    };
    document.addEventListener('click', handler, { capture: true });
    return () => document.removeEventListener('click', handler, { capture: true } as any);
  }, []);

  return (
    <div className="app-shell">
      <header className="topbar">
        {/* The brand leaves the app entirely for the static landing page.
            It's a plain <a>, not a router <Link>: the landing is its own
            document one level up from /app/ (relative so it still resolves
            under a non-root base). */}
        <a href="../" className="brand">
          <span className="brand-mark">♞</span>
          <span className="brand-text">Chessicles</span>
        </a>
        <nav className="topnav" ref={navRef}>
          <Link to="/" className={location.pathname === '/' ? 'active' : ''}>
            Play
          </Link>
          <Link
            to="/sandbox"
            {...preloadOnIntent(ROUTE_PAGES.Sandbox)}
            className={location.pathname.startsWith('/sandbox') ? 'active' : ''}
          >
            Sandbox
          </Link>
          <Link
            to="/party"
            {...preloadOnIntent(ROUTE_PAGES.Party)}
            className={location.pathname.startsWith('/party') ? 'active' : ''}
          >
            Party
          </Link>
          <Link
            to="/review"
            {...preloadOnIntent(ROUTE_PAGES.Review)}
            className={location.pathname.startsWith('/review') ? 'active' : ''}
          >
            Review
          </Link>
          {import.meta.env.DEV && (
            <Link
              to="/video"
              className={location.pathname.startsWith('/video') ? 'active' : ''}
            >
              Video
            </Link>
          )}
          <Link
            to="/profile"
            {...preloadOnIntent(ROUTE_PAGES.Profile)}
            className={location.pathname.startsWith('/profile') ? 'active' : ''}
          >
            Profile
          </Link>
          <Link
            to="/settings"
            {...preloadOnIntent(ROUTE_PAGES.Settings)}
            className={location.pathname.startsWith('/settings') ? 'active' : ''}
          >
            Settings
          </Link>
        </nav>
        <div className="user-chip">
          {identity ? (
            <>
              {avatar ? (
                <img className="user-chip-avatar" src={avatar} alt="" />
              ) : (
                <span className="user-chip-avatar placeholder" aria-hidden>
                  {identity.handle.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="handle">{identity.handle}</span>
              <span className="rating">{rating}</span>
            </>
          ) : (
            <span className="handle muted">not signed in</span>
          )}
        </div>
      </header>
      <main className="main">
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="footer">
        <span>P2P • signed moves • no central server for play</span>
      </footer>
      <div className="version-tag" aria-hidden>v{APP_VERSION}</div>
    </div>
  );
}
