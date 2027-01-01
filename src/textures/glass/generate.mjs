// Renders every "Liquid glass" bitmap beside this file. Run from the repo root:
//   node src/textures/glass/generate.mjs [only,names]
// (Playwright isn't in package.json — see CLAUDE.md. Set CHROMIUM=<path> if its
// own browser isn't installed.) Deterministic; output WebP:
//   pieces     the 13 chess pieces, side by side (cell order = SPRITE_KEYS in
//              src/lib/pieceSvgs.tsx, 50 units apart, 45 drawn)
//   board      one 2x2 block of glass tiles, repeated 4x4 over the board
//   lens       displacement maps: how each piece bends the board behind it
//   backdrop   the page background: sheets of white glass in slow waves
//              (backdrop-dark: the same, for dark mode)
//   fx/*       effect sprites (ice, shards, bomb, flag, star, ...)
//
// How a silhouette becomes glass (`shade`): distance-to-edge gives a domed
// height field, its slope gives a normal per pixel, and the normal drives a
// small lighting model — a softbox and a strip light reflected in the surface,
// Fresnel at the rim, light focused on the side away from the lamp (what
// makes it read as transparent rather than as plastic), and absorption where
// the glass is seen edge-on. All baked here, so the board pays for plain
// images only: no filters, no blend modes at runtime.
//
// Piece geometry is Cburnett (CC BY-SA 3.0, via Wikimedia).
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const only = process.argv[2]?.split(',');
const here = new URL('.', import.meta.url).pathname;

const C = (cx, cy, r) => `M${cx - r},${cy} a${r},${r} 0 1 0 ${2 * r},0 a${r},${r} 0 1 0 ${-2 * r},0 z`;
const GLYPHS = {
  P: { bodies: ['m 22.5,9 c -2.21,0 -4,1.79 -4,4 0,0.89 0.29,1.71 0.78,2.38 C 17.33,16.5 16,18.59 16,21 c 0,2.03 0.94,3.84 2.41,5.03 C 15.41,27.09 11,31.58 11,39.5 H 34 C 34,31.58 29.59,27.09 26.59,26.03 28.06,24.84 29,23.03 29,21 29,18.59 27.67,16.5 25.72,15.38 26.21,14.71 26.5,13.89 26.5,13 c 0,-2.21 -1.79,-4 -4,-4 z'] },
  R: { bodies: [
    'M 9,39 L 36,39 L 36,36 L 9,36 L 9,39 z',
    'M 12,36 L 12,32 L 33,32 L 33,36 L 12,36 z',
    'M 12.5,32 L 14,29.5 L 31,29.5 L 32.5,32 L 12.5,32 z',
    'M 14,29.5 L 14,16.5 L 31,16.5 L 31,29.5 L 14,29.5 z',
    'M 14,16.5 L 11,14 L 34,14 L 31,16.5 L 14,16.5 z',
    'M 11,14 L 11,9 L 15,9 L 15,11 L 20,11 L 20,9 L 25,9 L 25,11 L 30,11 L 30,9 L 34,9 L 34,14 L 11,14 z',
  ] },
  N: { bodies: ['M 22,10 C 32.5,11 38.5,18 38,39 L 15,39 C 15,30 25,32.5 23,18 L 24,18 C 24.38,20.91 18.45,25.37 16,27 C 13,29 13.18,31.34 11,31 C 9.958,30.06 12.41,27.96 11,28 C 10,28 11.19,29.23 10,30 C 9,30 5.997,31 6,26 C 6,24 12,14 12,14 C 12,14 13.89,12.1 14,10.5 C 13.27,9.506 13.5,8.5 13.5,7.5 C 14.5,6.5 16.5,10 16.5,10 L 18.5,10 C 18.5,10 19.28,8.008 21,7 C 22,7 22,10 22,10 z'],
    lines: ['M 24,18 C 24.38,20.91 18.45,25.37 16,27'], dots: [C(9, 25.5, 0.7), C(14.5, 15.5, 1.15)] },
  B: { bodies: [
    'M 9,36 C 12.39,35.03 19.11,36.43 22.5,34 C 25.89,36.43 32.61,35.03 36,36 C 36,36 37.65,36.54 39,38 C 38.32,38.97 37.35,38.99 36,38.5 C 32.61,37.53 25.89,38.96 22.5,37.5 C 19.11,38.96 12.39,37.53 9,38.5 C 7.65,38.99 6.68,38.97 6,38 C 7.35,36.54 9,36 9,36 z',
    'M 15,32 C 17.5,34.5 27.5,34.5 30,32 C 30.5,30.5 30,30 30,30 C 30,27.5 27.5,26 27.5,26 C 33,24.5 33.5,14.5 22.5,10.5 C 11.5,14.5 12,24.5 17.5,26 C 17.5,26 15,27.5 15,30 C 15,30 14.5,30.5 15,32 z',
    C(22.5, 8, 2.5),
  ], lines: ['M 17.5,26 L 27.5,26', 'M 15,30 L 30,30', 'M 22.5,15.5 L 22.5,20.5', 'M 20,18 L 25,18'] },
  Q: { bodies: [
    'M 9,26 C 17.5,24.5 30,24.5 36,26 L 38.5,13.5 L 31,25 L 30.7,10.9 L 25.5,24.5 L 22.5,10 L 19.5,24.5 L 14.3,10.9 L 14,25 L 6.5,13.5 L 9,26 z',
    'M 9,26 C 9,28 10.5,28 11.5,30 C 12.5,31.5 12.5,31 12,33.5 C 10.5,34.5 11,36 11,36 C 9.5,37.5 11,38.5 11,38.5 C 17.5,39.5 27.5,39.5 34,38.5 C 34,38.5 35.5,37.5 34,36 C 34,36 34.5,34.5 33,33.5 C 32.5,31 32.5,31.5 33.5,30 C 34.5,28 36,28 36,26 C 27.5,24.5 17.5,24.5 9,26 z',
    C(6, 12, 2.1), C(14, 9, 2.1), C(22.5, 8, 2.1), C(31, 9, 2.1), C(39, 12, 2.1),
  ], lines: ['M 11.5,30 C 15,29 30,29 33.5,30', 'M 12,33.5 C 18,32.5 27,32.5 33,33.5'] },
  K: { bodies: [
    'M 21.4,5 h 2.2 v 2 h 2.3 v 2.1 h -2.3 v 3.4 h -2.2 v -3.4 h -2.3 v -2.1 h 2.3 z',
    'M 22.5,25 C 22.5,25 27,17.5 25.5,14.5 C 25.5,14.5 24.5,12 22.5,12 C 20.5,12 19.5,14.5 19.5,14.5 C 18,17.5 22.5,25 22.5,25 z',
    'M 12.5,37 C 18,40.5 27,40.5 32.5,37 L 32.5,30 C 32.5,30 41.5,25.5 38.5,19.5 C 34.5,13 25,16 22.5,23.5 L 22.5,27 L 22.5,23.5 C 20,16 10.5,13 6.5,19.5 C 3.5,25.5 12.5,30 12.5,30 L 12.5,37 z',
  ], lines: ['M 12.5,30 C 18,27 27,27 32.5,30', 'M 12.5,33.5 C 18,30.5 27,30.5 32.5,33.5'] },
};

