// Chess piece artwork — "Ink & wash": calligraphic ink over a watercolor
// fill. Geometry is Cburnett (CC BY-SA 3.0, via Wikimedia), rendered as:
//   1. a soft contact shadow under the base;
//   2. a faint off-register tint (the paint not quite inside the line);
//   3. the body: a smooth wash lit from the upper left (ivory /
//      slate-indigo), then a watercolor texture over it — soft pigment
//      mottle and a few hard-edged blooms (src/textures/wash/piece-*.webp,
//      made by scripts/gen-wash-textures.mjs) — then pigment pooled along
//      the inside of the outline, the way a wash dries darker at its edge;
//   4. broad-nib ink: thick-thin calligraphic outlines and details (ivory on
//      the dark side, as Cburnett's black set does).
// Deliberately NO SVG filters: pieces repaint on every move and animation,
// and filter rasterization was the cause of earlier frame drops (see
// "Procedural watercolor" in docs/ARCHITECTURE.md). The watercolor is a
// pre-made bitmap pattern, so it costs no more than a gradient. Until it
// loads, the smooth wash under it stands alone.
//
// Kept cheap for phones (see "Board performance" in docs/ARCHITECTURE.md):
//  - No `transform` and no `opacity` on the shapes inside. Each one gives
//    the element its own paint property node, and with ~40 of them per piece
//    the browser's per-frame layerization (Chrome's "Layerize") cost several
//    ms per frame on a throttled phone. Offsets (nib copies, the off-register
//    tint) are baked into the coordinates (shiftShape) and a lone shape's
//    opacity is its fill-/stroke-opacity — the same pixels. The only nodes
//    left are each body's clip and the multi-body tint group.
//  - The <svg> ignores pointer events: its wrapper takes them, so a tap
//    doesn't hit-test dozens of stroked paths.
//  - renderPiece() returns the same element for the same piece and size,
//    so React skips the whole subtree when a board re-renders.
//  - Once the sprite sheet is ready, renderPiece() draws each piece as one
//    SVG *image* (`<svg viewBox=cell><image href=blob:sheet/></svg>`): the
//    artwork below is serialized once, all thirteen kinds side by side in a
//    standalone SVG sheet (the watercolor textures inlined as data URIs — an
//    SVG used as an image can't fetch anything), and preloaded. A board then
//    holds ~2 nodes per piece instead of ~45, which cut every restyle,
//    layout, paint and hit test of the page, and the browser rasterizes the
//    sheet once per size and reuses it. Until it is decoded (in idle time
//    after the first paint) the inline SVG stands in — the same drawing.
//    renderPieceSvg() always returns the inline SVG markup (the video
//    exporter rasterizes it).

import { Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';
import washW from '../textures/wash/piece-w.webp';
import washB from '../textures/wash/piece-b.webp';

type PieceKey = 'wP' | 'wR' | 'wN' | 'wB' | 'wQ' | 'wK' | 'bP' | 'bR' | 'bN' | 'bB' | 'bQ' | 'bK';

type Shape = { d: string } | { cx: number; cy: number; r: number };
type Glyph = {
  // Closed shapes that take the side's wash and the ink outline.
  bodies: Shape[];
  // Open detail strokes drawn over the body (bands) — ink on light, paper
  // on dark.
  lines?: string[];
  // Open strokes that stand clear of the body (the king's cross) — always
  // ink, or they'd vanish against light squares on the dark side.
  strokes?: string[];
  // Small solid marks (the knight's eye and nostril).
  dots?: Shape[];
};

const KING_BODIES: Shape[] = [
  { d: 'M 22.5,25 C 22.5,25 27,17.5 25.5,14.5 C 25.5,14.5 24.5,12 22.5,12 C 20.5,12 19.5,14.5 19.5,14.5 C 18,17.5 22.5,25 22.5,25 z' },
  { d: 'M 12.5,37 C 18,40.5 27,40.5 32.5,37 L 32.5,30 C 32.5,30 41.5,25.5 38.5,19.5 C 34.5,13 25,16 22.5,23.5 L 22.5,27 L 22.5,23.5 C 20,16 10.5,13 6.5,19.5 C 3.5,25.5 12.5,30 12.5,30 L 12.5,37 z' },
];
const KING_CROSS = ['M 22.5,11.63 L 22.5,6', 'M 20,8 L 25,8'];
const KING_LINES = [
  'M 12.5,30 C 18,27 27,27 32.5,30',
  'M 12.5,33.5 C 18,30.5 27,30.5 32.5,33.5',
  'M 12.5,37 C 18,34 27,34 32.5,37',
];

const GLYPHS: Record<'P' | 'R' | 'N' | 'B' | 'Q' | 'K', Glyph> = {
  P: {
    bodies: [{ d: 'm 22.5,9 c -2.21,0 -4,1.79 -4,4 0,0.89 0.29,1.71 0.78,2.38 C 17.33,16.5 16,18.59 16,21 c 0,2.03 0.94,3.84 2.41,5.03 C 15.41,27.09 11,31.58 11,39.5 H 34 C 34,31.58 29.59,27.09 26.59,26.03 28.06,24.84 29,23.03 29,21 29,18.59 27.67,16.5 25.72,15.38 26.21,14.71 26.5,13.89 26.5,13 c 0,-2.21 -1.79,-4 -4,-4 z' }],
  },
  R: {
    bodies: [
      { d: 'M 9,39 L 36,39 L 36,36 L 9,36 L 9,39 z' },
      { d: 'M 12,36 L 12,32 L 33,32 L 33,36 L 12,36 z' },
      { d: 'M 12.5,32 L 14,29.5 L 31,29.5 L 32.5,32 L 12.5,32 z' },
      { d: 'M 14,29.5 L 14,16.5 L 31,16.5 L 31,29.5 L 14,29.5 z' },
      { d: 'M 14,16.5 L 11,14 L 34,14 L 31,16.5 L 14,16.5 z' },
      { d: 'M 11,14 L 11,9 L 15,9 L 15,11 L 20,11 L 20,9 L 25,9 L 25,11 L 30,11 L 30,9 L 34,9 L 34,14 L 11,14 z' },
    ],
  },
  N: {
    bodies: [
      { d: 'M 22,10 C 32.5,11 38.5,18 38,39 L 15,39 C 15,30 25,32.5 23,18' },
      { d: 'M 24,18 C 24.38,20.91 18.45,25.37 16,27 C 13,29 13.18,31.34 11,31 C 9.958,30.06 12.41,27.96 11,28 C 10,28 11.19,29.23 10,30 C 9,30 5.997,31 6,26 C 6,24 12,14 12,14 C 12,14 13.89,12.1 14,10.5 C 13.27,9.506 13.5,8.5 13.5,7.5 C 14.5,6.5 16.5,10 16.5,10 L 18.5,10 C 18.5,10 19.28,8.008 21,7 C 22,7 22,10 22,10' },
    ],
    dots: [
      { cx: 9, cy: 25.5, r: 0.6 },
      { cx: 14.5, cy: 15.5, r: 1 },
    ],
  },
  B: {
    bodies: [
      { d: 'M 9,36 C 12.39,35.03 19.11,36.43 22.5,34 C 25.89,36.43 32.61,35.03 36,36 C 36,36 37.65,36.54 39,38 C 38.32,38.97 37.35,38.99 36,38.5 C 32.61,37.53 25.89,38.96 22.5,37.5 C 19.11,38.96 12.39,37.53 9,38.5 C 7.65,38.99 6.68,38.97 6,38 C 7.35,36.54 9,36 9,36 z' },
      { d: 'M 15,32 C 17.5,34.5 27.5,34.5 30,32 C 30.5,30.5 30,30 30,30 C 30,27.5 27.5,26 27.5,26 C 33,24.5 33.5,14.5 22.5,10.5 C 11.5,14.5 12,24.5 17.5,26 C 17.5,26 15,27.5 15,30 C 15,30 14.5,30.5 15,32 z' },
      { cx: 22.5, cy: 8, r: 2.5 },
    ],
    lines: ['M 17.5,26 L 27.5,26', 'M 15,30 L 30,30', 'M 22.5,15.5 L 22.5,20.5', 'M 20,18 L 25,18'],
  },
  Q: {
    bodies: [
      { d: 'M 9,26 C 17.5,24.5 30,24.5 36,26 L 38.5,13.5 L 31,25 L 30.7,10.9 L 25.5,24.5 L 22.5,10 L 19.5,24.5 L 14.3,10.9 L 14,25 L 6.5,13.5 L 9,26 z' },
      { d: 'M 9,26 C 9,28 10.5,28 11.5,30 C 12.5,31.5 12.5,31 12,33.5 C 10.5,34.5 11,36 11,36 C 9.5,37.5 11,38.5 11,38.5 C 17.5,39.5 27.5,39.5 34,38.5 C 34,38.5 35.5,37.5 34,36 C 34,36 34.5,34.5 33,33.5 C 32.5,31 32.5,31.5 33.5,30 C 34.5,28 36,28 36,26 C 27.5,24.5 17.5,24.5 9,26 z' },
      { cx: 6, cy: 12, r: 2 },
      { cx: 14, cy: 9, r: 2 },
      { cx: 22.5, cy: 8, r: 2 },
      { cx: 31, cy: 9, r: 2 },
      { cx: 39, cy: 12, r: 2 },
    ],
    lines: ['M 11.5,30 C 15,29 30,29 33.5,30', 'M 12,33.5 C 18,32.5 27,32.5 33,33.5'],
  },
  K: { bodies: KING_BODIES, lines: KING_LINES, strokes: KING_CROSS },
};

type Palette = {
  id: string;
  // Body wash, lit from the upper left: highlight → body → where it settled.
  top: string; mid: string; bottom: string;
  // Watercolor texture laid over the body wash, and how strongly.
  tex: string; texOpacity: number;
  // Pigment that pools along the inside of the outline.
  pool: string;
  // A faint tint printed just off-register under the body: the paint
  // didn't land exactly inside the line.
  tint: string;
  outline: string; detail: string; dot: string;
};

const OUTLINE = '#2a241f';
const PALETTES: Record<'w' | 'b' | 'neutral', Palette> = {
  // Light side: warm ivory, ochre pigment settling toward the base.
  w: { id: 'w', top: '#fffbf2', mid: '#f6ecd8', bottom: '#e3d0ab', tex: washW, texOpacity: 0.9, pool: '#a9824c', tint: '#e8bf72', outline: OUTLINE, detail: OUTLINE, dot: OUTLINE },
  // Dark side: slate-indigo; details are drawn back out in ivory, as
  // Cburnett's black set does with white.
  b: { id: 'b', top: '#5a6786', mid: '#323b52', bottom: '#1b2030', tex: washB, texOpacity: 0.95, pool: '#0b0e17', tint: '#5f86c2', outline: '#111318', detail: '#efe8da', dot: '#efe8da' },
  // Juggernaut (no side): stone grey.
  neutral: { id: 'n', top: '#e4dfd4', mid: '#b9b2a5', bottom: '#878073', tex: washW, texOpacity: 0.6, pool: '#5e584e', tint: '#8fa898', outline: OUTLINE, detail: OUTLINE, dot: OUTLINE },
};

// Broad-nib pen: every ink line is drawn three times, nudged along the nib's
// angle (~37°, up and to the right). Where a line runs across the nib the
// copies spread into a thick stroke; where it runs along the nib they stack
// into a hairline — the thick-thin swell of calligraphy, from plain strokes.
const NIB: ReadonlyArray<readonly [number, number]> = [[-0.5, 0.38], [0, 0], [0.5, -0.38]];

// Translates a path's coordinates by (dx, dy): the same geometry as
// `transform="translate(dx dy)"` on the element, without the transform (see
// the header). Absolute commands move; relative ones ride along, except a
// leading `m`, which SVG reads as absolute.
const ARITY: Record<string, number> = { m: 2, l: 2, t: 2, h: 1, v: 1, c: 6, s: 4, q: 4, a: 7, z: 0 };
const shiftedPaths = new Map<string, string>();
function shiftPath(d: string, dx: number, dy: number): string {
  if (!dx && !dy) return d;
  const memoKey = `${dx},${dy},${d}`;
  const hit = shiftedPaths.get(memoKey);
  if (hit != null) return hit;
  const out: string[] = [];
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  let cmd = '';
  let n = 0; // parameter index within the current command's run
  let first = true; // still inside the path's first command
  const fmt = (v: number) => String(Math.round(v * 1e4) / 1e4);
  for (const t of tokens) {
    if (/[a-z]/i.test(t)) {
      if (cmd) first = false;
      cmd = t;
      n = 0;
      out.push(t);
      continue;
    }
    const v = parseFloat(t);
    const lower = cmd.toLowerCase();
    const arity = ARITY[lower] || 1;
    const i = n % arity;
    let x = false;
    let y = false;
    if (cmd !== lower) {
      if (lower === 'h') x = true;
      else if (lower === 'v') y = true;
      else if (lower === 'a') { x = i === 5; y = i === 6; }
      else { x = i % 2 === 0; y = i % 2 === 1; }
    } else if (lower === 'm' && first && n < 2) {
      // A leading relative moveto is absolute.
      x = n === 0;
      y = n === 1;
    }
    out.push(fmt(v + (x ? dx : 0) + (y ? dy : 0)));
    n++;
  }
  const res = out.join(' ');
  shiftedPaths.set(memoKey, res);
  return res;
}

function shiftShape(s: Shape, dx: number, dy: number): Shape {
  return 'd' in s ? { d: shiftPath(s.d, dx, dy) } : { cx: s.cx + dx, cy: s.cy + dy, r: s.r };
}

function shapeEl(s: Shape, k: string | number, props: Record<string, unknown> = {}): ReactElement {
  return 'd' in s ? <path key={k} d={s.d} {...props} /> : <circle key={k} cx={s.cx} cy={s.cy} r={s.r} {...props} />;
}

// `nib` narrows the pen for fine work (the bands), which would otherwise
// read as heavy stripes.
function inkPaths(ds: string[], color: string, width: number, nib = 1): ReactElement {
  return (
    <g fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      {NIB.map(([dx, dy], j) => ds.map((d, i) => <path key={`${j}-${i}`} d={shiftPath(d, dx * nib, dy * nib)} />))}
    </g>
  );
}

// The texture tile spans TEX units of the 45-unit piece, so a piece shows a
// few large blooms rather than a busy pattern; each piece kind samples it at
// its own offset so a rook and a knight never wear the same wash.
const TEX = 64;
function texOffset(key: string): [number, number] {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return [(h >>> 0) % TEX, ((h >>> 8) >>> 0) % TEX];
}

// Offset of the off-register tint (down and right of the line work).
const TINT_DX = 0.95;
const TINT_DY = 0.75;

// The artwork inside the <svg> depends only on the piece kind (the viewBox
// does the scaling), so it is built once per kind and shared by every size.
// `texRef` (sprite sheet only): the texture is one shared <image> in the
// sheet's defs, drawn into each pattern with <use> rather than repeated.
function drawGlyphBody(g: Glyph, pal: Palette, key: string, texRef?: string): ReactElement {
  // Ids are per palette / piece kind; every copy of a piece carries identical
  // definitions, so a duplicate id in the document is harmless.
  const fill = `url(#vcc-pc-${pal.id})`;
  const texId = `vcc-wt-${key}`;
  const [ox, oy] = texOffset(key);
  const tint = g.bodies.map((s) => shiftShape(s, TINT_DX, TINT_DY));
  return (
    <>
      <defs>
        <linearGradient id={`vcc-pc-${pal.id}`} x1="0.15" y1="0" x2="0.55" y2="1">
          <stop offset="0" stopColor={pal.top} />
          <stop offset="0.45" stopColor={pal.mid} />
          <stop offset="1" stopColor={pal.bottom} />
        </linearGradient>
        <pattern id={texId} patternUnits="userSpaceOnUse" width={TEX} height={TEX} patternTransform={`translate(${-ox} ${-oy})`}>
          {texRef
            ? <use href={texRef} />
            : <image href={pal.tex} width={TEX} height={TEX} preserveAspectRatio="none" />}
        </pattern>
        {g.bodies.map((s, i) => (
          <clipPath key={i} id={`vcc-cl-${key}-${i}`}>{shapeEl(s, 0, { clipRule: 'evenodd' })}</clipPath>
        ))}
      </defs>
      {/* Soft contact shadow where the piece meets the board. */}
      <ellipse cx={22.5} cy={39.4} rx={13} ry={2.4} fill="#000" fillOpacity={0.13} />
      {/* Off-register tint: the silhouette in a light wash, a hair down and
          right of the line work. Several bodies keep a group opacity, so
          where they overlap the wash isn't laid twice. */}
      {tint.length === 1
        ? shapeEl(tint[0], 'tint', { fill: pal.tint, fillOpacity: 0.42 })
        : <g fill={pal.tint} opacity={0.42}>{tint.map((s, i) => shapeEl(s, i))}</g>}
      {/* Bodies in order — wash, watercolor, pooled edge, then the nib
          outline — so a later body covers an earlier one's line where they
          overlap (as Cburnett draws them). */}
      {g.bodies.map((s, i) => (
        <g key={i}>
          {shapeEl(s, 'f', { fill, fillRule: 'evenodd' })}
          {shapeEl(s, 't', { fill: `url(#${texId})`, fillRule: 'evenodd', fillOpacity: pal.texOpacity })}
          <g clipPath={`url(#vcc-cl-${key}-${i})`} fill="none" stroke={pal.pool} strokeLinejoin="round">
            {shapeEl(s, 'p1', { strokeWidth: 3.4, strokeOpacity: 0.16 })}
            {shapeEl(s, 'p2', { strokeWidth: 1.8, strokeOpacity: 0.22 })}
          </g>
          <g fill="none" stroke={pal.outline} strokeWidth={0.95} strokeLinecap="round" strokeLinejoin="round">
            {NIB.map(([dx, dy], j) => shapeEl(shiftShape(s, dx, dy), j))}
          </g>
        </g>
      ))}
      {g.strokes && inkPaths(g.strokes, pal.outline, 0.95)}
      {g.lines && inkPaths(g.lines, pal.detail, 0.7, 0.5)}
      {g.dots && <g fill={pal.dot}>{g.dots.map((s, i) => shapeEl(s, i))}</g>}
    </>
  );
}

const glyphBodies = new Map<string, ReactElement>();
const glyphSvgs = new Map<string, ReactElement>();

function drawGlyph(g: Glyph, pal: Palette, key: string, size: number): ReactElement {
  const cacheKey = `${key}@${size}`;
  const hit = glyphSvgs.get(cacheKey);
  if (hit) return hit;
  let body = glyphBodies.get(key);
  if (!body) {
    body = drawGlyphBody(g, pal, key);
    glyphBodies.set(key, body);
  }
  // Sizes follow the board's measured width, so a resize mints new ones;
  // drop the lot now and then rather than grow without bound.
  if (glyphSvgs.size > 400) glyphSvgs.clear();
  const el = (
    <svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="0 0 45 45" width={size} height={size} pointerEvents="none">
      {body}
    </svg>
  );
  glyphSvgs.set(cacheKey, el);
  return el;
}

type SpriteKey = PieceKey | 'nK';
const SPRITE_KEYS: SpriteKey[] = ['wP', 'wR', 'wN', 'wB', 'wQ', 'wK', 'bP', 'bR', 'bN', 'bB', 'bQ', 'bK', 'nK'];
const glyphOf = (key: SpriteKey): [Glyph, Palette] =>
  key === 'nK' ? [GLYPHS.K, PALETTES.neutral] : [GLYPHS[key[1] as keyof typeof GLYPHS], PALETTES[key[0] as 'w' | 'b']];

// ------------------------------------------------------------------
// Sprites: each piece kind as one standalone SVG image (see the header).
// ------------------------------------------------------------------

// React prop → SVG attribute, for the few the artwork uses that aren't
// spelled the same.
const ATTR_NAMES: Record<string, string> = {
  strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
  strokeOpacity: 'stroke-opacity', fillOpacity: 'fill-opacity', fillRule: 'fill-rule',
  clipRule: 'clip-rule', clipPath: 'clip-path', stopColor: 'stop-color', pointerEvents: 'pointer-events',
};
const escAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Serializes the artwork's element tree (plain SVG elements, fragments,
// arrays) — enough of renderToStaticMarkup for this file, without pulling
// react-dom/server into the app bundle.
function toMarkup(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(toMarkup).join('');
  if (typeof node === 'string' || typeof node === 'number') return escAttr(String(node));
  if (!isValidElement(node)) return '';
  const { children, ...rest } = node.props as Record<string, unknown> & { children?: ReactNode };
  if (node.type === Fragment || typeof node.type !== 'string') return toMarkup(children);
  let attrs = '';
  for (const [k, v] of Object.entries(rest)) {
    if (v == null || v === false) continue;
    attrs += ` ${ATTR_NAMES[k] ?? k}="${escAttr(String(v))}"`;
  }
  return `<${node.type}${attrs}>${toMarkup(children)}</${node.type}>`;
}

// All thirteen glyphs live in ONE sheet image, side by side every SHEET_STEP
// units: the browser builds a small document for every SVG image it loads,
// so one sheet costs a fraction of thirteen sprites to prepare. Each piece
// shows its cell of the sheet through a 45×45 viewport (the <svg> clips, as
// the inline drawing always did).
const SHEET_STEP = 50;
let sheetUrl: string | null = null;
const spriteListeners = new Set<() => void>();
// The preloaded sheet, kept alive so its decoded resource stays in the
// memory cache: an <image> pointing at a cached URL paints on its first frame.
const sheetHolder: HTMLImageElement[] = [];

async function toDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

// Yields to the first paint: the inline SVG draws the board until then.
const idleSlot = () => new Promise<void>((resolve) => {
  if ('requestIdleCallback' in window) requestIdleCallback(() => resolve(), { timeout: 1500 });
  else setTimeout(resolve, 50);
});

async function prepareSprites(): Promise<void> {
  await idleSlot();
  const [texW, texB] = await Promise.all([toDataUrl(washW), toDataUrl(washB)]);
  let cells = '';
  SPRITE_KEYS.forEach((key, i) => {
    const [g, pal] = glyphOf(key);
    const texRef = pal.id === 'b' ? '#vcc-tex-b' : '#vcc-tex-w';
    cells += `<svg x="${i * SHEET_STEP}" y="0" width="45" height="45" viewBox="0 0 45 45">${toMarkup(drawGlyphBody(g, pal, key, texRef))}</svg>`;
  });
  const tex = (id: string, href: string) =>
    `<image id="${id}" href="${href}" width="${TEX}" height="${TEX}" preserveAspectRatio="none"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SPRITE_KEYS.length * SHEET_STEP} 45">` +
    `<defs>${tex('vcc-tex-w', texW)}${tex('vcc-tex-b', texB)}</defs>${cells}</svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await idleSlot();
  const img = new Image();
  img.src = url;
  await img.decode();
  sheetHolder.push(img);
  sheetUrl = url;
  for (const l of spriteListeners) l();
}

// Starts with the module but yields to the first paint. On any failure the
// inline SVG simply stays in use.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
  prepareSprites().catch(() => {});
}

/** Subscribe to the sprites becoming ready (for useSyncExternalStore). */
export function subscribePieceSprites(cb: () => void): () => void {
  spriteListeners.add(cb);
  return () => spriteListeners.delete(cb);
}
export const pieceSpritesReady = (): boolean => sheetUrl !== null;

const spriteEls = new Map<string, ReactElement>();
function drawPiece(key: SpriteKey, size: number): ReactElement {
  if (!sheetUrl) {
    const [g, pal] = glyphOf(key);
    return drawGlyph(g, pal, key, size);
  }
  const cacheKey = `${key}@${size}`;
  const hit = spriteEls.get(cacheKey);
  if (hit) return hit;
  if (spriteEls.size > 400) spriteEls.clear();
  const i = SPRITE_KEYS.indexOf(key);
  const el = (
    <svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox={`${i * SHEET_STEP} 0 45 45`} width={size} height={size} pointerEvents="none">
      <image href={sheetUrl} width={SPRITE_KEYS.length * SHEET_STEP} height={45} />
    </svg>
  );
  spriteEls.set(cacheKey, el);
  return el;
}

export function renderPiece(key: PieceKey, size: number): ReactElement {
  return drawPiece(key, size);
}

// Neutral "no color" king — the Juggernaut. Same king geometry, stone-grey
// wash so it reads as belonging to neither side.
export function renderNeutralKing(size: number): ReactElement {
  return drawPiece('nK', size);
}

// Always the inline SVG — markup a caller can serialize (pieceSprites.ts).
export function renderPieceSvg(key: PieceKey | 'nK', size: number): ReactElement {
  const [g, pal] = glyphOf(key);
  return drawGlyph(g, pal, key, size);
}

// Map merge-engine piece letter → list of standard piece codes whose SVG
// glyphs we stack to depict the merged piece.
export function lettersToPieceKeys(letter: string): PieceKey[] {
  const isWhite = letter === letter.toUpperCase();
  const c: 'w' | 'b' = isWhite ? 'w' : 'b';
  const up = letter.toUpperCase();
  switch (up) {
    case 'P': return [`${c}P` as PieceKey];
    case 'K': return [`${c}K` as PieceKey];
    case 'S': return [`${c}K` as PieceKey];  // Slime big-king tile — king glyph
    case 'R': return [`${c}R` as PieceKey];
    case 'N': return [`${c}N` as PieceKey];
    case 'B': return [`${c}B` as PieceKey];
    case 'Q': return [`${c}Q` as PieceKey];
    case 'C': return [`${c}R` as PieceKey, `${c}N` as PieceKey];  // rook + knight
    case 'A': return [`${c}B` as PieceKey, `${c}N` as PieceKey];  // bishop + knight
    case 'Z': return [`${c}Q` as PieceKey, `${c}N` as PieceKey];  // queen + knight
    default:  return [];
  }
}

export type { PieceKey };
