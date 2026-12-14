import { createElement, lazy, type ComponentType } from 'react';

// Route-level code splitting with an explicit preload.
//
// React.lazy alone always suspends on first render, even when the chunk was
// fetched long ago: it only learns the module resolved via a promise callback.
// That matters for the game pages, which take over a live PeerSession from
// the lobby (store/lobbyHandoff.ts) — messages that land between navigate()
// and the page's setEvents() are dropped, so mounting must stay as prompt as
// it was before the split. Once `preload()` has resolved, the returned
// component renders the real page synchronously and never suspends.
//
// A failed fetch is almost always a stale tab after a deploy (the old chunk
// hashes are gone), so the render path reloads the document once to pick up
// the new build. Background `preload()` calls never reload — they just reset
// so the next attempt (the actual navigation) retries.

// Route pages take no props.
type Page = ComponentType;

export type PreloadablePage = (() => ReturnType<typeof createElement>) & {
  preload: () => Promise<void>;
};

const RELOAD_KEY = 'vcc.chunkReloadAt';

function reloadOnceForStaleChunk(err: unknown): never {
  let last = 0;
  try { last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0); } catch {}
  // At most one automatic reload per 30 s, so a genuinely broken network
  // surfaces as an error instead of a reload loop.
  if (Date.now() - last > 30_000) {
    try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch {}
    window.location.reload();
  }
  throw err;
}

export function lazyPage(load: () => Promise<Page>): PreloadablePage {
  let loaded: Page | null = null;
  let pending: Promise<void> | null = null;

  const preload = (): Promise<void> => {
    pending ??= load().then(
      (c) => { loaded = c; },
      (err) => { pending = null; throw err; },
    );
    return pending;
  };

  const Lazy = lazy(() =>
    preload().then(() => ({ default: loaded! }), reloadOnceForStaleChunk),
  );

  function LazyPage() {
    return loaded ? createElement(loaded) : createElement(Lazy);
  }

  return Object.assign(LazyPage, {
    // Fire-and-forget friendly: callers that don't await it get no
    // unhandled-rejection noise; callers that do still see the outcome.
    preload: () => {
      const p = preload();
      p.catch(() => {});
      return p;
    },
  });
}
