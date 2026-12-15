// Procedural watercolor. Every call paints a fresh set of washes and publishes
// them as CSS custom properties (on <html>, except --wash-page, which is
// declared on body::before — see "Scheduling" below); the stylesheets only
// ever reference the variables:
//
//   --wash-page                 the splotches behind the whole page
//   --wash-primary-{1,2,3}      indigo fill swatches for primary buttons
//   --wash-secondary-{1,2,3}    pale fill swatches for other buttons/dropdowns
//   --wash-ring-{1,2,3}         indigo ring swatches — the selected state
//   --wash-panel                tileable pigment mottle for plates
//   --paper                     the static paper texture
//   --blot-{1,2,3}              watercolor blot shapes used as MASKS — any
//                               element masked by one becomes a paint splash
//                               of its own color (hero auras and effects)
//
// Three swatch variants per button kind so neighbouring buttons don't share a
// silhouette (styles.css picks one by :nth-child). The app repaints on every
// route change (Layout.tsx) — only the page splotches are regenerated per
// route; swatches and textures are baked once per document. The landing page
// paints once per load (landing/wash.ts).
//
// PERFORMANCE: the paintings are SVG filter graphs (turbulence, displacement,
// morphology, blurs, lighting) and must never reach CSS as SVG. Chrome
// re-runs an SVG background's filters whenever it rasterizes it — at full
// device resolution, per element size, and again after invalidations — which
// cost ~500ms of main thread per page-wash paint (measured: 10 long tasks of
// 500-750ms across four route changes). Instead each SVG is rasterized ONCE
// into a canvas (`bake`), encoded to a PNG blob, and CSS gets the blob URL —
// a plain bitmap. The page wash bakes at a third of CSS resolution (it's
// soft), the rest at 1x, and bakes are spread over idle callbacks so no single
// task runs long.

type Rng = () => number;

// mulberry32 — tiny seeded PRNG, so one seed reproduces a whole painting.
function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: Rng, lo: number, hi: number) => lo + r() * (hi - lo);
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const seedInt = (r: Rng) => Math.floor(r() * 1000);
const f = (n: number) => n.toFixed(1);

// Pigments, matched to the palette tokens in styles.css.
const PAGE_PIGMENTS = ['#6f98c2', '#cf8a80', '#e0b062', '#8fb57c', '#a99ad0', '#7fb5b0'] as const;
const PALE_PIGMENTS = ['#e0b062', '#cf8a80', '#8fb57c', '#d9b49a', '#c4b3d6'] as const;
const INDIGO = ['#3d6c9a', '#45739f', '#36628f'] as const;

import paperSvg from '../textures/paper.svg?raw';
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval';

// Give an SVG an explicit pixel size so it rasterizes at exactly the size it
// will be drawn (otherwise it rasterizes at its intrinsic size, then scales).
function sized(svg: string, w: number, h: number): string {
  return svg.replace(/<svg\b[^>]*>/, (tag) =>
    tag.replace(/\s(width|height)="[^"]*"/g, '').replace('<svg', `<svg width="${w}" height="${h}"`));
}

// Rasterize an SVG into a PNG blob.
async function bake(svg: string, w: number, h: number): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(sized(svg, w, h))}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res));
  if (!blob) throw new Error('watercolor: bake failed');
  return blob;
}
const cssUrl = (blob: Blob) => `url("${URL.createObjectURL(blob)}")`;

// One bake per idle slot, so the work interleaves with input and rendering.
function idle(): Promise<void> {
  return new Promise((res) => {
    if ('requestIdleCallback' in window) requestIdleCallback(() => res(), { timeout: 400 });
    else setTimeout(res, 16);
  });
}
const frame = () => new Promise<number>((res) => requestAnimationFrame(res));

