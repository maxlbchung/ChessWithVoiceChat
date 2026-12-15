// Generates the static watercolor textures beside this file. Run from the
// repo root:
//   NODE_PATH=$(npm root -g) node src/textures/wash/generate.mjs [outDir]
// (Playwright isn't in package.json — see CLAUDE.md.) Drawn in Chromium,
// deterministic (seeded), no grain, output WebP:
//   piece-w / piece-b  tileable pigment mottle + hard-edged blooms (pieces)
//   board              tileable cool mottle + faint paper tooth (the board)
//   glaze-1..3         square-highlight MASKS (alpha only): one watercolor
//                      paint splat each, tight to the square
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
p.on('console', (m) => console.log('  ', m.text()));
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

// Board: a light watercolor ground for the icy-blue squares — a cool,
// low-contrast pigment mottle plus a faint cold-press paper tooth (the same
// lit-height-map trick as the page's paper), 400px tileable. Baked at the
// strength it is shown (a CSS background layer has no opacity).
const BOARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <filter id="m" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.011" numOctaves="3" seed="9" stitchTiles="stitch"/>
    <feColorMatrix type="matrix" values="0 0 0 0 0.14  0 0 0 0 0.24  0 0 0 0 0.36  0 0 0 0.42 -0.13"/>
  </filter>
  <filter id="t" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="4" seed="17" stitchTiles="stitch" result="h"/>
    <feDiffuseLighting in="h" surfaceScale="1.3" diffuseConstant="1.05" lighting-color="#ffffff" result="lit">
      <feDistantLight azimuth="225" elevation="52"/>
    </feDiffuseLighting>
    <feColorMatrix in="lit" type="matrix" values="0 0 0 0 0.12  0 0 0 0 0.16  0 0 0 0 0.22  -0.26 0 0 0 0.24"/>
  </filter>
  <rect width="400" height="400" filter="url(#m)"/>
  <rect width="400" height="400" filter="url(#t)"/>
</svg>`;
save('board', await p.evaluate(async (svg) => {
  const img = new Image();
  img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  await img.decode();
  // Stored at 256px (shown as a 400px tile): it's soft, and alpha is stored
  // losslessly, so pixels are what cost bytes.
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, 256, 256);
  return c.toDataURL('image/webp', 0.8);
}, BOARD_SVG));

// Glaze masks: the square highlights — ONE watercolor paint splat each,
// built with the page-background splotch recipe (src/lib/watercolor.ts
// washFilter) tuned for a single, even wash: outline warped by low-frequency
// noise, pigment pooled darker where the edge dried, only a whisper of
// mottle and tooth inside. The shape is a rounded core (superellipse,
// n = 4.2) that covers the square's corners and pokes about a tenth of a
// square past each edge, a few small lobes on its rim and a couple of
// droplets — splat-like, but tight to the square. The image spans 1.5
// squares.
const washFilter = (seed, warpFreq, warpScale, rim, tooth, octaves, mottle) => `<filter id="w" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="${warpFreq}" numOctaves="${octaves}" seed="${seed}" result="warp"/>
<feDisplacementMap in="SourceGraphic" in2="warp" scale="${warpScale}" xChannelSelector="R" yChannelSelector="G" result="shape"/>
<feGaussianBlur in="shape" stdDeviation="${(warpScale * 0.015 + 0.6).toFixed(2)}" result="crisp"/>
<feMorphology in="shape" operator="erode" radius="${rim}" result="inner"/>
<feGaussianBlur in="inner" stdDeviation="${rim * 1.5}" result="innerSoft"/>
<feComposite in="crisp" in2="innerSoft" operator="arithmetic" k2="1" k3="-0.38" result="pooled"/>
<feTurbulence type="fractalNoise" baseFrequency="${(warpFreq * 2).toFixed(4)}" numOctaves="2" seed="${seed + 101}" result="bloom"/>
<feColorMatrix in="bloom" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.8 -0.25" result="bloomMask"/>
<feComposite in="crisp" in2="bloomMask" operator="in" result="mottle"/>
<feComposite in="pooled" in2="mottle" operator="arithmetic" k2="1" k3="${mottle}" result="body"/>
<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed + 202}" result="grain"/>
<feColorMatrix in="grain" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -${tooth[0]} ${tooth[1]}" result="grainMask"/>
<feComposite in="body" in2="grainMask" operator="in"/>
</filter>`;
for (const seed of [1, 2, 3]) {
  const S = 256, SPAN = 1.5, sq = S / SPAN, C = S / 2;
  let st = (seed * 2654435761) >>> 0;
  const rnd = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // Core: corners need a >= 0.5 * 2^(1/n) squares, plus a margin for the warp.
  const n = 4.2, a = sq * (0.5 * Math.pow(2, 1 / n) + 0.018);
  const edge = (t) => { const c = Math.cos(t), si = Math.sin(t); return [C + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), C + a * Math.sign(si) * Math.pow(Math.abs(si), 2 / n)]; };
  const pts = Array.from({ length: 96 }, (_, i) => edge((i / 96) * Math.PI * 2).map((v) => v.toFixed(2)).join(',')).join(' ');
  // Lobes: small bulges centred on the core's rim.
  let extra = '';
  const lobes = 5 + Math.floor(rnd() * 3);
  for (let i = 0; i < lobes; i++) {
    const t = rnd() * Math.PI * 2, [x, y] = edge(t), r = sq * (0.045 + rnd() * 0.04);
    extra += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"/>`;
  }
  // Droplets flicked just past the rim.
  for (let i = 0; i < 2 + Math.floor(rnd() * 2); i++) {
    const t = rnd() * Math.PI * 2, [x, y] = edge(t), k = 1 + (0.1 + rnd() * 0.06) * sq / a;
    extra += `<circle cx="${(C + (x - C) * k).toFixed(1)}" cy="${(C + (y - C) * k).toFixed(1)}" r="${(sq * (0.018 + rnd() * 0.018)).toFixed(1)}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}"><defs>${washFilter(seed * 37, 0.014, 28, 9, [0.3, 1.05], 3, 0.15)}</defs><g filter="url(#w)" fill="#000"><polygon points="${pts}"/>${extra}</g></svg>`;
  save(`glaze-${seed}`, await p.evaluate(async (svg) => {
    const img = new Image();
    img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
    await img.decode();
    // Painted at 256px, stored at 192px (alpha is lossless in WebP, so
    // pixels are what cost bytes).
    const Z = 192;
    const c = document.createElement('canvas'); c.width = Z; c.height = Z;
    const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, Z, Z);
    // Report the coverage at the square's corners and how far it pokes past
    // an edge (the square spans the middle 1/1.5 of the image) so a seed
    // that leaves a corner bare shows.
    const q = Z / 1.5 / 2, m = Z / 2, d = ctx.getImageData(0, 0, Z, Z).data;
    const at = (x, y) => { let t = 0, n = 0; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) { t += d[((Math.round(y) + j) * Z + Math.round(x) + i) * 4 + 3]; n++; } return (t / n / 255).toFixed(2); };
    const out = (k) => at(m + q * k, m);
    console.log('corners', at(m - q, m - q), at(m + q, m - q), at(m - q, m + q), at(m + q, m + q), 'centre', at(m, m), 'past edge +0.1/+0.2 sq', out(1.2), out(1.4));
    return c.toDataURL('image/webp', 0.8);
  }, svg));
}

await b.close();
