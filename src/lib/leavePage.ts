import { isSilent, playLeave, restoreVolume } from './sfx';

// Links between the site's three documents (landing, app, Party). The browser
// stops a page's audio the moment it is replaced, so a click's sound used to
// be chopped off mid-ring. These links play a short cue written to finish
// inside LEAVE_MS while the page's content fades (.leaving in glass.css; the
// backdrop stays, and is the same on the next page), then navigate.
const LEAVE_MS = 400;

export function startLeavePage(): void {
  let leaving = false;
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.origin !== location.origin || a.pathname === location.pathname || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    if (leaving) { e.preventDefault(); return; }
    if (isSilent()) return;
    e.preventDefault();
    leaving = true;
    playLeave(LEAVE_MS / 1000);
    document.documentElement.classList.add('leaving');
    setTimeout(() => { location.href = a.href; }, LEAVE_MS);
  });
  // Back button: the page can return exactly as it was left.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    leaving = false;
    document.documentElement.classList.remove('leaving');
    restoreVolume();
  });
}
