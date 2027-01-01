// Titles cast in glass, one letter at a time, each on its own spring: pass the
// pointer over them and they jiggle like jelly, chiming softly.
//
// The real text stays in the document (transparent once the glass is ready),
// so layout, selection, search and screen readers are untouched. Over it lies
// one small canvas per letter, placed where the browser put that letter and
// lit by the same model as the chess pieces (src/textures/glass/generate.mjs):
// distance to the outline -> a domed surface -> its slope -> reflections,
// light gathered on the far side, darker glass at the rim.

import { playChime } from './sfx';

const TITLES = '.page-title, .hero-title, .section-title';

type RGB = [number, number, number];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Exact distance to the nearest empty pixel (Felzenszwalb), in place.
function distance(f: Float64Array, W: number, H: number): void {
  const INF = 1e12;
  const n = Math.max(W, H);
  const g = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (off: number, step: number, len: number) => {
    for (let i = 0; i < len; i++) g[i] = f[off + i * step];
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s: number;
      do { const r = v[k]; s = (g[q] + q * q - g[r] - r * r) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1);
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; f[off + q * step] = (q - v[k]) ** 2 + g[v[k]]; }
  };
  for (let x = 0; x < W; x++) pass(x, W, H);
  for (let y = 0; y < H; y++) pass(y * W, 1, W);
  for (let i = 0; i < f.length; i++) f[i] = Math.sqrt(f[i]);
}

