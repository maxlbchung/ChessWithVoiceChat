// Generates the static watercolor textures beside this file (piece-w, piece-b,
// board .webp). Run from the repo root:
//   NODE_PATH=$(npm root -g) node src/textures/wash/generate.mjs [outDir]
// (Playwright isn't in package.json — see CLAUDE.md.)
// Canvas-drawn in Chromium: soft pigment mottle + a few hard-edged blooms
// (dried rims), tileable, no grain. Output WebP.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { writeFileSync, mkdirSync } from 'node:fs';
const out = process.argv[2] || new URL('.', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const SPECS = {
  // Ivory pieces: warm ochre pigment, a touch of cool grey mixed in wet.
  'piece-w': { size: 256, seed: 11, scale: 1, mottle: [['190,150,95', 0.10, 0.22], ['150,160,190', 0.05, 0.10]], blooms: [['175,135,85', 0.10, 0.28]], light: null },
  // Slate-indigo pieces: deeper indigo pooling, lighter cobalt blooms.
  'piece-b': { size: 256, seed: 23, scale: 1, mottle: [['14,18,32', 0.12, 0.30], ['70,100,160', 0.08, 0.22]], blooms: [['12,16,28', 0.12, 0.34]], light: ['140,170,220', 0.10, 0.22] },
  // Board: a soft neutral mottle spread over the whole board, baked faint
  // (scale) because a CSS background layer has no opacity of its own.
  'board': { size: 384, seed: 37, scale: 0.32, mottle: [['60,60,80', 0.08, 0.18], ['120,90,60', 0.05, 0.12]], blooms: [['60,60,80', 0.04, 0.12]], light: ['255,250,240', 0.06, 0.16] },
};
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, spec] of Object.entries(SPECS)) {
  const url = await p.evaluate((spec) => {
    const W = spec.size;
    const c = document.createElement('canvas'); c.width = W; c.height = W;
    const ctx = c.getContext('2d');
    let s = spec.seed >>> 0;
    const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const blob = (cx, cy, r) => {
      const n = 12, pts = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; const rr = r * (0.65 + rnd() * 0.6); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * (0.7 + rnd() * 0.5)]); }
      const path = new Path2D();
      const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let m = mid(pts[n - 1], pts[0]); path.moveTo(m[0], m[1]);
      for (let i = 0; i < n; i++) { const q = pts[i], m2 = mid(pts[i], pts[(i + 1) % n]); path.quadraticCurveTo(q[0], q[1], m2[0], m2[1]); }
      path.closePath(); return path;
    };
    // Draw at all wrapped offsets so the texture tiles.
    const tiled = (fn) => { for (const dx of [-W, 0, W]) for (const dy of [-W, 0, W]) { ctx.save(); ctx.translate(dx, dy); fn(); ctx.restore(); } };
    const k = W / 320;  // shapes were tuned at 320px
    // 1. Soft mottle: many large blurred blobs.
    for (const [col, a0, a1] of spec.mottle) {
      for (let i = 0; i < 26; i++) {
        const x = rnd() * W, y = rnd() * W, r = (24 + rnd() * 60) * k, a = a0 + rnd() * (a1 - a0);
        const path = blob(x, y, r);
        ctx.filter = `blur(${(10 + rnd() * 8) * k}px)`;
        tiled(() => { ctx.fillStyle = `rgba(${col},${a})`; ctx.fill(path); });
      }
    }
    // 2. Light backruns (paper showing through), if any.
    if (spec.light) {
      const [col, a0, a1] = spec.light;
      for (let i = 0; i < 10; i++) {
        const x = rnd() * W, y = rnd() * W, r = (18 + rnd() * 40) * k, a = a0 + rnd() * (a1 - a0);
        const path = blob(x, y, r);
        ctx.filter = `blur(${(5 + rnd() * 5) * k}px)`;
        tiled(() => { ctx.fillStyle = `rgba(${col},${a})`; ctx.fill(path); });
      }
    }
    // 3. Hard-edged blooms: a faint fill with a darker dried rim.
    for (const [col, a0, a1] of spec.blooms) {
      for (let i = 0; i < 9; i++) {
        const x = rnd() * W, y = rnd() * W, r = (26 + rnd() * 50) * k, a = a0 + rnd() * (a1 - a0);
        const path = blob(x, y, r);
        ctx.filter = `blur(${2.2 * k}px)`;
        tiled(() => {
          ctx.fillStyle = `rgba(${col},${a * 0.35})`; ctx.fill(path);
          ctx.strokeStyle = `rgba(${col},${a})`; ctx.lineWidth = 2.6 * k; ctx.stroke(path);
        });
      }
    }
    ctx.filter = 'none';
    const o = document.createElement('canvas'); o.width = W; o.height = W;
    const octx = o.getContext('2d'); octx.globalAlpha = spec.scale; octx.drawImage(c, 0, 0);
    return o.toDataURL('image/webp', 0.8);
  }, spec);
  const buf = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(`${out}/${name}.webp`, buf);
  console.log(name, buf.length, 'bytes');
}
await b.close();