// The wash filter shared by every swatch: warp the shape's outline with
// low-frequency noise, darken a rim where pigment pools as it dries, mottle
// the body unevenly, then break it up with paper tooth (tooth = alpha slope
// and offset of the grain mask; buttons use a lighter tooth so text stays
// legible on them).
function washFilter(r: Rng, id: string, warpFreq: number, warpScale: number, rim: number, tooth = [1.4, 1.45], octaves = 4): string {
  return `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="${warpFreq}" numOctaves="${octaves}" seed="${seedInt(r)}" result="warp"/>
<feDisplacementMap in="SourceGraphic" in2="warp" scale="${warpScale}" xChannelSelector="R" yChannelSelector="G" result="shape"/>
<feGaussianBlur in="shape" stdDeviation="${f(warpScale * 0.015 + 0.6)}" result="crisp"/>
<feMorphology in="shape" operator="erode" radius="${f(rim)}" result="inner"/>
<feGaussianBlur in="inner" stdDeviation="${f(rim * 1.5)}" result="innerSoft"/>
<feComposite in="crisp" in2="innerSoft" operator="arithmetic" k2="1" k3="-0.5" result="pooled"/>
<feTurbulence type="fractalNoise" baseFrequency="${(warpFreq * 3).toFixed(4)}" numOctaves="${Math.min(octaves, 3)}" seed="${seedInt(r)}" result="bloom"/>
<feColorMatrix in="bloom" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.8 -0.25" result="bloomMask"/>
<feComposite in="crisp" in2="bloomMask" operator="in" result="mottle"/>
<feComposite in="pooled" in2="mottle" operator="arithmetic" k2="1" k3="0.45" result="body"/>
<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seedInt(r)}" result="grain"/>
<feColorMatrix in="grain" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -${tooth[0]} ${tooth[1]}" result="grainMask"/>
<feComposite in="body" in2="grainMask" operator="in"/>
</filter>`;
}