function soften(a: Float32Array, W: number, H: number, r: number): Float32Array {
  let s = a;
  for (let n = 0; n < 2; n++) for (const [step, line, len, lines] of [[1, W, W, H], [W, 1, H, W]]) {
    const t = new Float32Array(a.length);
    for (let l = 0; l < lines; l++) {
      const o = l * line;
      const at = (i: number) => s[o + Math.min(len - 1, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < len; i++) { t[o + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    }
    s = t;
  }
  return s;
}

// One letter as glass. `size` is the font size, `w`/`h` the letter's box and
// `pad` the room around it, all in CSS px; `ink` its text color.
function castLetter(ch: string, font: string, size: number, w: number, h: number, pad: number, ink: RGB, dpr: number): HTMLCanvasElement {
  const W = Math.ceil((w + pad * 2) * dpr);
  const H = Math.ceil((h + pad * 2) * dpr);
  const mask = document.createElement('canvas');
  mask.width = W; mask.height = H;
  const mx = mask.getContext('2d', { willReadFrequently: true })!;
  mx.scale(dpr, dpr);
  mx.font = font;
  mx.fillText(ch, pad, pad + mx.measureText(ch).fontBoundingBoxAscent);
  const im = mx.getImageData(0, 0, W, H);
  const d = im.data;
  const N = W * H;
  const dist = new Float64Array(N);
  for (let i = 0; i < N; i++) dist[i] = d[i * 4 + 3] > 127 ? 1e12 : 0;
  distance(dist, W, H);
  const R = size * 0.085 * dpr; // about half a stroke: every bar a round tube
  const dome = new Float32Array(N);
  for (let i = 0; i < N; i++) { const t = Math.min(1, dist[i] / R); dome[i] = R * Math.sqrt(1 - (1 - t) ** 2) * (d[i * 4 + 3] / 255); }
  const s = soften(dome, W, H, Math.max(1, Math.round(size * 0.017 * dpr)));
  // Water-tinted rather than grey: light passing through turns cyan, not white.
  const WATER: RGB = [0.36, 0.84, 0.96];
  const deep = ink.map((c, i) => mix(c, [0.03, 0.36, 0.46][i], 0.45)) as RGB;
  const lit = ink.map((c, i) => mix(c, WATER[i], 0.72)) as RGB;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const a = d[i * 4 + 3] / 255;
    if (!a) continue;
    let nx = (s[i - 1] - s[i + 1]) / 2;
    let ny = (s[i - W] - s[i + W]) / 2;
    const q = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    nx *= q; ny *= q;
    const u = 2 * q * (nx * 0.55 + ny * 0.83); // the reflected ray, along the lamp
    const v = 2 * q * (-nx * 0.83 + ny * 0.55);
    // One soft highlight on the lit shoulder, a faint one opposite.
    const lamp = smooth(-1, -0.86, u) * (1 - smooth(-0.78, -0.5, u)) * (1 - smooth(0.35, 0.75, Math.abs(v)));
    const back = smooth(0.7, 0.92, u) * 0.38;
    const through = smooth(-0.55, 0.75, nx * 0.6 + ny * 0.75);
    const edge = 1 - smooth(0, size * 0.02 * dpr, dist[i]);
    const shine = Math.min(1, lamp * 0.9 + back);
    for (let c = 0; c < 3; c++) {
      let p = mix(deep[c], lit[c], through);
      p = mix(p, deep[c] * 0.62, edge * 0.6);
      d[i * 4 + c] = mix(p, 1, shine * (1 - edge * 0.5)) * 255;
    }
    d[i * 4 + 3] = a * mix(0.66, 1, Math.max(shine, edge * 0.9, (1 - q) * 0.5)) * 255;
  }
  mx.putImageData(im, 0, 0);
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  out.style.width = `${W / dpr}px`;
  out.style.height = `${H / dpr}px`;
  const ox = out.getContext('2d')!;
  ox.shadowColor = 'rgba(8, 62, 84, 0.34)';
  ox.shadowBlur = size * 0.09 * dpr;
  ox.shadowOffsetY = size * 0.055 * dpr;
  ox.drawImage(mask, 0, 0);
  return out;
}

type Letter = { el: HTMLCanvasElement; cx: number; cy: number; size: number; p: number[]; v: number[] };
type Title = { el: HTMLElement; layer: HTMLElement | null; letters: Letter[]; key: string; run: number };
const titles = new Set<Title>();

// Where every visible letter sits, relative to the title's own box.
function measure(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  const out: { ch: string; x: number; y: number; w: number; h: number; font: string; size: number; ink: RGB }[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const host = n.parentElement!;
    if (host.closest('.glass-letters')) continue;
    const cs = getComputedStyle(host);
    const size = parseFloat(cs.fontSize);
    const text = n.nodeValue ?? '';
    // The title's own color. Its text turns transparent once cast, so read it
    // from the stroke color, which defaults to `color` and is pinned in
    // glass.css to survive that.
    const [r, g, b] = (cs.webkitTextStrokeColor.match(/[\d.]+/g) ?? ['14', '42', '56']).map(Number);
    let i = 0;
    for (const ch of text) {
      const start = i;
      i += ch.length;
      if (!ch.trim()) continue;
      range.setStart(n, start);
      range.setEnd(n, i);
      const q = range.getBoundingClientRect();
      if (!q.width) continue;
      out.push({ ch, x: q.left - box.left, y: q.top - box.top, w: q.width, h: q.height, font: `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, size, ink: [r / 255, g / 255, b / 255] });
    }
  }
  return out;
}

const breathe = () => new Promise<void>((res) => setTimeout(res, 0));
async function cast(t: Title): Promise<void> {
  const run = ++t.run;
  await document.fonts.ready;
  if (run !== t.run || !t.el.isConnected) return;
  const spots = measure(t.el);
  const dpr = Math.min(2, devicePixelRatio || 1);
  const key = JSON.stringify([dpr, spots.map((s) => [s.ch, s.x.toFixed(1), s.y.toFixed(1), s.size])]);
  if (key === t.key && t.layer?.isConnected) return;
  const layer = document.createElement('span');
  layer.className = 'glass-letters';
  layer.setAttribute('aria-hidden', 'true');
  const letters: Letter[] = [];
  let since = performance.now();
  for (const s of spots) {
    // A letter takes a few ms; let input and frames in between.
    if (performance.now() - since > 8) { await breathe(); if (run !== t.run) return; since = performance.now(); }
    const pad = s.size * 0.2;
    const el = castLetter(s.ch, s.font, s.size, s.w, s.h, pad, s.ink, dpr);
    el.style.left = `${s.x - pad}px`;
    el.style.top = `${s.y - pad}px`;
    layer.append(el);
    letters.push({ el, cx: s.x + s.w / 2, cy: s.y + s.h / 2, size: s.size, p: [0, 0, 0, 0], v: [0, 0, 0, 0] });
  }
  t.layer?.remove();
  t.el.append(layer);
  t.el.classList.add('is-glass');
  t.layer = layer;
  t.letters = letters;
  t.key = key;
}

// ── Jiggle ──
// Each letter has four springs: x, y, turn and stretch. A passing pointer
// kicks the letters near it, harder the faster it goes; neighbours tug on one
// another, so a flick rolls through the word.
const STIFF = [210, 210, 160, 300];
const DAMP = [5.5, 5.5, 4.6, 6];
let raf = 0;
let last = 0;
function step(now: number): void {
  const dt = Math.min(0.032, (now - last) / 1000 || 0.016);
  last = now;
  let busy = false;
  for (const t of titles) {
    if (!t.el.isConnected) { titles.delete(t); continue; }
    const L = t.letters;
    for (let n = 0; n < 2; n++) for (let i = 0; i < L.length; i++) for (let k = 0; k < 4; k++) {
      const { p, v } = L[i];
      const pull = ((L[i - 1]?.p[k] ?? p[k]) + (L[i + 1]?.p[k] ?? p[k]) - 2 * p[k]) * 42;
      v[k] += (-STIFF[k] * p[k] + pull - DAMP[k] * v[k]) * (dt / 2);
      p[k] += v[k] * (dt / 2);
    }
    for (const { el, p, v, size } of L) {
      if (Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2]) + Math.abs(p[3]) * 60 < 0.05 && Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]) + Math.abs(v[3]) * 60 < 0.6) {
        if (el.style.transform) { el.style.transform = ''; p.fill(0); v.fill(0); }
        continue;
      }
      busy = true;
      const skew = Math.max(-16, Math.min(16, (-v[0] / size) * 2.2));
      el.style.transform = `translate(${p[0].toFixed(2)}px,${p[1].toFixed(2)}px) rotate(${p[2].toFixed(2)}deg) skewX(${skew.toFixed(2)}deg) scale(${(1 + p[3]).toFixed(3)},${(1 - p[3]).toFixed(3)})`;
    }
  }
  raf = busy ? requestAnimationFrame(step) : 0;
}

let px = 0;
let py = 0;
let pt = 0;
let rung: Letter | null = null; // the letter that chimed last
function onMove(e: PointerEvent): void {
  const dt = Math.max(8, e.timeStamp - pt);
  const vx = ((e.clientX - px) / dt) * 1000;
  const vy = ((e.clientY - py) / dt) * 1000;
  const fresh = dt < 120;
  px = e.clientX; py = e.clientY; pt = e.timeStamp;
  if (!fresh) return;
  for (const t of titles) {
    if (!t.letters.length) continue;
    const box = t.el.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    if (x < -40 || y < -40 || x > box.width + 40 || y > box.height + 40) continue;
    for (const [i, l] of t.letters.entries()) {
      const dx = l.cx - x;
      const dy = l.cy - y;
      const near = 1 - Math.hypot(dx, dy) / (l.size * 0.75);
      if (near <= 0) { if (rung === l) rung = null; continue; }
      const speed = Math.min(1, Math.hypot(vx, vy) / 900);
      if (near > 0.35 && rung !== l) {
        rung = l;
        playChime(i, speed, (e.clientX / innerWidth - 0.5) * 1.2);
      }
      const kick = near * (0.5 + speed * 2.6) * l.size;
      const top = l.size * 9;
      const add = (k: number, by: number, lim: number) => { l.v[k] = Math.max(-lim, Math.min(lim, l.v[k] + by)); };
      add(0, Math.sign(vx) * kick * 0.9 * Math.min(1, Math.abs(vx) / 200), top * 0.55);
      add(1, Math.sign(vy) * kick * 0.9 * Math.min(1, Math.abs(vy) / 200) - kick * 0.25, top * 0.55);
      // Struck off-centre, it turns.
      add(2, ((vx * -dy + vy * dx) / (l.size * 900)) * near * 60, 160);
      add(3, near * (0.3 + speed) * 1.1, 3.4);
    }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
  }
}

/** Cast every title on the page, and those of pages opened later. */
export function startGlassText(): void {
  const byEl = new WeakMap<Element, Title>();
  const timers = new WeakMap<Title, number>();
  // Font sizes follow the window: recast once it settles.
  const sizes = new ResizeObserver((es) => {
    for (const e of es) {
      const t = byEl.get(e.target);
      if (!t) continue;
      if (!t.el.isConnected) { sizes.unobserve(t.el); titles.delete(t); continue; }
      clearTimeout(timers.get(t));
      timers.set(t, window.setTimeout(() => void cast(t), t.layer ? 140 : 0));
    }
  });
  const adopt = (node: Node) => {
    if (!(node instanceof HTMLElement)) return;
    const found = [...node.querySelectorAll<HTMLElement>(TITLES)];
    if (node.matches(TITLES)) found.push(node);
    for (const el of found) {
      if (byEl.has(el)) continue;
      const t: Title = { el, layer: null, letters: [], key: '', run: 0 };
      byEl.set(el, t);
      titles.add(t);
      sizes.observe(el);
    }
  };
  adopt(document.body);
  new MutationObserver((ms) => ms.forEach((m) => {
    if ((m.target as Element).closest('.merge-board')) return;
    m.addedNodes.forEach(adopt);
  })).observe(document.body, { childList: true, subtree: true });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) window.addEventListener('pointermove', onMove, { passive: true });
}
