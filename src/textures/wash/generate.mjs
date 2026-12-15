// Generates the static watercolor textures beside this file. Run from the
// repo root:
//   NODE_PATH=$(npm root -g) node src/textures/wash/generate.mjs [outDir]
// (Playwright isn't in package.json — see CLAUDE.md.) Drawn in Chromium,
// deterministic (seeded), no grain, output WebP:
//   piece-w / piece-b  tileable pigment mottle + hard-edged blooms (pieces)
//   board              tileable sepia mottle laid over the squares
//   glaze-1..3         full-square glaze MASKS (alpha only) for the square
//                      highlights: a lighter, mottled middle and a darker
//                      dried rim, corners covered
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

const save = (name, url) => {
  const buf = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(`${out}/${name}.webp`, buf);
  console.log(name, buf.length, 'bytes');
};

// Board: the original "Sketchbook" board wash (sepia fractal-noise mottle,
// 400px tile) with its contrast lowered so the board reads more even. Baked
// at the strength it is shown (a CSS background layer has no opacity).
const BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <filter id="b" x="0" y="0" width="100%" height="100%">
    <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="9" stitchTiles="stitch"/>
    <feColorMatrix type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.2  0 0 0 0 0.16  0 0 0 0.34 -0.075"/>
  </filter>
  <rect width="400" height="400" filter="url(#b)"/>
</svg>`;
save('board', await p.evaluate(async (svg) => {
  const img = new Image();
  img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement('canvas'); c.width = 400; c.height = 400;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.toDataURL('image/webp', 0.8);
}, BOARD_SVG));

// Glaze masks: what a quick wash laid over one square looks like when dry.
for (const seed of [1, 2, 3]) {
  save(`glaze-${seed}`, await p.evaluate((seed) => {
    const S = 160;
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    let s = (seed * 7919) >>> 0;
    const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const smooth = (pts) => {
      const n = pts.length, path = new Path2D(), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let m = mid(pts[n - 1], pts[0]); path.moveTo(m[0], m[1]);
      for (let i = 0; i < n; i++) { const q = pts[i], m2 = mid(pts[i], pts[(i + 1) % n]); path.quadraticCurveTo(q[0], q[1], m2[0], m2[1]); }
      path.closePath(); return path;
    };
    // Rounded-square outline (superellipse) with a wobbling radius.
    const inner = (R, wob) => {
      const n = 22, pts = [];
      const cx = S / 2 + (rnd() - 0.5) * 6, cy = S / 2 + (rnd() - 0.5) * 6;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
        const r = R / Math.pow(Math.pow(ca, 4) + Math.pow(sa, 4), 0.25) * (1 - wob / 2 + rnd() * wob);
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      return smooth(pts);
    };
    const blob = (cx, cy, r) => {
      const n = 10, pts = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, rr = r * (0.7 + rnd() * 0.5); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
      return smooth(pts);
    };
    // 1. The whole square, evenly — corners always covered.
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    ctx.fillRect(0, 0, S, S);
    // 2. Pigment pooled along the square's edges as the wash dried: a
    //    narrow darker band, soft on its inner side.
    ctx.filter = 'blur(3px)';
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 14;
    ctx.strokeRect(0, 0, S, S);
    // 3. The middle dried a little lighter, inside an irregular rounded
    //    square with a crisp edge.
    const mid = inner(S * 0.4, 0.1);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.filter = 'blur(1.2px)';
    ctx.fillStyle = 'rgba(0,0,0,0.1)';
    ctx.fill(mid);
    // 4. Gentle mottle in the middle: a few lighter and darker patches.
    for (let i = 0; i < 4; i++) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.filter = 'blur(9px)';
      ctx.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.07})`;
      ctx.fill(blob(35 + rnd() * 90, 35 + rnd() * 90, 16 + rnd() * 20));
    }
    for (let i = 0; i < 3; i++) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'blur(9px)';
      ctx.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.06})`;
      ctx.fill(blob(35 + rnd() * 90, 35 + rnd() * 90, 14 + rnd() * 18));
    }
    // 5. The dried edge: a fine darker line where the middle stopped.
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'blur(0.8px)';
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 2;
    ctx.stroke(mid);
    ctx.filter = 'none';
    return c.toDataURL('image/webp', 0.85);
  }, seed));
}

await b.close();
