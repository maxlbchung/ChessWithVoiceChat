// The two parts of the "Liquid glass" look that need script (everything else
// is plain CSS over baked bitmaps — see src/glass.css):
//
//  1. Glint: a soft highlight that follows the mouse across a control. One
//     passive listener writes three custom properties to the control under the
//     pointer, at most once a frame.
//  2. Lens: panes that float over moving content (LENS below) bend what is
//     behind their edges, like a thick slab. Done with an SVG displacement map
//     inside `backdrop-filter`, which only Chromium renders; elsewhere, and on
//     phones, those panes keep the plain blur from the stylesheet. A map
//     depends on the pane's size, so each pane gets its own filter, rebuilt
//     when it is resized.

const GLINT = '.primary-btn, .secondary-btn, .free-play-btn, .time-mode-btn, .free-play-select, .sandbox-palette-btn, .btn-primary, .btn-secondary';
const LENS = '.topbar, .custom-select-popover, .chat-emoji-popover';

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

// Displacement map for a w x h rounded pane: red/green hold how far to look
// sideways/down. Flat in the middle, steepest at the rim.
function lensMap(w: number, h: number, radius: number, bezel: number): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  const im = x.createImageData(w, h);
  const d = im.data;
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4;
      const cx = px + 0.5 - w / 2;
      const cy = py + 0.5 - h / 2;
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
      const t = Math.min(1, Math.max(0, 1 - inside / bezel));
      const k = t * t * 127;
      d[i] = 128 - nx * k;
      d[i + 1] = 128 - ny * k;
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

function startLenses(): void {
  const defs = make('svg', { class: 'glass-lenses', 'aria-hidden': 'true' });
  document.body.append(defs);
  const filters = new WeakMap<Element, SVGElement>();
  let n = 0;
  const fit = (el: HTMLElement) => {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (!w || !h) return;
    let f = filters.get(el);
    if (!f) {
      f = make('filter', { id: `lens-${++n}`, x: 0, y: 0, width: '100%', height: '100%', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
      filters.set(el, f);
      defs.append(f);
    }
    const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    f.replaceChildren(
      make('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 5, result: 'soft' }),
      make('feImage', { href: lensMap(w, h, radius, Math.min(26, h / 2)), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }),
      make('feDisplacementMap', { in: 'soft', in2: 'map', scale: 64, xChannelSelector: 'R', yChannelSelector: 'G' }),
    );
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
  // The masthead mounts with the app and menus are portalled to <body>, so
  // watching the top two levels is enough — never the whole tree, which the
  // board mutates on every move.
  const watch = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(adopt)));
  watch.observe(document.body, { childList: true });
  const root = document.getElementById('root');
  if (root) watch.observe(root, { childList: true });
}

let started = false;
export function startGlass(): void {
  if (started || !matchMedia('(any-pointer: fine)').matches) return;
  started = true;
  startGlint();
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  const chromium = brands?.some((b) => b.brand === 'Chromium');
  if (chromium && !matchMedia('(prefers-reduced-transparency: reduce)').matches) startLenses();
}
