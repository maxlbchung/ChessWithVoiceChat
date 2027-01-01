// The two parts of the "Liquid glass" look that need script (everything else
// is plain CSS over baked bitmaps — see src/glass.css):
//
//  1. Glint: a soft highlight that follows the mouse across a control. One
//     passive listener writes three custom properties to the control under the
//     pointer, at most once a frame.
//  2. Lenses: glass that bends what is behind it, done with an SVG
//     displacement map inside `backdrop-filter`. Panes (LENS below) get a map
//     computed for their own size, rebuilt when they are resized; pieces get a
//     baked one (`pieceLens`, used by MergeBoard), so the squares, marks and
//     pieces behind a piece are really refracted through it, live, while it
//     slides or is dragged. Only Chromium renders this, and phones skip it for
//     speed; elsewhere the same glass is see-through but doesn't bend.
//
// An ancestor with `filter`, `opacity` or a mask cuts a lens off from
// everything outside that ancestor (it becomes the "backdrop root"), so those
// go on the artwork beside a lens, never around it.

import { startGlassText } from './glassText';
import lensSheet from '../textures/glass/lens.webp';

const GLINT = '.primary-btn, .secondary-btn, .free-play-btn, .time-mode-btn, .free-play-select, .sandbox-palette-btn, .btn-primary, .btn-secondary';
const LENS = '.topbar, .custom-select-popover, .chat-emoji-popover, .modal, .free-play-header, .time-mode-box, .lobby-panel, ' +
  '.game-result-strip, .player-card, .game-meta, .moves-panel, .chat-panel, .settings-card, .profile-card, .history-table, ' +
  '.cash-shop, .mine-panel, .setup-tray, .hero-panel, .sandbox-controls, .sandbox-palette, .sandbox-tips-card, .review-import-card, ' +
  '.play-row > button, .party-panel, .party-mode-card, .news, .btn-primary, .btn-secondary';
// Past this many pixels a map costs more to build than its rim is worth.
const MAX_AREA = 1_400_000;

const fine = () => matchMedia('(any-pointer: fine)').matches;
let lensOk: boolean | null = null;
function canLens(): boolean {
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  return (lensOk ??= fine() && !!brands?.some((b) => b.brand === 'Chromium') && !matchMedia('(prefers-reduced-transparency: reduce)').matches);
}

function startGlint(): void {
  let lit: HTMLElement | null = null;
  let raf = 0;
  let last: PointerEvent | null = null;
  const apply = () => {
    raf = 0;
    const e = last!;
    const el = (e.target as Element | null)?.closest?.<HTMLElement>(GLINT) ?? null;
    if (lit && lit !== el) lit.style.removeProperty('--la');
    lit = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--lx', `${Math.round(e.clientX - r.left)}px`);
    el.style.setProperty('--ly', `${Math.round(e.clientY - r.top)}px`);
    el.style.setProperty('--la', '0.5');
  };
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    last = e;
    raf ||= requestAnimationFrame(apply);
  }, { passive: true });
}

// Displacement map for a w x h rounded pane, for a feDisplacementMap of
// `scale`: red/green hold how far to look sideways/down. Flat in the middle
// and curving steeply at the rim, which reaches
// `reach` px inward.
function lensMap(w: number, h: number, o: { radius: number; bezel: number; reach: number; scale: number; res?: number }): string {
  const { radius, bezel } = o;
  const code = (px: number) => 128 - Math.max(-127, Math.min(127, (px / (o.scale / 2)) * 127));
  // `res` = map pixels per CSS pixel. 1 is plenty for a smooth backdrop; text
  // needs the screen's own resolution or its edges come out stepped.
  const res = o.res ?? 1;
  const W = Math.round(w * res);
  const H = Math.round(h * res);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const im = x.createImageData(W, H);
  const d = im.data;
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = (py * W + px) * 4;
      const cx = (px + 0.5) / res - w / 2;
      const cy = (py + 0.5) / res - h / 2;
      const qx = Math.abs(cx) - (w / 2 - radius);
      const qy = Math.abs(cy) - (h / 2 - radius);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const len = Math.hypot(ox, oy);
      const inside = radius - len - Math.min(Math.max(qx, qy), 0);
      let nx = 0;
      let ny = 0;
      if (len > 0) { nx = (ox / len) * Math.sign(cx); ny = (oy / len) * Math.sign(cy); }
      else if (qx > qy) nx = Math.sign(cx);
      else ny = Math.sign(cy);
      // Slope of a rounded rim: gentle, then steep right at the edge.
      const t = Math.min(1, Math.max(0, 1 - inside / bezel));
      const k = (1 - Math.sqrt(1 - t * t * 0.98)) * o.reach;
      d[i] = code(nx * k);
      d[i + 1] = code(ny * k);
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  x.putImageData(im, 0, 0);
  return c.toDataURL();
}