// A material: `deep` is the glass in its own shade, `lit` the same glass where
// the light comes through, `rim` its edge-on absorption. `a` is opacity at the
// centre (the rim is always denser), `line` the hard outline.
const PEARL = { deep: '#c9d6db', lit: '#ffffff', rim: '#35505d', rimK: 0.5, a: 0.5, line: '#10262f', lineA: 1, spec: 1, sky: 0.25, mark: '#1f3a47' };
const ONYX = { deep: '#060c11', lit: '#1d5468', rim: '#04090d', rimK: 0.5, a: 0.7, line: '#050b10', lineA: 0.9, spec: 0.85, sky: 0.75, mark: '#cfeaf2' };
const SMOKE = { deep: '#7f8b92', lit: '#e2e7e9', rim: '#39444b', rimK: 0.5, a: 0.6, line: '#2a343a', lineA: 0.85, spec: 0.9, sky: 0.35, mark: '#2a343a' };
const tint = (deep, lit, rim, a = 0.9) => ({ deep, lit, rim, rimK: 0.7, a, line: rim, lineA: 0.55, spec: 1, sky: 0.35, mark: rim });

const FLAG = 'M12 6 C20 3 26 10 35 7 L33 15 L35 24 C26 27 20 20 12 23 Z';
const STAR = 'M20 3 L24.5 14.5 L37 15 L27 23 L31 36 L20 28.5 L9 36 L13 23 L3 15 L15.5 14.5 Z';
const WING = 'M58 10 C40 6 18 12 4 34 C10 36 12 38 8 46 C16 46 18 50 14 58 C24 56 28 62 26 72 C40 64 52 52 58 40 Z';
const ICE = 'M14 22 L30 9 L66 7 L88 19 L92 58 L84 88 L46 94 L13 86 L7 50 Z';
const ROCK = 'M6 12 L18 3 L33 7 L38 22 L28 33 L9 31 L2 21 Z';
// Bubbles, rings and splashes: what every burst, puff, orb and shockwave is
// made of. Each comes in the tints below; centres stay clear so the piece
// underneath shows through.
const BLOB = (() => { // a splash: uneven round lobes, drops thrown clear
  const n = 9, out = [], lobes = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + 0.3, r = [34, 26, 38, 28, 33, 25, 37, 29, 31][i]; lobes.push([50 + Math.cos(a) * r, 50 + Math.sin(a) * r, [8, 7, 9, 7, 8, 7, 8.5, 7, 7.5][i]]); }
  const body = C(50, 50, 24), arms = lobes.map(([x, y]) => `M50 50 L${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  for (const [a, r, s] of [[0.65, 44, 2.8], [2.1, 45, 3.2], [3.5, 44, 2.6], [4.75, 45, 3]]) out.push(C(50 + Math.cos(a) * r, 50 + Math.sin(a) * r, s));
  return { body, lobes: lobes.map(([x, y, r]) => C(+x.toFixed(1), +y.toFixed(1), r)), arms, drops: out };
})();
const HUES = {
  purple: ['#6a35d6', '#ecd6ff', '#3a1290', 0.42], blue: ['#2a7ee0', '#d2f0ff', '#0d3f92', 0.5], red: ['#dc3434', '#ffd6c6', '#8a0f14', 0.5],
  fire: ['#f25a10', '#ffdf7a', '#a92a08', 0.78], green: ['#22ad66', '#dbffe2', '#0c6139', 0.36], ice: ['#6cc4e6', '#f7feff', '#22779d', 0.34],
  sand: ['#c9ad84', '#fffaf0', '#8a6a42', 0.3], smoke: ['#6c808b', '#f4fafc', '#2c3f4a', 0.3],
};
const hue = (k) => { const [d, l, r, a] = HUES[k]; return { ...tint(d, l, r, a), sky: 0.55, rimK: 0.85 }; };
const ROUND = {};
for (const k of Object.keys(HUES)) {
  ROUND[`orb-${k}`] = { w: 100, h: 100, px: 1.8, R: 42, parts: [{ bodies: [C(50, 50, 46)], mat: hue(k) }] };
  if (k !== 'blue') ROUND[`ring-${k}`] = { w: 100, h: 100, px: 2, R: 5, parts: [{ strokes: [[C(50, 50, 43), 9]], mat: { ...hue(k), a: 0.5 } }] };
  if (!['blue', 'smoke', 'sand'].includes(k)) ROUND[`splash-${k}`] = { w: 100, h: 100, px: 2, R: 15, parts: [{ bodies: BLOB.drops, mat: hue(k) }, { shape: BLOB, round: 9, mat: hue(k) }] };
}
// name: { w, h (viewBox), px (output px per unit), R (bevel radius), parts }
const FX = {
  ...ROUND,
  ice: { w: 100, h: 100, px: 2.4, R: 15, parts: [{ bodies: [ICE], round: 7, mat: { ...tint('#8fc4dc', '#f2fcff', '#3f86a6', 0.34), sky: 0.5 } }] },
  snowflake: { w: 100, h: 100, px: 1.2, R: 7, parts: [{ strokes: [['M50 10 L50 90 M15.4 30 L84.6 70 M15.4 70 L84.6 30', 9], ['M39 17 L50 28 L61 17 M39 83 L50 72 L61 83 M17 44 L28 44 L24 32 M83 56 L72 56 L76 68 M17 56 L28 56 L24 68 M83 44 L72 44 L76 32', 7]], mat: tint('#8fd0ea', '#ffffff', '#1f6f92', 0.95) }] },
  shard: { w: 40, h: 60, px: 3, R: 10, parts: [{ bodies: ['M20 3 L37 18 L32 56 L9 53 L3 26 Z'], lines: ['M20 3 L22 30 L32 56 M22 30 L3 26'], mat: tint('#86bfd8', '#f4fdff', '#3b83a3', 0.72) }] },
  blade: { w: 20, h: 100, px: 3, R: 7, parts: [{ bodies: ['M10 1.5 L18.5 10 L18.5 99 L1.5 99 L1.5 10 Z'], lines: ['M10 14 L10 92'], mat: tint('#8da3ae', '#ffffff', '#3c5563', 0.95) }] },
  rock: { w: 40, h: 36, px: 3, R: 9, parts: [{ bodies: [ROCK], lines: ['M16 20 L33 7 M16 20 L9 31 M16 20 L6 12'], mat: tint('#7f9aa6', '#f2fafc', '#2f4d5b', 0.82) }] },
  speck: { w: 40, h: 40, px: 2.4, R: 6, parts: [{ bodies: ['M14 15 C18 9 27 11 27 18 C28 25 20 29 15 25 C11 23 11 18 14 15 Z', C(32, 9, 3.4), C(7, 31, 2.8), C(31, 31, 2.2)], mat: tint('#a9b9c0', '#ffffff', '#4a6470', 0.8) }] },
  drop: { w: 40, h: 40, px: 3, R: 10, parts: [{ bodies: ['M20 4 C25 14 33 20 32 28 C31 35 25 37 20 37 C14 37 8 34 8 27 C8 20 15 14 20 4 Z'], mat: tint('#3ea45f', '#d8ffd2', '#14613a', 0.86) }] },
  'slime-ball': { w: 100, h: 100, px: 3, R: 34, parts: [{ bodies: ['M50 6 C76 6 95 26 95 54 C95 80 78 95 50 95 C22 95 5 80 5 54 C5 26 24 6 50 6 Z'], mat: { ...tint('#55b873', '#dcffdb', '#1b7a48', 0.3), sky: 0.55 } }] },
  star: { w: 40, h: 40, px: 3, R: 6, parts: [{ bodies: [STAR], round: 2.4, mat: tint('#e29a1c', '#fff6c8', '#925a06', 0.96) }] },
  shred: { w: 40, h: 30, px: 3, R: 7, parts: [{ bodies: ['M3 8 L12 3 L18 7 L27 2 L37 9 L33 16 L38 24 L24 28 L15 25 L6 27 L8 17 Z'], round: 1.5, mat: tint('#7a4fd0', '#eadcff', '#3d1f86', 0.85) }] },
  'wing-l': { w: 60, h: 80, px: 3, R: 9, parts: [{ bodies: [WING], lines: ['M56 22 C42 22 26 28 10 40 M56 32 C44 34 30 42 18 54 M56 42 C48 46 40 54 30 64'], mat: tint('#a3cfe0', '#ffffff', '#3f7f9a', 0.86) }] },
  'wing-r': { w: 60, h: 80, px: 3, R: 9, flip: true, parts: [{ bodies: [WING], lines: ['M56 22 C42 22 26 28 10 40 M56 32 C44 34 30 42 18 54 M56 42 C48 46 40 54 30 64'], mat: tint('#a3cfe0', '#ffffff', '#3f7f9a', 0.86) }] },
  flag: { w: 40, h: 48, px: 3, R: 7, parts: [
    { strokes: [['M11.5 4 L12 44 M5 44.5 C10 42.5 16 42.5 21 44.5', 3.6]], mat: PEARL },
    { bodies: [FLAG], round: 1.5, mat: tint('#d1322c', '#ffc4ae', '#7e1211', 0.95) },
  ] },
  bomb: { w: 48, h: 48, px: 3, R: 15, parts: [
    { strokes: [['M33 14 C35 9 39 8 41 6', 2.6]], mat: SMOKE },
    { bodies: ['M29 11 L36 18 L31 23 L24 16 Z'], round: 1.5, mat: SMOKE },
    { bodies: [C(21, 28, 16)], mat: ONYX },
    { bodies: [C(41.5, 5.5, 3.6)], mat: tint('#f08a1d', '#fff3bd', '#a84c05', 0.98) },
  ] },
};

const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const p = await b.newPage();
p.on('console', (m) => console.log('  ', m.text()));
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.evaluate(() => {
  const SS = 3; // supersampling
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mix = (a, b, t) => a + (b - a) * t;
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // Coverage (0..1) of whatever `draw` paints, in a W x H grid.
  function raster(W, H, k, draw) {
    const c = new OffscreenCanvas(W, H), x = c.getContext('2d', { willReadFrequently: true });
    x.scale(k, k); x.lineCap = x.lineJoin = 'round'; draw(x);
    const d = x.getImageData(0, 0, W, H).data, out = new Float32Array(W * H);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] / 255;
    return out;
  }
  // Exact Euclidean distance to the nearest empty pixel (Felzenszwalb).
  function edt(m, W, H) {
    const INF = 1e12, f = new Float64Array(W * H), n = Math.max(W, H);
    for (let i = 0; i < f.length; i++) f[i] = m[i] > 0.5 ? INF : 0;
    const g = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    const pass = (off, step, len) => {
      for (let i = 0; i < len; i++) g[i] = f[off + i * step];
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s;
        do { const r = v[k]; s = (g[q] + q * q - g[r] - r * r) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1);
        k++; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; f[off + q * step] = (q - v[k]) ** 2 + g[v[k]]; }
    };
    for (let x = 0; x < W; x++) pass(x, W, H);
    for (let y = 0; y < H; y++) pass(y * W, 1, W);
    return Float32Array.from(f, Math.sqrt);
  }
  // Three box blurs ~ a Gaussian of radius r.
  function blur(a, W, H, r) {
    r = Math.round(r); if (r < 1) return a;
    let s = a, t = new Float32Array(a.length);
    const run = (step, line, n, lines) => {
      for (let l = 0; l < lines; l++) {
        let sum = 0; const o = l * line, at = (i) => s[o + Math.min(n - 1, Math.max(0, i)) * step];
        for (let i = -r; i <= r; i++) sum += at(i);
        for (let i = 0; i < n; i++) { t[o + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
      }
      s = t; t = new Float32Array(a.length);
    };
    for (let i = 0; i < 3; i++) { run(1, W, W, H); run(W, 1, H, W); }
    return s;
  }
  // The studio, as seen by a reflected ray: a tall softbox up-left, a thin
  // strip light on the right, and a faint sky.
  const studio = (x, y) => {
    const u = x * 0.8 + y * 0.6, w = -x * 0.6 + y * 0.8;
    const box = sm(-0.98, -0.86, u) * (1 - sm(-0.5, -0.4, u)) * sm(-0.62, -0.5, w) * (1 - sm(0.34, 0.46, w));
    const strip = sm(0.62, 0.72, u) * (1 - sm(0.84, 0.92, u)) * sm(-0.5, -0.3, w) * (1 - sm(0.3, 0.5, w));
    return [box, strip * 0.45, sm(0.9, -0.9, y)];
  };

  // The same surface as a displacement map: red/green = how far to look
  // right/down, 0.5 = straight through; blue = the silhouette. A thick convex lens, so an edge shows
  // what lies past the opposite side.
  // With `zoom`, a magnifying glass instead: the body enlarges what is behind it
  // about its own centre, easing into the curved rim.
  window.lens = (w, h, px, R0, part, zoom) => {
    const k = px * 2, W = Math.round(w * k), H = Math.round(h * k), R = R0 * k;
    const hgt = new Float32Array(W * H), cov = new Float32Array(W * H);
    for (const d of part.bodies) {
      const c = raster(W, H, k, (x) => x.fill(new Path2D(d))), e = edt(c, W, H);
      for (let i = 0; i < c.length; i++) if (c[i] > 0.02) { const t = Math.min(1, e[i] / R); hgt[i] = mix(hgt[i], R * Math.sqrt(1 - (1 - t) ** 2), c[i]); cov[i] = Math.max(cov[i], c[i]); }
    }
    let mx = 0, my = 0, mn = 0;
    for (let i = 0; i < cov.length; i++) { mx += (i % W) * cov[i]; my += Math.floor(i / W) * cov[i]; mn += cov[i]; }
    mx /= mn; my /= mn;
    const s = blur(hgt, W, H, 0.5 * k), o = new OffscreenCanvas(W, H), x = o.getContext('2d'), im = x.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let X = 0; X < W; X++) {
      const i = y * W + X, at = (a, b) => s[Math.min(H - 1, Math.max(0, b)) * W + Math.min(W - 1, Math.max(0, a))];
      let nx = (at(X - 1, y) - at(X + 1, y)) / 2, ny = (at(X, y - 1) - at(X, y + 1)) / 2;
      const q = cov[i] / Math.sqrt(nx * nx + ny * ny + 1);
      let vx = nx * q, vy = ny * q;
      // 22 units = full scale: the farthest any silhouette reaches from its centre.
      if (zoom) { const z = 0.82, r = 0.18; vx = (cov[i] * z * (X - mx)) / (22 * k) + vx * r; vy = (cov[i] * z * (y - my)) / (22 * k) + vy * r; }
      im.data[i * 4] = 128 - vx * 127; im.data[i * 4 + 1] = 128 - vy * 127; im.data[i * 4 + 2] = cov[i] * 255; im.data[i * 4 + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    const out = new OffscreenCanvas(W / 2, H / 2), ox = out.getContext('2d'); ox.imageSmoothingQuality = 'high'; ox.drawImage(o, 0, 0, W / 2, H / 2);
    return out;
  };

  // Paints `parts` as glass over a transparent W x H (units) canvas.
  window.glass = (w, h, px, R0, parts, opt = {}) => {
    const k = px * SS, W = Math.round(w * k), H = Math.round(h * k), N = W * H;
    const rgb = new Float32Array(N * 3), A = new Float32Array(N);
    for (const part of parts) {
      const m = part.mat, R = R0 * k;
      const cov = new Float32Array(N), hgt = new Float32Array(N);
      const layers = [
        ...(part.bodies ?? []).map((d) => (x) => { x.fill(new Path2D(d)); if (part.round) { x.lineWidth = 0.1; } }),
        ...(part.shape ? [(x) => { x.fill(new Path2D(part.shape.body)); part.shape.lobes.forEach((d) => x.fill(new Path2D(d))); x.lineWidth = 11; x.stroke(new Path2D(part.shape.arms)); }] : []),
        ...(part.strokes ? [(x) => part.strokes.forEach(([d, lw]) => { x.lineWidth = lw; x.stroke(new Path2D(d)); })] : []),
      ];
      for (const draw of layers) {
        let c = raster(W, H, k, draw);
        if (part.round) { // round the corners: blur, then re-threshold
          const q = blur(c, W, H, (part.round * k) / 3);
          c = q.map((v) => sm(0.5 - 0.06, 0.5 + 0.06, v));
        }
        const d = edt(c, W, H);
        for (let i = 0; i < N; i++) if (c[i] > 0.02) {
          const t = Math.min(1, d[i] / R), dome = R * Math.sqrt(1 - (1 - t) ** 2);
          // A later body sits in front of an earlier one.
          hgt[i] = mix(hgt[i], dome, c[i]);
          cov[i] = Math.max(cov[i], c[i]);
        }
      }
      let s = blur(hgt, W, H, 0.32 * k * (R0 / 6));
      // Engraved lines: a groove that catches light on its far lip.
      const lines = part.lines ? blur(raster(W, H, k, (x) => part.lines.forEach((d) => { x.lineWidth = opt.groove ?? 1.1; x.stroke(new Path2D(d)); })), W, H, 0.16 * k) : null;
      if (lines) s = s.map((v, i) => v - lines[i] * k * 0.75);
      const marks = part.dots ? raster(W, H, k, (x) => part.dots.forEach((d) => x.fill(new Path2D(d)))) : null;
      const edge = edt(cov, W, H);
      const deep = hex(m.deep), lit = hex(m.lit), rim = hex(m.rim), line = hex(m.line), mark = hex(m.mark);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x, a = cov[i];
        if (a < 0.004) continue;
        let nx = (s[i - 1] - s[i + 1]) / 2, ny = (s[i - W] - s[i + W]) / 2;
        // A slow overall curve, so wide flat areas still turn in the light.
        nx += (x / W - 0.5) * 0.34; ny += (y / H - 0.5) * 0.34;
        const q = 1 / Math.sqrt(nx * nx + ny * ny + 1); nx *= q; ny *= q; const nz = q;
        const fres = Math.pow(1 - nz, 2.2);
        const [box, strip, sky] = studio(2 * nz * nx, 2 * nz * ny);
        // Light enters up-left and gathers down-right.
        const through = sm(-0.75, 0.85, nx * 0.62 + ny * 0.72 + 0.12) ;
        const absorb = sm(0.15, 1, 1 - nz) * m.rimK;
        const ring = (1 - sm(0.3 * k, 1.15 * k, edge[i])) * m.lineA;
        const sp = box * m.spec;
        for (let c = 0; c < 3; c++) {
          let v = mix(deep[c], lit[c], through);
          v = mix(v, rim[c], absorb * (1 - through * 0.55));
          v = mix(v, [0.86, 0.96, 1][c], Math.min(1, fres * m.sky * sky * 1.5 + strip * 0.8));
          v = mix(v, line[c], ring);
          if (lines) v = mix(v, mark[c], Math.min(1, lines[i]) * 0.62);
          if (marks) v = mix(v, mark[c], marks[i]);
          v = mix(v, 1, sp * 0.94 * (1 - ring * 0.7));
          const ba = A[i]; // over what earlier parts left
          const al = a * Math.min(1, m.a + (1 - m.a) * Math.max(absorb * (opt.clear ? 0.35 : 1.1), sp, ring, lines ? lines[i] : 0, opt.clear ? through * 0.5 : fres));
          const oa = al + ba * (1 - al);
          rgb[i * 3 + c] = oa ? (v * al + rgb[i * 3 + c] * ba * (1 - al)) / oa : 0;
          if (c === 2) A[i] = oa;
        }
      }
    }
    const big = new OffscreenCanvas(W, H), bx = big.getContext('2d'), im = bx.createImageData(W, H);
    for (let i = 0; i < N; i++) { for (let c = 0; c < 3; c++) im.data[i * 4 + c] = rgb[i * 3 + c] * 255; im.data[i * 4 + 3] = A[i] * 255; }
    bx.putImageData(im, 0, 0);
    const o = new OffscreenCanvas(Math.round(w * px), Math.round(h * px)), ox = o.getContext('2d');
    ox.imageSmoothingQuality = 'high';
    if (opt.flip) { ox.translate(o.width, 0); ox.scale(-1, 1); }
    ox.drawImage(big, 0, 0, o.width, o.height);
    return o;
  };
  window.encode = async (c, q) => {
    const buf = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: q })).arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192));
    return btoa(s);
  };
  window.hex = hex; window.mix = mix; window.sm = sm;
});
const save = (name, b64) => { const d = Buffer.from(b64, 'base64'); writeFileSync(`${here}${name}.webp`, d); console.log(name, (d.length / 1024).toFixed(1) + ' KB'); };
const want = (n) => !only || only.includes(n);

if (want('pieces')) save('pieces', await p.evaluate(async ({ GLYPHS, mats }) => {
  const PX = 6, STEP = 50, keys = ['wP', 'wR', 'wN', 'wB', 'wQ', 'wK', 'bP', 'bR', 'bN', 'bB', 'bQ', 'bK', 'nK'];
  const o = new OffscreenCanvas(keys.length * STEP * PX, 45 * PX), x = o.getContext('2d');
  keys.forEach((key, i) => {
    const g = GLYPHS[key[1]], ox = i * STEP * PX;
    x.save(); x.beginPath(); x.rect(ox, 0, 45 * PX, 45 * PX); x.clip();
    // Contact shadow, and the spot of light the glass throws past it.
    const pool = (cx, cy, rx, ry, col) => {
      x.save(); x.translate(ox + cx * PX, cy * PX); x.scale(rx * PX, ry * PX);
      const gr = x.createRadialGradient(0, 0, 0, 0, 0, 1);
      gr.addColorStop(0, `rgba(${col},0.42)`); gr.addColorStop(0.55, `rgba(${col},0.2)`); gr.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = gr; x.fillRect(-1, -1, 2, 2); x.restore();
    };
    pool(25, 39.8, 19, 4.6, '6,30,42');
    // ...light gathered through the glass, thrown down-right.
    pool(29, 40.2, 9, 1.9, key[0] === 'b' ? '92,206,232' : '255,255,255');
    x.drawImage(glass(45, 45, PX, 5.6, [{ ...g, mat: mats[key[0]] }], { clear: true }), ox, 0);
    x.restore();
  });
  return encode(o, 0.9);
}, { GLYPHS, mats: { w: PEARL, b: ONYX, n: SMOKE } }));

// Displacement maps for the live piece lenses (src/lib/glass.ts), one cell per
// kind in the order P R N B Q K, then a plain sphere; top row on the board, bottom row (a
// magnifying glass) for a piece in hand. Lossless: compression noise would shimmer.
if (want('lens')) save('lens', await p.evaluate(async (G) => {
  const o = new OffscreenCanvas(7 * 135, 270), x = o.getContext('2d');
  [...Object.values(G), { bodies: ['M0.5,22.5 a22,22 0 1 0 44,0 a22,22 0 1 0 -44,0 z'] }].forEach((g, i) => { x.drawImage(lens(45, 45, 3, 6.5, g), i * 135, 0); x.drawImage(lens(45, 45, 3, 6.5, g, true), i * 135, 135); });
  return encode(o, 1);
}, GLYPHS));

for (const [name, s] of Object.entries(FX)) if (want('fx') || want(name) || (want('round') && name in ROUND)) {
  save(`fx/${name}`, await p.evaluate((s) => encode(glass(s.w, s.h, s.px, s.R, s.parts, { flip: s.flip, groove: s.w / 30 }), 0.88), s));
}

// The board: frosted-pearl and deep-water tiles, each with a fine bevel (lit
// top-left, light gathering bottom-right) and a hairline seam between them.
if (want('board')) save('board', await p.evaluate(async () => {
  const S = 176, o = new OffscreenCanvas(S * 2, S * 2), x = o.getContext('2d'), im = x.createImageData(S * 2, S * 2);
  const kinds = [{ hi: hex('#e6eff3'), lo: hex('#cfdfe6'), edge: hex('#9fbac5') }, { hi: hex('#4f8ba1'), lo: hex('#6fabbe'), edge: hex('#235568') }];
  for (let y = 0; y < S * 2; y++) for (let X = 0; X < S * 2; X++) {
    const q = kinds[(Math.floor(X / S) + Math.floor(y / S)) % 2], u = ((X % S) + 0.5) / S, v = ((y % S) + 0.5) / S;
    const r = 0.07, dx = Math.abs(u - 0.5) - (0.5 - 0.006 - r), dy = Math.abs(v - 0.5) - (0.5 - 0.006 - r);
    const d = -(Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r); // distance inside the tile
    const t = sm(0, 2, u + v), bev = 1 - sm(0, 0.055, d);
    // Which way the bevel faces: +1 down-right, -1 up-left.
    const fx = Math.max(dx, 0) * Math.sign(u - 0.5) + (dx > dy ? Math.sign(u - 0.5) * 0.001 : 0);
    const fy = Math.max(dy, 0) * Math.sign(v - 0.5) + (dy >= dx ? Math.sign(v - 0.5) * 0.001 : 0);
    const f = (fx + fy) / (Math.hypot(fx, fy) || 1);
    const i = (y * S * 2 + X) * 4;
    for (let c = 0; c < 3; c++) {
      let w = mix(q.hi[c], q.lo[c], t);
      w = mix(w, f < 0 ? 1 : q.edge[c], bev * Math.min(1, Math.abs(f)) * (f < 0 ? 0.42 : 0.34));
      w = mix(w, q.edge[c], 1 - sm(-0.002, 0.008, d));
      im.data[i + c] = w * 255;
    }
    im.data[i + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return encode(o, 0.92);
}));

// The page: sheets of white glass lying over one another in long, slow waves.
// Plain white and faint on purpose (nothing darker than ~#e6ebed): each sheet
// is only its lit rim, the soft bend behind it and the shadow it drops on the
// sheet below.
for (const name of ['backdrop', 'backdrop-dark']) if (want(name)) save(name, await p.evaluate(async (dark) => {
  const W = 1920, H = 1200, o = new OffscreenCanvas(W, H), x = o.getContext('2d'), im = x.createImageData(W, H);
  // Crest height (0 top .. 1 bottom) along x, back sheet to front.
  const waves = [
    (u) => 0.16 + 0.15 * Math.sin(u * 3.1 + 0.5) - 0.17 * u,
    (u) => 0.44 - 0.15 * Math.sin(u * 2.7 + 0.2) - 0.2 * (u - 0.5),
    (u) => 0.6 + 0.17 * Math.sin(u * 3.4 - 0.9) + 0.1 * (u - 0.5),
    (u) => 0.93 - 0.17 * Math.sin(u * 2.9 + 0.35) - 0.24 * (u - 0.5),
  ];
  const ink = [0.36, 0.30, 0.27]; // what shade removes from r, g, b: a hint of cool
  const col = new Float32Array(3), night = [0.046, 0.094, 0.122], glimmer = [0.05, 0.105, 0.13];
  for (let X = 0; X < W; X++) {
    const u = X / W;
    const sheets = waves.map((f) => { const e = 0.002, sl = ((f(u + e) - f(u - e)) / (2 * e)) * (H / W); return [f(u), 1 / Math.sqrt(1 + sl * sl), sl]; });
    for (let y = 0; y < H; y++) {
      let shade = 0, light = 0;
      for (const [cy, n, sl] of sheets) {
        const d = (y / H - cy) * n * 1000; // distance past the crest, in 1/1000 of the height
        if (d < 0) { shade += 0.17 * Math.exp(d / 34) + 0.07 * Math.exp(d / 130); continue; } // its shadow, on the sheet behind
        const face = 1 + 0.5 * sl; // turned to or from the light
        // Over the crest: what was behind shows through, paler; then the rim, and
        // the sheet rolling away.
        shade = shade * 0.25 + 0.15 * face * (Math.exp(-(((d - 30) / 24) ** 2)) * 0.5 + Math.exp(-(((d - 120) / 95) ** 2)));
        light = light * 0.2 + Math.exp(-(((d - 2.2) / 1.9) ** 2)) + 0.5 * Math.exp(-(((d - 12) / 9) ** 2));
      }
      const i = (y * W + X) * 4;
      for (let c = 0; c < 3; c++) {
        col[c] = 0.995 - shade * ink[c];
        // Dark mode: the same sheets at night. Shadows sink, rims only glimmer.
        im.data[i + c] = dark
          ? (night[c] * (1.25 - shade * 2) + glimmer[c] * Math.min(1, light)) * 255 + Math.random() - 0.5
          : Math.min(255, (col[c] + (1 - col[c]) * Math.min(1, light)) * 255 + Math.random() - 0.5);
      }
      im.data[i + 3] = 255;
    }
  }
  x.putImageData(im, 0, 0);
  return encode(o, 0.94);
}, name === 'backdrop-dark'));
await b.close();
