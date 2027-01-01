// The landing page's only script: the glass (lenses, titles — same module as
// the app, src/lib/glass.ts) and the sounds.
import { startGlass } from '../src/lib/glass';
import { playQueue, playSelect, setMasterVolume, warmUp } from '../src/lib/sfx';

startGlass();

// The volume chosen in the app's settings (store/settingsStore.ts), which this
// page doesn't load.
let volume = 0.8;
try {
  const saved = JSON.parse(localStorage.getItem('vcc.settings.v1') ?? '{}').volume;
  if (typeof saved === 'number') volume = saved;
} catch { /* keep the default */ }
setMasterVolume(volume);
if ('requestIdleCallback' in window) requestIdleCallback(warmUp);
else setTimeout(warmUp, 400);

// Both buttons leave the page, which would cut their sound off. So it starts
// on the press, and the page is held just long enough to hear it.
const HEARD_MS = 220;
let pressedAt = 0;
const press = (a: HTMLAnchorElement) => {
  pressedAt = performance.now();
  if (a.matches('.btn-primary')) playQueue();
  else playSelect();
};
const link = (e: Event) => (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href]') ?? null;
document.addEventListener('pointerdown', (e) => {
  const a = link(e);
  if (a && e.pointerType === 'mouse' && e.button === 0) press(a);
});
document.addEventListener('click', (e) => {
  const a = link(e);
  if (!a) return;
  // Touch and keyboard only count as a go-ahead for sound by now.
  if (performance.now() - pressedAt > 800) press(a);
  const left = HEARD_MS - (performance.now() - pressedAt);
  if (volume === 0 || left <= 0 || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  setTimeout(() => { location.href = a.href; }, left);
});