// Page splotches. Big washes are anchored around the edges (the content
// column stays mostly clear), each with a few satellite drops and splatter.
function pageWash(r: Rng): string {
  const W = 1600, H = 1000;
  const anchors: [number, number][] = [
    [0.1, 0.12], [0.5, -0.02], [0.9, 0.12], [1.02, 0.5],
    [0.9, 0.9], [0.5, 1.02], [0.1, 0.9], [-0.02, 0.5],
  ];
  // Shuffle the anchors and keep 4–6 of them.
  for (let i = anchors.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [anchors[i], anchors[j]] = [anchors[j], anchors[i]];
  }
  const count = 4 + Math.floor(r() * 3);
  let shapes = '';
  for (let i = 0; i < count; i++) {
    const [ax, ay] = anchors[i];
    const cx = ax * W + between(r, -90, 90);
    const cy = ay * H + between(r, -70, 70);
    const rx = between(r, 170, 340);
    const ry = rx * between(r, 0.45, 0.8);
    const rot = between(r, -35, 35);
    const fill = pick(r, PAGE_PIGMENTS);
    const op = between(r, 0.32, 0.55);
    shapes += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" transform="rotate(${f(rot)} ${f(cx)} ${f(cy)})" fill="${fill}" opacity="${op.toFixed(2)}"/>`;
    // Satellite drops — smaller blooms bleeding off the main wash.
    const drops = Math.floor(between(r, 1, 4));
    for (let d = 0; d < drops; d++) {
      const ang = r() * Math.PI * 2;
      const dist = rx * between(r, 0.8, 1.25);
      const dr = between(r, 25, 70);
      shapes += `<circle cx="${f(cx + Math.cos(ang) * dist)}" cy="${f(cy + Math.sin(ang) * dist * 0.7)}" r="${f(dr)}" fill="${fill}" opacity="${(op * between(r, 0.6, 1)).toFixed(2)}"/>`;
    }
    // Splatter — flicked specks; too small for the warp to erase.
    const specks = Math.floor(between(r, 0, 7));
    for (let s = 0; s < specks; s++) {
      const ang = r() * Math.PI * 2;
      const dist = rx * between(r, 1.1, 1.7);
      shapes += `<circle cx="${f(cx + Math.cos(ang) * dist)}" cy="${f(cy + Math.sin(ang) * dist * 0.7)}" r="${f(between(r, 6, 16))}" fill="${fill}" opacity="${(op * 0.9).toFixed(2)}"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs>${washFilter(r, 'p', 0.006, 200, 14, [1.4, 1.45], 3)}</defs><g filter="url(#p)">${shapes}</g></svg>`;
}

// Control swatches, stretched over the control with
// preserveAspectRatio="none" (tuned for a ~3:1 box). Two shapes:
//   fill — paint covering the whole face, edges ragged just inside the
//          outline (the normal state);
//   ring — the inverse: paint only in a ragged band around the edge, bare
//          paper in the middle (the selected state).
// The ring is one even-odd path (outer rect minus inner rect), so the warp
// roughens both its edges and the pooled rim darkens both.
function swatch(r: Rng, fill: string, opacity: number, shape: 'fill' | 'ring'): string {
  const W = 240, H = 80;
  const o = 3;
  const outer = `M${o} ${o + 4}Q${o} ${o} ${o + 6} ${o}H${W - o - 6}Q${W - o} ${o} ${W - o} ${o + 6}V${H - o - 6}Q${W - o} ${H - o} ${W - o - 6} ${H - o}H${o + 6}Q${o} ${H - o} ${o} ${H - o - 6}Z`;
  const ix = between(r, 13, 17), iy = between(r, 12, 15);
  const inner = `M${f(ix)} ${f(iy)}H${f(W - ix)}V${f(H - iy)}H${f(ix)}Z`;
  const d = shape === 'ring' ? outer + inner : outer;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs>${washFilter(r, 's', 0.04, 7, shape === 'ring' ? 2.5 : 4, [0.6, 1.2], 3)}</defs><g filter="url(#s)"><path d="${d}" fill-rule="evenodd" fill="${fill}" opacity="${opacity}"/></g></svg>`;
}

// Blot: one dropped splash of paint — ragged lobed edge, darker pooled rim,
// mottled body, paper tooth. Only its alpha matters: it's used as a CSS mask,
// so whatever is masked (a hero's aura color, an explosion's gradient) takes
// on the blot's shape and texture.
function blot(r: Rng): string {
  const cx = 100 + between(r, -4, 4), cy = 100 + between(r, -4, 4);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs>${washFilter(r, 'b', 0.02, 46, 9, [0.8, 1.1], 3)}</defs><g filter="url(#b)"><ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(between(r, 66, 76))}" ry="${f(between(r, 62, 72))}" fill="#000" opacity="0.92"/></g></svg>`;
}


// Panel ground: a seamless tile of faint pigment mottle (no outline), so a
// plate reads as a sheet that was given a light wash.
function panelTile(r: Rng): string {
  const [tr, tg, tb] = pick(r, [[0.25, 0.35, 0.5], [0.55, 0.38, 0.2], [0.35, 0.45, 0.3]]);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 360"><filter id="m" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.009" numOctaves="2" seed="${seedInt(r)}" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 ${tr} 0 0 0 0 ${tg} 0 0 0 0 ${tb} 0 0 0 0.55 -0.2"/></filter><rect width="360" height="360" filter="url(#m)"/></svg>`;
}

// ------------------------------------------------------------------
// Scheduling. Two things kept the paintings off a phone's critical path:
//
// 1. Next-visit cache. Every visit bakes, in idle time well after load, the
//    full set the NEXT visit will wear (the page wash, swatches, panel,
//    blots, paper) and stores the PNGs in IndexedDB. A load takes that set
//    and deletes it, so each load still gets a fresh random painting (never
//    the same one twice) but pays no bakes during start-up. A first visit,
//    or one right after another, bakes as before.
// 2. Narrow publishing. --wash-page is declared on `body::before` (the one
//    place that paints it) by a small style sheet, not on <html>: a custom
//    property set on <html> restyles every element of the page, this
//    restyles one. The once-per-document set does live on <html> (buttons
//    and plates everywhere read it) and is published in a single write.
//    After each route change the next route's wash is pre-baked in idle
//    time, so a navigation publishes at once instead of baking.
// ------------------------------------------------------------------

const CACHE_KEY = 'vcc.washes.v1'; // Record<name, Blob> — names below + 'page'
const PAGE = 'page';

type WashSet = Record<string, Blob>;

function onceSpecs(r: Rng): [string, string, number, number][] {
  const out: [string, string, number, number][] = [];
  for (let i = 1; i <= 3; i++) {
    out.push([`--wash-primary-${i}`, swatch(r, pick(r, INDIGO), 1, 'fill'), 240, 80]);
    out.push([`--wash-secondary-${i}`, swatch(r, pick(r, PALE_PIGMENTS), 0.5, 'fill'), 240, 80]);
    out.push([`--wash-ring-${i}`, swatch(r, pick(r, INDIGO), 0.85, 'ring'), 240, 80]);
  }
  out.push(['--wash-panel', panelTile(r), 360, 360]);
  for (let i = 1; i <= 3; i++) out.push([`--blot-${i}`, blot(r), 160, 160]);
  out.push(['--paper', paperSvg, 480, 480]);
  return out;
}
const ONCE_NAMES = onceSpecs(rng(1)).map(([name]) => name);

// Third resolution: the wash is soft, and filter cost scales with pixels.
const pageWashSize = (): [number, number] => {
  const scale = 0.35;
  return [Math.max(240, Math.round(innerWidth * scale)), Math.max(240, Math.round(innerHeight * scale))];
};
const bakePageWash = () => {
  const [w, h] = pageWashSize();
  return bake(pageWash(rng((Math.random() * 2 ** 32) >>> 0)), w, h);
};

// Idle time with no deadline: only when the page has nothing else to do.
function quietIdle(): Promise<void> {
  return new Promise((res) => {
    if ('requestIdleCallback' in window) requestIdleCallback(() => res());
    else setTimeout(res, 50);
  });
}

// Work for later (the next visit's set, the next route's wash) waits until
// the player has left the page alone for a few seconds, then for an idle
// slot — a bake is one indivisible ~50 ms task on a phone, so it must not
// land while someone is tapping a board.
let lastInputAt = 0;
let inputWatch = false;
async function whenUndisturbed(quietMs = 4000): Promise<void> {
  if (!inputWatch) {
    inputWatch = true;
    lastInputAt = performance.now();
    const mark = () => { lastInputAt = performance.now(); };
    for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      window.addEventListener(t, mark, { capture: true, passive: true });
    }
  }
  for (;;) {
    const wait = lastInputAt + quietMs - performance.now();
    if (wait > 0) await new Promise((res) => setTimeout(res, wait));
    await quietIdle();
    if (performance.now() - lastInputAt >= quietMs) return;
  }
}

// This load's set from the previous visit, taken out of the cache (so it is
// never shown twice). Null when there is none or storage is unavailable.
let cachedSet: Promise<WashSet | null> | null = null;
function takeCachedSet(): Promise<WashSet | null> {
  cachedSet ??= (async () => {
    try {
      const set = await idbGet<WashSet>(CACHE_KEY);
      if (!set) return null;
      await idbDel(CACHE_KEY);
      const complete = set[PAGE] instanceof Blob && ONCE_NAMES.every((n) => set[n] instanceof Blob);
      return complete ? set : null;
    } catch {
      return null;
    }
  })();
  return cachedSet;
}

// Bakes that happen once per document: the static paper/board textures and
// the control/panel swatches — from the cache when there is one, otherwise
// rasterized at 1x (each under ~50ms) in idle slots after the first page
// wash. Published together in one write (see "Scheduling").
let onceBaked: Promise<void> | null = null;
function bakeOnce(root: HTMLElement): Promise<void> {
  onceBaked ??= (async () => {
    const cached = await takeCachedSet();
    const values: [string, string][] = [];
    if (cached) {
      for (const name of ONCE_NAMES) values.push([name, cssUrl(cached[name])]);
    } else {
      for (const [name, svg, w, h] of onceSpecs(rng((Math.random() * 2 ** 32) >>> 0))) {
        await idle();
        values.push([name, cssUrl(await bake(svg, w, h))]);
      }
    }
    for (const [name, value] of values) root.style.setProperty(name, value);
    void bakeNextVisit();
  })();
  return onceBaked;
}

// The next visit's set, baked well after load in quiet idle time.
let nextVisitBaking = false;
async function bakeNextVisit(): Promise<void> {
  if (nextVisitBaking) return;
  nextVisitBaking = true;
  try {
    await new Promise((res) => setTimeout(res, 8000));
    const set: WashSet = {};
    await whenUndisturbed();
    set[PAGE] = await bakePageWash();
    for (const [name, svg, w, h] of onceSpecs(rng((Math.random() * 2 ** 32) >>> 0))) {
      await whenUndisturbed();
      set[name] = await bake(svg, w, h);
    }
    await idbSet(CACHE_KEY, set);
  } catch {
    // No storage: the next visit bakes at load, as it always did.
  }
}

let generation = 0;
let liveWash: string | null = null;
let washSheet: HTMLStyleElement | null = null;
// A page wash baked ahead for the next navigation, and the generation of
// the pre-bake in flight (a navigation cancels one that hasn't started).
let readyWash: Blob | null = null;
let prebakeGen = 0;
let cachedPageUsed = false;

function publishPageWash(url: string): void {
  if (!washSheet) {
    washSheet = document.createElement('style');
    washSheet.dataset.wash = '';
    document.head.appendChild(washSheet);
  }
  washSheet.textContent = `body::before{--wash-page:${url}}`;
}

function prebakeNextWash(): void {
  const mine = ++prebakeGen;
  (async () => {
    await onceBaked;
    await whenUndisturbed(3000);
    if (mine !== prebakeGen || readyWash) return;
    const blob = await bakePageWash();
    if (mine === prebakeGen && !readyWash) readyWash = blob;
  })().catch(() => {});
}

// Paint the page splotches — fresh on every call (every load and route
// change). The first call also kicks off the once-per-document bakes.
export async function paintWashes(root: HTMLElement = document.documentElement): Promise<void> {
  const gen = ++generation;
  prebakeGen++;
  // A wash baked ahead of time — the previous visit's on load, the one
  // pre-baked after the last navigation afterwards — else bake one now.
  let blob: Blob | null = readyWash;
  readyWash = null;
  try {
    if (!blob && !cachedPageUsed) {
      const cached = await takeCachedSet();
      if (cached && !cachedPageUsed) {
        cachedPageUsed = true;
        blob = cached[PAGE];
      }
    }
    if (!blob) {
      await idle();
      if (gen !== generation) return;
      blob = await bakePageWash();
    }
  } catch {
    return;
  }
  if (gen !== generation) {
    // Superseded: keep the bitmap for a later navigation.
    readyWash ??= blob;
    return;
  }
  const wash = cssUrl(blob);
  // Restart the fade on the page layer (.wash-fresh in styles.css): drop the
  // class, then re-add it a frame later alongside the new image — no forced
  // reflow.
  root.classList.remove('wash-fresh');
  await frame();
  publishPageWash(wash);
  root.classList.add('wash-fresh');
  const old = liveWash;
  liveWash = wash.slice(5, -2);
  // The old bitmap is only safe to drop once nothing references it.
  if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
  void bakeOnce(root);
  prebakeNextWash();
}