const NS = 'http://www.w3.org/2000/svg';
function make(tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

let defs: SVGElement | null = null;
function lensDefs(): SVGElement {
  if (!defs) {
    defs = make('svg', { class: 'glass-lenses', 'aria-hidden': 'true' });
    document.body.append(defs);
  }
  return defs;
}
const newFilter = (id: string) =>
  make('filter', { id, x: 0, y: 0, width: '100%', height: '100%', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });

// ── Pieces ──
// One filter per piece kind and size. Until the baked maps are decoded a
// filter holds a no-op, then it is filled in place.
const KINDS = 'PRNBQKO'; // O = a plain sphere (bubbles, the Hollow Purple orb)
let pieceMaps: Promise<string[]> | null = null;
function loadPieceMaps(): Promise<string[]> {
  return (pieceMaps ??= (async () => {
    const img = new Image();
    img.src = lensSheet;
    await img.decode();
    const s = img.naturalHeight / 2;
    return Array.from({ length: KINDS.length * 2 }, (_, n) => {
      const i = n % KINDS.length;
      const row = n < KINDS.length ? 0 : s;
      const c = document.createElement('canvas');
      c.width = c.height = s;
      c.getContext('2d')!.drawImage(img, i * s, row, s, s, 0, 0, s, s);
      return c.toDataURL();
    });
  })());
}
const pieceFilters = new Map<string, SVGElement>();
/** `backdrop-filter` value that refracts through piece `kind` at `size` px, or undefined where
 *  unsupported. `inHand`: the lifted piece, a magnifying glass over the board. */
export function pieceLens(kind: string, size: number, inHand = false): string | undefined {
  if (!canLens()) return undefined;
  const px = Math.round(size);
  const id = `piece-lens-${kind}-${px}${inHand ? '-hand' : ''}`;
  if (!pieceFilters.has(id)) {
    // Sizes follow the board's width; don't keep every one a resize passes through.
    if (pieceFilters.size > 60) { pieceFilters.forEach((f) => f.remove()); pieceFilters.clear(); }
    const f = newFilter(id);
    f.append(make('feOffset', { dx: 0, dy: 0 }));
    lensDefs().append(f);
    pieceFilters.set(id, f);
    loadPieceMaps().then((maps) => f.replaceChildren(
      make('feImage', { href: maps[KINDS.indexOf(kind) + (inHand ? KINDS.length : 0)], x: 0, y: 0, width: px, height: px, preserveAspectRatio: 'none', result: 'map' }),
      // ~0.8 of a square of reach at the rim: the neighbouring squares wrap
      // into the glass, as in a solid ball.
      make('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: Math.round(px * (inHand ? 0.62 : 1.6)), xChannelSelector: 'R', yChannelSelector: 'G', result: 'bent' }),
      // Keep it inside the silhouette (the map's blue channel). Outside, "straight
      // through" is half of 255, which 8 bits can't hold: the whole square would
      // sit a fraction of a pixel off.
      make('feColorMatrix', { in: 'map', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'shape' }),
      make('feComposite', { in: 'bent', in2: 'shape', operator: 'in' }),
    )).catch(() => {});
  }
  return `url(#${id})`;
}

// ── Panes ──
// Cards sit over the still, pale backdrop, so one pass is enough. Panes that float
// over content get the color fringe of a thick edge too: the map applied three
// times at slightly different strengths, one color channel each. That costs
// three times as much, and over plain white nobody could see it.
const CHANNELS = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
function startLenses(): void {
  const filters = new WeakMap<Element, SVGElement>();
  let n = 0;
  const fit = (el: HTMLElement) => {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (!w || !h) return;
    if (w * h > MAX_AREA) { el.style.removeProperty('backdrop-filter'); return; }
    let f = filters.get(el);
    if (!f) {
      f = newFilter(`lens-${++n}`);
      filters.set(el, f);
      lensDefs().append(f);
    }
    const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    // Reaching past the far side would sample outside the filter: keep within.
    const reach = Math.min(130, h * 0.42);
    const scale = Math.round(reach * 2.1);
    const floats = el.matches('.topbar, .custom-select-popover, .chat-emoji-popover, .modal');
    const map = make('feImage', { href: lensMap(w, h, { radius, bezel: Math.min(30, h / 2), reach, scale }), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' });
    if (floats) {
      f.replaceChildren(
        make('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 2.5, result: 'soft' }),
        map,
        ...CHANNELS.flatMap(([r, g, b], i) => [
          make('feDisplacementMap', { in: 'soft', in2: 'map', scale: scale * (1 + (i - 1) * 0.05), xChannelSelector: 'R', yChannelSelector: 'G', result: `d${i}` }),
          make('feColorMatrix', { in: `d${i}`, values: `${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`, result: `c${i}` }),
        ]),
        make('feBlend', { in: 'c0', in2: 'c1', mode: 'screen', result: 'c01' }),
        make('feBlend', { in: 'c01', in2: 'c2', mode: 'screen' }),
      );
    } else {
      // One pass, no blur: a card is refiltered whenever something moves over it.
      f.replaceChildren(
        map,
        make('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G' }),
      );
    }
    el.style.setProperty('backdrop-filter', `url(#${f.id}) saturate(1.5)`);
  };
  const sizes = new ResizeObserver((es) => {
    for (const e of es) {
      const el = e.target as HTMLElement;
      if (el.isConnected) fit(el);
      else { sizes.unobserve(el); filters.get(el)?.remove(); filters.delete(el); }
    }
  });
  const adopt = (node: Node) => {
    if (!(node instanceof HTMLElement)) return;
    if (node.matches(LENS)) sizes.observe(node);
    node.querySelectorAll<HTMLElement>(LENS).forEach((el) => sizes.observe(el));
  };
  adopt(document.body);
  const watch = new MutationObserver((ms) => ms.forEach((m) => {
    // The board rewrites itself on every move and never holds a pane.
    if ((m.target as Element).closest('.merge-board')) return;
    m.addedNodes.forEach(adopt);
  }));
  watch.observe(document.body, { childList: true, subtree: true });
}

// ── The liquid lens ──
// One drop of glass that glides to whatever control the mouse is on and sits
// over it, bending its edges. The label's swelling is a plain CSS scale
// ("Under the lens" in styles.css): enlarging text with a map steps its edges. A single fixed element on
// <body>: outside every pane, so it refracts the finished page beneath it.
const HOVER = '.topnav a, .time-mode-section-header, .custom-select-option, .primary-btn, .secondary-btn, .free-play-btn, .time-mode-btn, ' +
  '.free-play-select, .voice-btn, .sandbox-palette-btn, .cash-shop-item, .setup-tray-piece, .hb-pick, .btn-primary, .btn-secondary';
function startLiquid(): void {
  const el = document.createElement('div');
  el.className = 'liquid-lens';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  const f = newFilter('liquid-lens');
  lensDefs().append(f);
  let on: HTMLElement | null = null;
  let size = '';
  let where = '';
  let settle = 0;
  const hide = () => {
    clearTimeout(leaving);
    leaving = 0;
    if (!on) return;
    on = null;
    el.classList.remove('on', 'down');
  };
  // Crossing the gap to the next button leaves every control for a moment.
  // Wait it out, so the drop glides over instead of vanishing and reappearing.
  let leaving = 0;
  const leave = () => { if (on) leaving ||= window.setTimeout(hide, 220); };
  const cover = (t: HTMLElement) => {
    clearTimeout(leaving);
    leaving = 0;
    const r = t.getBoundingClientRect();
    where = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}`;
    // The drop is larger than what it covers, so its bent edge never lies on
    // the label: more so in a menu, whose labels start close to the edge.
    const option = t.matches('.custom-select-option');
    const row = option || t.matches('.time-mode-section-header');
    const grow = option ? 7 : row ? 2 : 5;
    const growY = option ? 3 : grow;
    const w = Math.round(r.width + grow * 2);
    const h = Math.round(r.height + growY * 2);
    if (w < 8 || h < 8) return hide();
    const style = getComputedStyle(t);
    const radius = row ? Math.min(20, h / 2) : Math.min((parseFloat(style.borderTopLeftRadius) || 0) + grow, w / 2, h / 2);
    const key = `${w}x${h}x${radius}`;
    if (key !== size) {
      size = key;
      const bezel = row ? 9 : Math.min(13, h * 0.3);
      const reach = bezel * 0.9;
      const scale = Math.ceil(reach * 2.1);
      f.replaceChildren(
        make('feImage', { href: lensMap(w, h, { radius, bezel, reach, scale, res: Math.min(3, devicePixelRatio * 1.5) }), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }),
        make('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G' }),
      );
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.borderRadius = `${radius}px`;
    }
    // Appear in place the first time; glide from one control to the next.
    el.classList.toggle('glide', !!on);
    el.style.translate = `${Math.round(r.left - grow)}px ${Math.round(r.top - growY)}px`;
    on = t;
    el.classList.add('on');
    // A page's entrance can carry the control out from under it.
    clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (!on) return;
      if (!on.isConnected) return hide();
      const now = on.getBoundingClientRect();
      if (Math.abs(now.top - r.top) > 1 || Math.abs(now.left - r.left) > 1) cover(on);
    }, 260);
  };
  window.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const t = (e.target as Element | null)?.closest?.<HTMLElement>(HOVER) ?? null;
    if (t && t === on) { clearTimeout(leaving); leaving = 0; return; }
    if (!t || (t as HTMLButtonElement).disabled) leave();
    else cover(t);
  }, { passive: true });
  // What it covers can move under a still pointer (a page's entrance, a list
  // opening): follow it.
  let raf = 0;
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !on) return;
    raf ||= requestAnimationFrame(() => {
      raf = 0;
      if (!on) return;
      if (!on.isConnected) return hide();
      const r = on.getBoundingClientRect();
      const at = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}`;
      if (at !== where) cover(on);
    });
  }, { passive: true });
  window.addEventListener('pointerdown', () => el.classList.add('down'), { passive: true });
  window.addEventListener('pointerup', () => {
    el.classList.remove('down');
    // The click may have moved, resized or removed what it covers.
    for (const ms of [60, 320]) setTimeout(() => { if (on) { if (on.isConnected) cover(on); else hide(); } }, ms);
  }, { passive: true });
  window.addEventListener('scroll', hide, { passive: true, capture: true });
  window.addEventListener('resize', hide, { passive: true });
  document.documentElement.addEventListener('pointerleave', hide);
}

// The landing page's board leans toward the pointer, its pieces floating in
// front at their own depths (--tx / --ty, used by landing.css).
function startTilt(board: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let raf = 0;
  let e: PointerEvent;
  window.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'mouse') return;
    e = ev;
    raf ||= requestAnimationFrame(() => {
      raf = 0;
      board.style.setProperty('--tx', (e.clientX / innerWidth - 0.5).toFixed(3));
      board.style.setProperty('--ty', (e.clientY / innerHeight - 0.5).toFixed(3));
    });
  }, { passive: true });
}

let started = false;
export function startGlass(): void {
  if (started) return;
  started = true;
  startGlassText();
  if (!fine()) return;
  startGlint();
  const tilt = document.querySelector<HTMLElement>('.hero-board');
  if (tilt) startTilt(tilt);
  if (!canLens()) return;
  startLenses();
  startLiquid();
  // The landing's pieces are plain markup: give each its lens here.
  document.querySelectorAll<HTMLElement>('.glyph[data-kind]').forEach((el) => {
    el.style.setProperty('backdrop-filter', pieceLens(el.dataset.kind!, el.offsetWidth) ?? '');
  });
}
