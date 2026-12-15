// Generates the static watercolor textures beside this file. Run from the
// repo root:
//   NODE_PATH=$(npm root -g) node src/textures/wash/generate.mjs [outDir]
// (Playwright isn't in package.json — see CLAUDE.md.) Drawn in Chromium,
// deterministic (seeded), no grain, output WebP:
//   piece-w / piece-b  tileable pigment mottle + hard-edged blooms (pieces)
//   board              tileable sepia mottle laid over the squares
//   glaze-1..3         square-highlight MASKS (alpha only): a watercolor
//                      splat over a faint wash that tints the whole square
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

// Glaze masks: a watercolor splat thrown onto one square — a soft wash
// tinting the whole square, a splash blended wet-in-wet over most of it
// (built the layered way: dozens of faint, randomly deformed copies of one
// blob, so the edge comes out soft but organic), a few lobes and droplets
// flung past it, and a faint tide line where the splash dried.
for (const seed of [1, 2, 3]) {
  save(`glaze-${seed}`, await p.evaluate((seed) => {
    const S = 256;
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    let s = (seed * 7919 + 17) >>> 0;
    const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    // Recursive midpoint displacement; each vertex carries its own variance.
    const deform = (pts, depth, k = 1) => {
      for (let d = 0; d < depth; d++) {
        const out = [];
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]), v = ((a[2] + b[2]) / 2) * k;
          out.push(a, [(a[0] + b[0]) / 2 + gauss() * len * v, (a[1] + b[1]) / 2 + gauss() * len * v, v * (0.85 + rnd() * 0.3)]);
        }
        pts = out;
      }
      return pts;
    };
    const ring = (cx, cy, r, n, vlo, vhi, squash = 1, rot = 0) => Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2, rr = r * (0.82 + rnd() * 0.36);
      const x = Math.cos(a) * rr, y = Math.sin(a) * rr * squash;
      return [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot), vlo + rnd() * (vhi - vlo)];
    });
    const path = (pts) => { const p = new Path2D(); p.moveTo(pts[0][0], pts[0][1]); for (const q of pts.slice(1)) p.lineTo(q[0], q[1]); p.closePath(); return p; };
    const layered = (base, layers, alpha, depth, k) => {
      ctx.fillStyle = `rgba(0,0,0,${alpha})`;
      for (let i = 0; i < layers; i++) ctx.fill(path(deform(base, depth, k)));
    };
    const cx = S / 2 + (rnd() - 0.5) * 18, cy = S / 2 + (rnd() - 0.5) * 18;

    // 1. A faint wash over the whole square, gently mottled, so the square
    //    is tinted edge to edge and the splat blends into it.
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fillRect(0, 0, S, S);
    ctx.filter = 'blur(18px)';
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.06 + rnd() * 0.08})`;
      ctx.beginPath(); ctx.arc(rnd() * S, rnd() * S, 30 + rnd() * 40, 0, Math.PI * 2); ctx.fill();
    }
    // 2. The splash: one blob, deformed, laid down 40 times very faintly.
    ctx.filter = 'blur(0.6px)';
    const body = deform(ring(cx, cy, S * 0.43, 11, 0.12, 0.42), 2);
    layered(body, 40, 0.042, 4, 0.55);
    // 3. Lobes flung outward from the splash, the same layered way.
    const lobes = 3 + Math.floor(rnd() * 2);
    for (let i = 0; i < lobes; i++) {
      const a = rnd() * Math.PI * 2, d = S * (0.3 + rnd() * 0.12);
      const lobe = deform(ring(cx + Math.cos(a) * d, cy + Math.sin(a) * d, S * (0.1 + rnd() * 0.08), 8, 0.1, 0.35, 0.55, a), 1);
      layered(lobe, 22, 0.05, 3, 0.5);
    }
    // 4. Droplets: small and soft, scattered past the splash's edge.
    ctx.filter = 'blur(0.7px)';
    for (let i = 0; i < 16; i++) {
      const a = rnd() * Math.PI * 2, d = S * (0.4 + rnd() * 0.32), r = 1.5 + Math.pow(rnd(), 2) * 9;
      ctx.fillStyle = `rgba(0,0,0,${0.45 + rnd() * 0.4})`;
      ctx.fill(path(deform(ring(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, 6, 0.08, 0.22), 2)));
    }
    // 5. Wet-in-wet: pigment drifting inside the splash — a few soft
    //    denser patches and a few lifted ones.
    ctx.filter = 'blur(14px)';
    for (let i = 0; i < 4; i++) {
      ctx.globalCompositeOperation = i % 2 ? 'destination-out' : 'source-over';
      ctx.fillStyle = `rgba(0,0,0,${0.1 + rnd() * 0.12})`;
      ctx.beginPath(); ctx.arc(cx + (rnd() - 0.5) * S * 0.5, cy + (rnd() - 0.5) * S * 0.5, 22 + rnd() * 30, 0, Math.PI * 2); ctx.fill();
    }
    // 6. A faint tide line where the splash dried.
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'blur(1.4px)';
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 2.5;
    ctx.stroke(path(deform(body, 3, 0.3)));
    ctx.filter = 'none';
    return c.toDataURL('image/webp', 0.85);
  }, seed));
}

await b.close();
