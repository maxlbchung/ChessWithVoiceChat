// UI and board sound effects — synthesised via Web Audio, no files.
//
// "Liquid glass": every cue is played on the same small instrument, so the app
// sounds like one object. Five voices:
//   glass   a struck glass body — inharmonic partials, each dying faster the
//           higher it is, with a softened attack (nothing clicks)
//   drop    a water droplet — a sine whose pitch bends up as the bubble closes
//   air     a breath of filtered noise with a rounded swell
//   sub     weight, felt more than heard
//   pad     a slow chord that blooms and recedes
// All pitched cues are drawn from one scale (D major pentatonic, `N` below), so
// cues that overlap in play stay consonant. Everything passes through a short
// synthetic room and a soft limiter (see getMix).
//
// Each cue is a builder `(dest, t) => void` that schedules its graph on any
// context, which is what lets the same graph be rendered offline and reversed
// for history scrubbing. Times marked SYNC are matched to an animation or to
// another cue; keep them when retuning.

let ctx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!ctx) {
    const Ctor = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// The shared synthesis context. Exposed so the video editor can decode its
// music into the SAME context and tap the master bus — letting it mux SFX +
// music into a single captured stream during export.
export function audioContext(): AudioContext {
  return getCtx();
}

// Tap the master bus into an extra destination (e.g. a MediaStreamDestination
// for video export). Additive — the normal speaker output stays connected.
export function connectCapture(node: AudioNode): void {
  getMaster().connect(node);
}
export function disconnectCapture(node: AudioNode): void {
  try {
    getMaster().disconnect(node);
  } catch {
    /* wasn't connected */
  }
}

// Master gain — the last node before the speakers, so the settings volume
// slider attenuates everything, reverb included.
let master: GainNode | null = null;
let pendingMasterVolume = 1;
function getMaster(): GainNode {
  if (!master) {
    const ac = getCtx();
    const g = ac.createGain();
    g.gain.value = pendingMasterVolume;
    g.connect(ac.destination);
    master = g;
  }
  return master;
}
export function setMasterVolume(v: number) {
  const clamped = Math.max(0, Math.min(1, v));
  pendingMasterVolume = clamped;
  if (!master) return;
  const ac = getCtx();
  const now = ac.currentTime;
  try {
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(clamped, now + 0.04);
  } catch {
    master.gain.value = clamped;
  }
}

// A small bright room: decorrelated noise per channel, decaying over ROOM_SEC
// and darkening as it goes (a one-pole lowpass whose corner falls), with a
// gentle onset so it never slaps.
const ROOM_SEC = 1.5;
function roomImpulse(ac: BaseAudioContext): AudioBuffer {
  const n = Math.floor(ROOM_SEC * ac.sampleRate);
  const buf = ac.createBuffer(2, n, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const x = i / n;
      lp += (Math.random() * 2 - 1 - lp) * (0.5 * (1 - x) ** 2 + 0.04);
      d[i] = lp * Math.min(1, i / (0.012 * ac.sampleRate)) * Math.exp(-6.2 * x);
    }
  }
  return buf;
}

// Transparent below 0.6, then bends smoothly toward 0.96 — stacked cues can't
// clip. (Not a DynamicsCompressor: that adds make-up gain and a lookahead
// delay to every sound.)
function limiterCurve(): Float32Array<ArrayBuffer> {
  const n = 4097;
  const range = 4; // input swing covered, set by the gain in front
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * range;
    const a = Math.abs(x);
    out[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.36 * Math.tanh((a - 0.6) / 0.36));
  }
  return out;
}

// Where every sound goes in: mix -> (dry + room) -> limiter -> master.
let mix: GainNode | null = null;
function getMix(): GainNode {
  if (!mix) {
    const ac = getCtx();
    mix = ac.createGain();
    const pre = ac.createGain();
    pre.gain.value = 1 / 4;
    const lim = ac.createWaveShaper();
    lim.curve = limiterCurve();
    // Only the highs feed the room; low end stays dry and tight.
    const hp = ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 260;
    const room = ac.createConvolver();
    room.buffer = roomImpulse(ac);
    const wet = ac.createGain();
    wet.gain.value = 0.3;
    mix.connect(pre);
    mix.connect(hp).connect(room).connect(wet).connect(pre);
    pre.connect(lim).connect(getMaster());
  }
  return mix;
}

// Chess SFX share a separate bus that we can fade to silence on scrub events
// so rapid arrow-key scrubbing doesn't stack overlapping move/capture/check
// sounds on top of each other. ensureChessBus() always returns a valid bus.
let chessBus: GainNode | null = null;
function ensureChessBus(): GainNode {
  if (!chessBus) {
    const g = getCtx().createGain();
    g.gain.value = 1;
    g.connect(getMix());
    chessBus = g;
  }
  return chessBus;
}

// Cut off any in-flight chess SFX. Fades the current bus to 0 over ~12ms
// (avoids a click) and detaches it; the next play creates a fresh bus.
// Sound graphs scheduled on the old bus keep their schedule but play into
// the muted node, so they self-stop without being heard.
export function cutoffChessSfx() {
  if (!chessBus) return;
  const ac = getCtx();
  const now = ac.currentTime;
  const old = chessBus;
  try {
    old.gain.cancelScheduledValues(now);
    old.gain.setValueAtTime(old.gain.value, now);
    old.gain.linearRampToValueAtTime(0, now + 0.012);
  } catch {}
  setTimeout(() => { try { old.disconnect(); } catch {} }, 250);
  chessBus = null;
}

// ── Voices ────────────────────────────────────────────────────────────────

type Builder = (dest: AudioNode, t: number) => void;

// D major pentatonic, by octave.
const N = {
  D3: 146.83, E3: 164.81, Fs3: 185, A3: 220, B3: 246.94,
  D4: 293.66, E4: 329.63, Fs4: 369.99, A4: 440, B4: 493.88,
  D5: 587.33, E5: 659.26, Fs5: 739.99, A5: 880, B5: 987.77,
  D6: 1174.66, E6: 1318.51, Fs6: 1479.98, A6: 1760, B6: 1975.53,
  D7: 2349.32, Fs7: 2959.96, A7: 3520,
} as const;
const SPARKLE = [N.D6, N.E6, N.Fs6, N.A6, N.B6, N.D7, N.Fs7, N.A7];

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];
// A random detune of up to ±`st` semitones, so repeats never sound stamped.
const humanize = (st: number) => Math.pow(2, rand(-st, st) / 12);

// Route a node to dest at a stereo position (-1..1).
function place(node: AudioNode, dest: AudioNode, pan = 0): void {
  if (!pan) { node.connect(dest); return; }
  const p = dest.context.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  node.connect(p).connect(dest);
}

// One sine/triangle partial: smooth rise, exponential fall, optional glide.
function tone(dest: AudioNode, t: number, o: {
  f: number; to?: number; glide?: number; dur: number; peak: number;
  attack?: number; type?: OscillatorType; lp?: number; pan?: number;
}): void {
  const ac = dest.context;
  const attack = o.attack ?? 0.004;
  const osc = ac.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.f, t);
  if (o.to != null) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide ?? o.dur));
  const g = ac.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(o.peak, t + attack);
  g.gain.setTargetAtTime(0, t + attack, Math.max(0.005, (o.dur - attack) / 5));
  let out: AudioNode = osc.connect(g);
  if (o.lp != null) {
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = o.lp;
    lp.Q.value = 0.5;
    out = out.connect(lp);
  }
  place(out, dest, o.pan);
  osc.start(t);
  osc.stop(t + o.dur * 1.3 + 0.03);
}

// Struck glass. `dur` is the fundamental's ring; `bright` scales the upper
// partials (0 = a felt mallet, 1 = a fingernail).
const GLASS_PARTIALS: ReadonlyArray<readonly [number, number, number]> = [
  // ratio, level, share of the ring
  [1, 1, 1],
  [1.0035, 0.35, 0.9], // a slow beat against the fundamental: shimmer
  [2.74, 0.34, 0.5],
  [5.36, 0.15, 0.27],
  [8.9, 0.06, 0.14],
];
function glass(dest: AudioNode, t: number, f: number, o: { peak: number; dur: number; bright?: number; attack?: number; pan?: number }): void {
  const bright = o.bright ?? 0.6;
  for (const [ratio, level, ring] of GLASS_PARTIALS) {
    const hz = f * ratio;
    if (hz > 15000) continue;
    const upper = ratio > 2;
    tone(dest, t, { f: hz, dur: o.dur * ring, peak: o.peak * level * (upper ? bright : 1), attack: o.attack ?? 0.0035, pan: o.pan });
  }
}

// A droplet: the pitch rises as the bubble closes, over a soft body.
function drop(dest: AudioNode, t: number, f: number, o: { peak: number; dur?: number; rise?: number; pan?: number }): void {
  const dur = o.dur ?? 0.13;
  tone(dest, t, { f, to: f * (o.rise ?? 1.7), glide: dur * 0.7, dur, peak: o.peak, attack: 0.005, pan: o.pan });
  tone(dest, t, { f: f * 2.01, to: f * 2.01 * (o.rise ?? 1.7), glide: dur * 0.5, dur: dur * 0.5, peak: o.peak * 0.18, attack: 0.004, pan: o.pan });
}

// Breath: band-passed noise, swelling to `at` (0..1 of its length) and away
// on rounded curves, its centre sweeping from -> to.
function air(dest: AudioNode, t: number, o: { dur: number; from: number; to: number; peak: number; q?: number; at?: number; lowpass?: boolean; pan?: number }): void {
  const ac = dest.context;
  const len = Math.max(1, Math.floor((o.dur + 0.02) * ac.sampleRate));
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  // Softened noise: white through a gentle one-pole, so there's no hiss.
  let lp = 0;
  for (let i = 0; i < len; i++) { lp += (Math.random() * 2 - 1 - lp) * 0.55; d[i] = lp * 1.5; }
  const src = ac.createBufferSource();
  src.buffer = buf;
  const bp = ac.createBiquadFilter();
  bp.type = o.lowpass ? 'lowpass' : 'bandpass';
  bp.Q.value = o.q ?? 0.9;
  bp.frequency.setValueAtTime(o.from, t);
  bp.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
  const at = o.at ?? 0.35;
  const curve = new Float32Array(64);
  for (let i = 0; i < 64; i++) {
    const x = i / 63;
    const y = x < at ? x / at : 1 - (x - at) / (1 - at);
    curve[i] = o.peak * (0.5 - 0.5 * Math.cos(Math.PI * y)) ** 1.3;
  }
  const g = ac.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.setValueCurveAtTime(curve, t, o.dur);
  place(src.connect(bp).connect(g), dest, o.pan);
  src.start(t);
  src.stop(t + o.dur + 0.01);
}

const sub = (dest: AudioNode, t: number, from: number, to: number, dur: number, peak: number, attack = 0.008) =>
  tone(dest, t, { f: from, to, dur, peak, attack });

// A chord that blooms and recedes: two detuned voices a side per note.
function pad(dest: AudioNode, t: number, notes: readonly number[], o: { attack: number; dur: number; peak: number; lp?: number }): void {
  notes.forEach((f, i) => {
    for (const s of [-1, 1]) {
      tone(dest, t, { f: f * Math.pow(2, (s * 5) / 1200), dur: o.dur, peak: o.peak / notes.length, attack: o.attack, type: 'triangle', lp: o.lp ?? 1600, pan: s * (0.25 + i * 0.12) });
    }
  });
}

// `n` chimes scattered over `span` seconds from t, panned across the field.
function sparkle(dest: AudioNode, t: number, n: number, span: number, peak: number, notes: readonly number[] = SPARKLE, dur = 0.35): void {
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 0 : i / (n - 1);
    glass(dest, t + span * x + rand(0, span / n / 2), pick(notes), { peak: peak * (1 - x * 0.55) * rand(0.7, 1), dur: dur * rand(0.7, 1.2), bright: 0.3, pan: rand(-0.7, 0.7) });
  }
}

// Low ground-shake: sub sines whose level rocks at `hz`, over a soft bed.
function rumble(dest: AudioNode, t: number, o: { dur: number; peak: number; from: number; to: number; hz: number }): void {
  const ac = dest.context;
  const g = ac.createGain();
  g.gain.value = 0.82;
  const lfo = ac.createOscillator();
  lfo.frequency.value = o.hz;
  const depth = ac.createGain();
  depth.gain.value = 0.18;
  lfo.connect(depth).connect(g.gain);
  g.connect(dest);
  lfo.start(t);
  lfo.stop(t + o.dur * 1.3);
  sub(g, t, o.from, o.to, o.dur, o.peak, 0.045);
  sub(g, t, o.from * 1.5, o.to * 1.5, o.dur * 0.7, o.peak * 0.45, 0.035);
  air(g, t, { dur: o.dur, from: 420, to: 70, peak: o.peak * 0.9, q: 0.5, at: 0.1, lowpass: true });
}

const onBoard = (b: Builder) => () => b(ensureChessBus(), getCtx().currentTime);
const onUi = (b: Builder) => () => b(getMix(), getCtx().currentTime);

// --- Reversed playback ---------------------------------------------------
// Render a builder offline, reverse the PCM, and play it through the chess
// bus. Per-type tokens cancel earlier in-flight renders of the same type so
// rapid arrow scrubbing doesn't end up playing 5 staggered move sounds.
const reverseTokens = { move: 0, capture: 0, check: 0 };

async function playReversed(
  kind: 'move' | 'capture' | 'check',
  builder: Builder,
  durSec: number,
) {
  reverseTokens[kind] += 1;
  const myToken = reverseTokens[kind];
  const ac = getCtx();
  const frames = Math.ceil(durSec * ac.sampleRate);
  const offline = new OfflineAudioContext(1, frames, ac.sampleRate);
  builder(offline.destination, 0);
  const rendered = await offline.startRendering();
  if (myToken !== reverseTokens[kind]) return; // a newer scrub superseded us
  const data = rendered.getChannelData(0);
  // The render is cut off at durSec; fade its end (the reversed start) in.
  const fade = Math.floor(0.012 * ac.sampleRate);
  for (let i = 0; i < fade; i++) data[frames - 1 - i] *= i / fade;
  data.reverse();
  const src = ac.createBufferSource();
  src.buffer = rendered;
  src.connect(ensureChessBus());
  src.start();
}

// ── Board ─────────────────────────────────────────────────────────────────

// Move — a glass piece set down on a glass board: a muted knock with a little
// pitch in it, and barely any ring. Played constantly, so it stays quiet.
const MOVE_DUR_SEC = 0.17;
const buildMove: Builder = (d, t) => {
  const k = humanize(1.2);
  sub(d, t, 210 * k, 130 * k, 0.1, 0.19, 0.003);
  glass(d, t, N.D5 * k, { peak: 0.11, dur: 0.13, bright: 0.7, attack: 0.002 });
  air(d, t, { dur: 0.035, from: 2600, to: 1500, peak: 0.12, at: 0.12 });
};
export const playMove = onBoard(buildMove);
export const playMoveReversed = () => playReversed('move', buildMove, MOVE_DUR_SEC);

// Capture — two pieces meet: a heavier knock, a bright clink a fifth up, and
// one droplet falling away.
const CAPTURE_DUR_SEC = 0.46;
const buildCapture: Builder = (d, t) => {
  const k = humanize(0.8);
  sub(d, t, 150 * k, 52 * k, 0.28, 0.55, 0.003);
  glass(d, t, N.A4 * k, { peak: 0.24, dur: 0.3, bright: 0.9, attack: 0.002, pan: -0.12 });
  glass(d, t + 0.028, N.E6 * k, { peak: 0.1, dur: 0.38, bright: 0.5, pan: 0.2 });
  air(d, t, { dur: 0.07, from: 3200, to: 900, peak: 0.3, at: 0.1 });
  drop(d, t + 0.11, 520 * k, { peak: 0.09, pan: 0.3 });
};
export const playCapture = onBoard(buildCapture);
export const playCaptureReversed = () => playReversed('capture', buildCapture, CAPTURE_DUR_SEC);

// Check — one clear bell with its upper fifth leaning on it. Alert, not alarm.
const CHECK_DUR_SEC = 0.5;
const buildCheck: Builder = (d, t) => {
  glass(d, t, N.A5, { peak: 0.24, dur: 0.5, bright: 0.45 });
  glass(d, t + 0.075, N.E6, { peak: 0.17, dur: 0.6, bright: 0.35, pan: 0.15 });
  tone(d, t, { f: N.A3, dur: 0.35, peak: 0.16, attack: 0.01 });
};
export const playCheck = onBoard(buildCheck);
export const playCheckReversed = () => playReversed('check', buildCheck, CHECK_DUR_SEC);

// Win — a glass arpeggio climbing into a held, blooming chord.
export const playWin = onUi((d, t) => {
  [N.D5, N.Fs5, N.A5, N.D6, N.Fs6].forEach((f, i) => {
    glass(d, t + i * 0.085, f, { peak: 0.2, dur: 0.7 + i * 0.16, bright: 0.45, pan: (i - 2) * 0.22 });
  });
  pad(d, t + 0.3, [N.D4, N.A4, N.Fs5], { attack: 0.22, dur: 1.5, peak: 0.3 });
  sparkle(d, t + 0.5, 5, 0.5, 0.05);
  sub(d, t + 0.34, N.D3 / 2, N.D3 / 2, 1, 0.2, 0.06);
});

// Flip board — the slab turning over: a breath that crosses the field.
export const playFlip = onUi((d, t) => {
  air(d, t, { dur: 0.17, from: 500, to: 2400, peak: 0.26, at: 0.55, pan: -0.5 });
  air(d, t + 0.09, { dur: 0.17, from: 2400, to: 700, peak: 0.22, at: 0.4, pan: 0.5 });
  glass(d, t + 0.02, N.A4, { peak: 0.1, dur: 0.22, bright: 0.2, attack: 0.02, pan: -0.3 });
  glass(d, t + 0.14, N.D5, { peak: 0.13, dur: 0.3, bright: 0.3, pan: 0.3 });
});

// Reset board — three notes settling back down onto a soft landing.
export const playReset = onBoard((d, t) => {
  air(d, t, { dur: 0.22, from: 2200, to: 420, peak: 0.24, at: 0.25 });
  [N.A5, N.Fs5, N.D5].forEach((f, i) => glass(d, t + i * 0.055, f, { peak: 0.12, dur: 0.26, bright: 0.3, pan: 0.3 - i * 0.3 }));
  sub(d, t + 0.16, 190, 110, 0.14, 0.28);
});

// Castling — king, then rook, a fourth apart.
export const playCastle = onBoard((d, t) => {
  const k = humanize(0.5);
  const tap = (at: number, f: number, pan: number) => {
    sub(d, at, 210 * k, 130 * k, 0.1, 0.2, 0.003);
    glass(d, at, f * k, { peak: 0.12, dur: 0.16, bright: 0.7, attack: 0.002, pan });
  };
  tap(t, N.D5, -0.2);
  tap(t + 0.13, N.A5 * 0.75, 0.2);
});

// Push (chess 2.0) — glass sliding on glass, then the pushed piece settling.
export const playPush = onBoard((d, t) => {
  air(d, t, { dur: 0.24, from: 1500, to: 480, peak: 0.34, at: 0.3, q: 1.2, pan: -0.15 });
  tone(d, t, { f: 210, to: 128, dur: 0.26, peak: 0.24, attack: 0.03 });
  sub(d, t + 0.18, 150, 78, 0.14, 0.38, 0.004); // SYNC: the slide lands
  glass(d, t + 0.18, N.A4, { peak: 0.13, dur: 0.18, bright: 0.6, pan: 0.15 });
});

// Merge — two drops run together and become one note.
export const playMerge = onBoard((d, t) => {
  tone(d, t, { f: N.A4, to: N.D5, glide: 0.2, dur: 0.34, peak: 0.16, attack: 0.02, pan: -0.5 });
  tone(d, t, { f: N.Fs5, to: N.D5, glide: 0.2, dur: 0.34, peak: 0.14, attack: 0.02, pan: 0.5 });
  drop(d, t + 0.16, 420, { peak: 0.16, dur: 0.16 });
  glass(d, t + 0.21, N.D6, { peak: 0.19, dur: 0.6, bright: 0.45 });
  glass(d, t + 0.23, N.A5, { peak: 0.12, dur: 0.5, bright: 0.3 });
  sub(d, t + 0.2, 150, 73, 0.26, 0.26);
});

// Buy (cash variant shop pick) — two crystal notes, the second the brighter.
export const playBuy = onUi((d, t) => {
  glass(d, t, N.A6, { peak: 0.15, dur: 0.3, bright: 0.3, pan: -0.15 });
  glass(d, t + 0.065, N.D7, { peak: 0.15, dur: 0.45, bright: 0.25, pan: 0.15 });
  glass(d, t + 0.065, N.D5, { peak: 0.09, dur: 0.35, bright: 0.2 });
});

// Place (dropping a bought piece on the board) — a weighty set-down with a
// small rising shimmer: summoned into being.
export const playPlace = onBoard((d, t) => {
  buildMove(d, t);
  sub(d, t, 130, 62, 0.22, 0.3, 0.004);
  [N.D6, N.Fs6, N.A6].forEach((f, i) => glass(d, t + 0.03 + i * 0.045, f, { peak: 0.1 - i * 0.02, dur: 0.34, bright: 0.25, pan: (i - 1) * 0.35 }));
});

// Cash-in (a pawn converts to gold) — a handful of glass beads pouring out
// over a warm held note.
export const playCashIn = onBoard((d, t) => {
  pad(d, t, [N.D4, N.Fs4, N.A4], { attack: 0.05, dur: 0.8, peak: 0.26 });
  sparkle(d, t, 9, 0.38, 0.13, [N.A6, N.B6, N.D7, N.Fs7], 0.28);
  glass(d, t + 0.4, N.D6, { peak: 0.17, dur: 0.6, bright: 0.4 });
});

// ── Heroes ────────────────────────────────────────────────────────────────

// Freeze (frost) — a cold breath, then ice creeping over the piece in tiny
// ticks that climb as it closes.
export const playFreeze = onBoard((d, t) => {
  air(d, t, { dur: 0.5, from: 1400, to: 6200, peak: 0.16, at: 0.5, q: 0.7 });
  const n = 11;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    glass(d, t + 0.42 * x + rand(0, 0.025), rand(1900, 2600) + x * 2200, { peak: rand(0.03, 0.06), dur: rand(0.06, 0.16), bright: 0.5, attack: 0.001, pan: rand(-0.6, 0.6) });
  }
  glass(d, t + 0.44, N.B6, { peak: 0.11, dur: 0.7, bright: 0.25 });
  glass(d, t + 0.44, N.E6, { peak: 0.08, dur: 0.6, bright: 0.2, pan: -0.2 });
});

// Frost shatter — the ice gives: one clean crack and a cascade of shards.
export const playFrostShatter = onBoard((d, t) => {
  air(d, t, { dur: 0.11, from: 5200, to: 1800, peak: 0.42, at: 0.08, q: 0.6 });
  glass(d, t, N.B5, { peak: 0.2, dur: 0.22, bright: 1, attack: 0.0015 });
  sub(d, t, 190, 90, 0.2, 0.26, 0.003);
  sparkle(d, t + 0.03, 14, 0.52, 0.11, SPARKLE, 0.24);
});

// Slice (warlord) — a blade drawn through the air into a ringing strike.
// SYNC: the strike is at 0.45 s, the midpoint of the 900 ms swing; call sites
// fire this at swing start.
export const playSlice = onBoard((d, t) => {
  const hit = t + 0.45;
  air(d, t, { dur: 0.5, from: 380, to: 3600, peak: 0.42, at: 0.86, q: 0.9, pan: -0.25 });
  tone(d, t + 0.08, { f: N.A4, to: N.A5, glide: 0.36, dur: 0.5, peak: 0.05, attack: 0.3 });
  air(d, hit, { dur: 0.08, from: 4600, to: 1600, peak: 0.34, at: 0.08 });
  for (const [f, p, r] of [[N.E5, 0.2, 0.7], [N.B5 * 1.02, 0.13, 0.6], [N.Fs6 * 1.03, 0.1, 0.5], [N.D7 * 1.01, 0.05, 0.35]]) {
    glass(d, hit, f, { peak: p, dur: r, bright: 0.7, attack: 0.0015, pan: 0.15 });
  }
  sub(d, hit, 150, 62, 0.28, 0.42, 0.003);
});

// Spawn (necromancer) — something rising from under the board: a dark chord
// that swells for 0.55 s and lets go.
export const playSpawn = onBoard((d, t) => {
  for (const [f, p, pan] of [[36.7, 0.34, 0], [N.D3 / 2, 0.3, 0], [N.D3, 0.13, -0.4], [N.D3 * 1.006, 0.13, 0.4], [174.61, 0.09, 0.2], [N.A3, 0.06, -0.2]]) {
    tone(d, t, { f: f * 0.94, to: f, glide: 0.5, dur: 1.15, peak: p, attack: 0.5, type: 'triangle', lp: 620, pan });
  }
  air(d, t, { dur: 0.95, from: 180, to: 950, peak: 0.16, at: 0.6, q: 1.6 });
  glass(d, t + 0.56, 349.23, { peak: 0.13, dur: 0.8, bright: 0.35, attack: 0.02 });
});

// Fly (flight) — lift: air opening upward, two notes gliding with it.
export const playFly = onBoard((d, t) => {
  air(d, t, { dur: 0.42, from: 420, to: 3800, peak: 0.32, at: 0.45, q: 0.8 });
  tone(d, t, { f: N.D4, to: N.D5, glide: 0.3, dur: 0.42, peak: 0.15, attack: 0.05, pan: -0.3 });
  tone(d, t + 0.05, { f: N.A4, to: N.A5, glide: 0.28, dur: 0.42, peak: 0.1, attack: 0.05, pan: 0.3 });
  glass(d, t + 0.3, N.Fs6, { peak: 0.08, dur: 0.5, bright: 0.25 });
});

// Slime expand — a droplet swelling until it is twice the size, then bubbles.
export const playSlimeExpand = onBoard((d, t) => {
  tone(d, t, { f: 92, to: 236, glide: 0.38, dur: 0.48, peak: 0.34, attack: 0.05 });
  tone(d, t, { f: 184, to: 472, glide: 0.38, dur: 0.42, peak: 0.09, attack: 0.06 });
  air(d, t, { dur: 0.42, from: 300, to: 1100, peak: 0.14, at: 0.6, q: 2.2 });
  drop(d, t + 0.3, 300, { peak: 0.18, dur: 0.14, rise: 2, pan: -0.3 });
  drop(d, t + 0.41, 430, { peak: 0.14, dur: 0.12, rise: 2, pan: 0.3 });
  drop(d, t + 0.52, 360, { peak: 0.1, dur: 0.12, rise: 2.2 });
});

// Slime split — a wet pop and the droplets landing around it.
export const playSlimeSplit = onBoard((d, t) => {
  drop(d, t, 170, { peak: 0.42, dur: 0.16, rise: 2.6 });
  air(d, t, { dur: 0.13, from: 1700, to: 380, peak: 0.26, at: 0.12, q: 0.8 });
  sub(d, t, 200, 74, 0.2, 0.28);
  [[0.09, 620, -0.5], [0.16, 480, 0.5], [0.25, 760, 0.1], [0.34, 560, -0.25]].forEach(([at, f, pan], i) => drop(d, t + at, f, { peak: 0.15 - i * 0.025, dur: 0.1, rise: 1.8, pan }));
});

// Juggernaut quake — the slab itself ringing: a deep shake (~1.2 s) with one
// aftershock. Plays on every ability use and tier-up, so tighter than the
// missile.
export const playJugQuake = onBoard((d, t) => {
  rumble(d, t, { dur: 1.1, peak: 0.44, from: 78, to: 30, hz: 9 });
  glass(d, t, N.D3, { peak: 0.2, dur: 0.6, bright: 0.5, attack: 0.008 });
  sub(d, t + 0.45, 56, 26, 0.55, 0.3, 0.025);
  sparkle(d, t + 0.1, 5, 0.45, 0.035, [N.D6, N.E6, N.A6], 0.2);
});

// Mutate — a chord bending out of shape and resolving into a new one.
export const playMutate = onBoard((d, t) => {
  for (const [a, b, pan] of [[N.D4, N.E4, -0.5], [349.23, N.A4, 0], [N.A4, N.B4, 0.5]]) {
    tone(d, t, { f: a, to: b, glide: 0.5, dur: 0.62, peak: 0.12, attack: 0.12, type: 'triangle', lp: 1500, pan });
  }
  for (let i = 0; i < 6; i++) drop(d, t + i * 0.085 + rand(0, 0.02), 380 + i * 90, { peak: 0.07, dur: 0.07, pan: rand(-0.5, 0.5) });
  glass(d, t + 0.52, N.E6, { peak: 0.16, dur: 0.6, bright: 0.45 });
  glass(d, t + 0.52, N.B5, { peak: 0.12, dur: 0.6, bright: 0.3 });
});

// Missile launch (ICBM) — two arming tones, then it climbs away.
// SYNC: ignition at 0.32 s, gone by 1.4 s.
export const playMissileLaunch = onBoard((d, t) => {
  glass(d, t, N.A5, { peak: 0.13, dur: 0.13, bright: 0.15 });
  glass(d, t + 0.16, N.A5, { peak: 0.13, dur: 0.13, bright: 0.15 });
  const w = t + 0.32;
  air(d, w, { dur: 1.05, from: 320, to: 3600, peak: 0.44, at: 0.16, q: 0.7 });
  tone(d, w, { f: 190, to: 720, dur: 1, peak: 0.17, attack: 0.07 });
  tone(d, w, { f: 285, to: 1080, dur: 0.9, peak: 0.07, attack: 0.09, pan: 0.2 });
  sub(d, w, 64, 40, 0.8, 0.5, 0.05);
});

// Missile whistle (ICBM landing) — everything falls and swells toward the
// impact. SYNC: 0.5 s, ending exactly as playExplosion starts.
export const playMissileWhistle = onBoard((d, t) => {
  const dur = 0.5;
  const ac = d.context;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(1, t + dur - 0.02);
  g.gain.linearRampToValueAtTime(0, t + dur);
  g.connect(d);
  for (const [f, to, p] of [[1180, 420, 0.13], [590, 210, 0.2], [72, 44, 0.5]]) {
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const v = ac.createGain();
    v.gain.value = p;
    o.connect(v).connect(g);
    o.start(t);
    o.stop(t + dur);
  }
  air(d, t, { dur, from: 3200, to: 700, peak: 0.34, at: 0.94, q: 0.8 });
});

// Gravity drop — a short falling glide and a muted landing at 0.2 s (SYNC).
export const playFall = onBoard((d, t) => {
  tone(d, t, { f: N.Fs5, to: N.D4, glide: 0.21, dur: 0.24, peak: 0.09, attack: 0.02 });
  sub(d, t + 0.2, 150, 66, 0.16, 0.42, 0.003);
  glass(d, t + 0.2, N.D5, { peak: 0.12, dur: 0.16, bright: 0.6, attack: 0.002 });
});

// Explosion (ICBM, Kamakaze, mines) — a deep bloom rather than a bang: the
// pressure arrives, the ground shakes for two seconds, and broken glass comes
// down through it.
export const playExplosion = onBoard((d, t) => {
  air(d, t, { dur: 0.3, from: 1900, to: 240, peak: 0.6, at: 0.1, q: 0.5 });
  rumble(d, t, { dur: 2.1, peak: 0.6, from: 88, to: 26, hz: 7 });
  glass(d, t, N.D3, { peak: 0.24, dur: 0.9, bright: 0.8, attack: 0.006 });
  sub(d, t + 0.55, 52, 24, 0.75, 0.3, 0.03);
  sub(d, t + 1.05, 42, 22, 0.8, 0.2, 0.03);
  sparkle(d, t + 0.14, 16, 1.1, 0.075, SPARKLE, 0.3);
});

// Harem — the two-note whistle, blown across the lip of a glass.
export const playHarem = onBoard((d, t) => {
  const ac = d.context;
  const whistle = (at: number, dur: number, points: [number, number][], peak: number) => {
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(points[0][1], at);
    for (const [x, f] of points.slice(1)) o.frequency.exponentialRampToValueAtTime(f, at + x * dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + 0.03);
    g.gain.setValueAtTime(peak, at + dur * 0.6);
    g.gain.linearRampToValueAtTime(0, at + dur);
    o.connect(g).connect(d);
    o.start(at);
    o.stop(at + dur + 0.01);
    air(d, at, { dur, from: points[0][1], to: points[points.length - 1][1], peak: peak * 0.35, q: 7, at: 0.4 });
  };
  whistle(t, 0.16, [[0, 1175], [1, 1760]], 0.2);
  whistle(t + 0.35, 0.7, [[0, 1175], [0.25, 1480], [1, 587]], 0.22);
});

// Goofball — a clown horn made of water: honk-HONK, each with a wobble.
export const playGoofball = onBoard((d, t) => {
  const honk = (at: number, f: number, dur: number) => {
    tone(d, at, { f: f * 0.86, to: f, glide: 0.03, dur: dur * 1.5, peak: 0.2, attack: 0.008, type: 'triangle', lp: 2400 });
    tone(d, at, { f: f * 1.73, to: f * 2, glide: 0.03, dur: dur * 1.2, peak: 0.1, attack: 0.008, type: 'triangle', lp: 2400 });
    drop(d, at + dur * 0.7, f * 0.7, { peak: 0.12, dur: 0.09 });
  };
  honk(t, N.A4, 0.09);
  honk(t + 0.13, N.D5, 0.17);
});

// Smoke bomb (twin-jutsu) — a soft pop, then a long exhale.
export const playTwinJutsu = onBoard((d, t) => {
  drop(d, t, 240, { peak: 0.28, dur: 0.08, rise: 0.5 });
  sub(d, t, 130, 62, 0.16, 0.34, 0.004);
  air(d, t, { dur: 0.6, from: 3000, to: 480, peak: 0.42, at: 0.1, q: 0.6, pan: -0.2 });
  air(d, t + 0.05, { dur: 0.55, from: 1700, to: 360, peak: 0.24, at: 0.2, q: 0.8, pan: 0.4 });
  glass(d, t + 0.3, N.B5, { peak: 0.05, dur: 0.5, bright: 0.2 });
});

// Kamakaze arming — a charge winding up: a rim of glass rubbed faster and
// faster until it is about to go. SYNC: the brink is at 0.82 s.
const KAMAKAZE_CHARGE_SEC = 0.82;
export const playKamakazeArm = onBoard((d, t) => {
  const ac = d.context;
  const C = KAMAKAZE_CHARGE_SEC;
  const brink = t + C;
  // Immediate feedback for the click; the swell is still silent here.
  glass(d, t, N.D5, { peak: 0.15, dur: 0.16, bright: 0.6 });
  sub(d, t, 180, 90, 0.1, 0.26, 0.003);
  // The rim: a beating pair, its tremolo running from 5 to 22 Hz.
  const env = ac.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.24, brink);
  env.gain.linearRampToValueAtTime(0, brink + 0.05);
  const trem = ac.createGain();
  trem.gain.value = 0.7;
  const lfo = ac.createOscillator();
  lfo.frequency.setValueAtTime(5, t);
  lfo.frequency.exponentialRampToValueAtTime(22, brink);
  const depth = ac.createGain();
  depth.gain.setValueAtTime(0.05, t);
  depth.gain.linearRampToValueAtTime(0.3, brink);
  lfo.connect(depth).connect(trem.gain);
  trem.connect(env).connect(d);
  lfo.start(t);
  lfo.stop(brink + 0.06);
  for (const [f, p] of [[N.D4, 0.6], [N.D4 * 1.012, 0.5], [N.A4, 0.3]]) {
    const o = ac.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.4, brink);
    const g = ac.createGain();
    g.gain.value = p;
    o.connect(g).connect(trem);
    o.start(t);
    o.stop(brink + 0.06);
  }
  // Ticks closing up on the brink.
  for (let at = 0.2, gap = 0.17; at < C - 0.04; at += gap, gap = Math.max(0.045, gap * 0.74)) {
    glass(d, t + at, N.A6, { peak: 0.06, dur: 0.05, bright: 0.2, attack: 0.001 });
  }
  tone(d, t, { f: 34, to: 72, dur: C + 0.25, peak: 0.26, attack: C * 0.9 });
  // Armed: a close, uneasy pair left ringing.
  sub(d, brink, 140, 62, 0.22, 0.36, 0.003);
  glass(d, brink, N.Fs6, { peak: 0.1, dur: 0.4, bright: 0.3, pan: -0.3 });
  glass(d, brink, N.Fs6 * 1.055, { peak: 0.08, dur: 0.4, bright: 0.3, pan: 0.3 });
});

// Hollow Purple (gojo) — two tones, one from each side, drawn together and
// collapsing into a low bloom that keeps humming.
// SYNC: the merge is at 0.62 s (MergeBoard: HOLLOW_PURPLE_CAST_FORM_MS).
export const playHollowPurple = onBoard((d, t) => {
  const C = 0.62;
  const hit = t + C;
  tone(d, t, { f: 196, to: N.D5, glide: C, dur: C * 1.15, peak: 0.16, attack: 0.3, pan: -0.8 });
  tone(d, t, { f: N.D7 / 2, to: N.D5 * 1.01, glide: C, dur: C * 1.15, peak: 0.11, attack: 0.3, pan: 0.8 });
  air(d, t, { dur: C + 0.05, from: 280, to: 3200, peak: 0.34, at: 0.88, q: 1.8 });
  sub(d, hit, 150, 30, 1, 0.58, 0.006);
  air(d, hit, { dur: 0.35, from: 1600, to: 200, peak: 0.34, at: 0.1, q: 0.6 });
  glass(d, hit, N.B4, { peak: 0.18, dur: 1, bright: 0.6, attack: 0.008 });
  pad(d, hit + 0.02, [N.B3, N.Fs4, N.D5], { attack: 0.1, dur: 1.4, peak: 0.3 });
});

// Hollow Purple impact — a quick inrush, then the piece is gone.
// SYNC: the hit is at 0.1 s.
export const playHollowPurpleHit = onBoard((d, t) => {
  const hit = t + 0.1;
  air(d, t, { dur: 0.12, from: 500, to: 3800, peak: 0.34, at: 0.85, q: 1.2 });
  sub(d, hit, 170, 40, 0.42, 0.5, 0.004);
  glass(d, hit, N.B4, { peak: 0.18, dur: 0.4, bright: 0.9, attack: 0.003 });
  glass(d, hit + 0.02, N.B5 * 1.06, { peak: 0.07, dur: 0.4, bright: 0.4, pan: 0.3 });
});

// ── Interface ─────────────────────────────────────────────────────────────

// Generic UI click — a fingertip on glass. Plays on every button by default
// (the document-level handler in pageSetup.ts), so it is the quietest cue.
export const playClick = onUi((d, t) => {
  const k = humanize(0.5);
  glass(d, t, N.D6 * k, { peak: 0.065, dur: 0.07, bright: 0.35, attack: 0.002 });
  tone(d, t, { f: 300 * k, to: 210 * k, dur: 0.045, peak: 0.11, attack: 0.002 });
});

// Picking an option — the same touch, a step brighter.
export const playSelect = onUi((d, t) => {
  const k = humanize(0.3);
  glass(d, t, N.A5 * k, { peak: 0.13, dur: 0.15, bright: 0.3 });
  glass(d, t + 0.028, N.D6 * k, { peak: 0.09, dur: 0.2, bright: 0.25 });
});

// Dropdown opening / closing — one drop rising, or falling back.
export const playOpen = onUi((d, t) => {
  drop(d, t, 360, { peak: 0.19, dur: 0.11, rise: 1.9 });
  glass(d, t + 0.05, N.Fs6, { peak: 0.04, dur: 0.18, bright: 0.2 });
});
export const playClose = onUi((d, t) => {
  drop(d, t, 660, { peak: 0.17, dur: 0.11, rise: 0.55 });
});

// Queuing a game — you committed: a rising fifth that opens into a soft chord.
export const playQueue = onUi((d, t) => {
  glass(d, t, N.D5, { peak: 0.19, dur: 0.4, bright: 0.4, pan: -0.15 });
  glass(d, t + 0.095, N.A5, { peak: 0.19, dur: 0.65, bright: 0.4, pan: 0.15 });
  pad(d, t + 0.06, [N.D4, N.A4], { attack: 0.1, dur: 0.6, peak: 0.17 });
});

// Clock tick (low time) — a fingernail on a wine glass, once a second. On the
// chess bus so the scrub cutoff silences it on history navigation.
const buildTick: Builder = (d, t) => {
  glass(d, t, N.B5, { peak: 0.13, dur: 0.06, bright: 0.7, attack: 0.0012 });
  tone(d, t, { f: 420, to: 300, dur: 0.035, peak: 0.12, attack: 0.0015 });
};
export const playTick = onBoard(buildTick);

// Low-time warning — fired exactly once when the active player's clock first
// crosses the low threshold: three quick ticks, each a step up.
export const playLowTimeWarning = onBoard((d, t) => {
  [N.B5, N.B5, N.E6].forEach((f, i) => glass(d, t + i * 0.15, f, { peak: 0.19, dur: 0.16, bright: 0.5, attack: 0.002 }));
});

// Chat pop — a single drop.
export const playChat = onUi((d, t) => {
  drop(d, t, 520, { peak: 0.24, dur: 0.1, rise: 2 });
  glass(d, t + 0.045, N.D6, { peak: 0.07, dur: 0.22, bright: 0.25 });
});

// Emoji reactions — one small gesture each.
const EMOJI: Record<string, Builder> = {
  '😂': (d, t) => [0, 0.08, 0.16, 0.24].forEach((at, i) => drop(d, t + at, [640, 760, 620, 720][i], { peak: 0.17 - i * 0.02, dur: 0.08, rise: 1.5 })),
  '😅': (d, t) => { drop(d, t, 900, { peak: 0.16, dur: 0.1, rise: 0.6 }); drop(d, t + 0.13, 380, { peak: 0.13, dur: 0.1 }); },
  '😭': (d, t) => [0, 0.17, 0.34].forEach((at, i) => tone(d, t + at, { f: [N.A5, N.Fs5, N.D5][i], to: [N.Fs5, N.D5, N.A4][i], dur: 0.24, peak: 0.16 - i * 0.02, attack: 0.02 })),
  '😢': (d, t) => { tone(d, t, { f: N.Fs5, to: N.D5, dur: 0.26, peak: 0.15, attack: 0.02 }); drop(d, t + 0.22, 520, { peak: 0.1 }); },
  '😴': (d, t) => [0, 0.19, 0.38].forEach((at, i) => pad(d, t + at, [[N.D4], [N.Fs4], [N.A4]][i], { attack: 0.07, dur: 0.3, peak: 0.13 - i * 0.02 })),
  '🔥': (d, t) => { air(d, t, { dur: 0.3, from: 500, to: 2600, peak: 0.26, at: 0.4 }); tone(d, t, { f: N.D4, to: N.D5, dur: 0.24, peak: 0.1, attack: 0.05 }); glass(d, t + 0.16, N.A6, { peak: 0.06, dur: 0.3, bright: 0.2 }); },
  '👏': (d, t) => [0, 0.1, 0.2].forEach((at, i) => air(d, t + at, { dur: 0.05, from: 2100, to: 1100, peak: 0.42 - i * 0.07, at: 0.12, pan: i % 2 ? 0.25 : -0.25 })),
  '🤝': (d, t) => { glass(d, t, N.D4, { peak: 0.15, dur: 0.18, bright: 0.3 }); glass(d, t + 0.1, N.A4, { peak: 0.15, dur: 0.3, bright: 0.3 }); },
  '😮': (d, t) => { tone(d, t, { f: N.D4, to: N.B4, glide: 0.2, dur: 0.32, peak: 0.18, attack: 0.04 }); air(d, t, { dur: 0.24, from: 700, to: 1700, peak: 0.08, at: 0.5 }); },
  '🤔': (d, t) => { glass(d, t, N.E4, { peak: 0.14, dur: 0.2, bright: 0.15, attack: 0.01 }); glass(d, t + 0.17, N.B4, { peak: 0.12, dur: 0.34, bright: 0.15, attack: 0.01 }); },
  '😎': (d, t) => { tone(d, t, { f: N.D3, dur: 0.32, peak: 0.22, attack: 0.015, type: 'triangle', lp: 700 }); glass(d, t + 0.09, N.A5, { peak: 0.09, dur: 0.35, bright: 0.3 }); },
  '💀': (d, t) => [0, 0.075, 0.15].forEach((at, i) => glass(d, t + at, [N.B5, N.A5, N.E5][i], { peak: 0.12, dur: 0.06, bright: 0.9, attack: 0.001 })),
  '💩': (d, t) => { drop(d, t, 190, { peak: 0.26, dur: 0.17, rise: 0.5 }); drop(d, t + 0.15, 240, { peak: 0.14, dur: 0.1, rise: 1.8 }); },
  '❤️': (d, t) => { glass(d, t, N.D5, { peak: 0.13, dur: 0.3, bright: 0.2, attack: 0.008 }); glass(d, t + 0.13, N.Fs5, { peak: 0.13, dur: 0.5, bright: 0.2, attack: 0.008 }); pad(d, t + 0.1, [N.D4, N.A4], { attack: 0.1, dur: 0.5, peak: 0.13 }); },
  '♟️': (d, t) => buildMove(d, t),
};
export function playEmojiReaction(emoji: string) {
  const b = EMOJI[emoji];
  if (b) onUi(b)();
}

// Move-quality token cues for the video editor: the better the move, the
// higher and brighter it rises; mistakes sag, and a blunder sinks.
export function playMoveQuality(kind: string) {
  const rise = (notes: number[], peak: number, dur: number): Builder => (d, t) =>
    notes.forEach((f, i) => glass(d, t + i * 0.085, f, { peak, dur: dur + i * 0.12, bright: 0.35, pan: (i - (notes.length - 1) / 2) * 0.25 }));
  const sag = (from: number, to: number, dur: number, peak: number): Builder => (d, t) => {
    tone(d, t, { f: from, to, dur, peak, attack: 0.015, type: 'triangle', lp: 1300 });
    glass(d, t, from, { peak: peak * 0.5, dur: dur * 0.5, bright: 0.2 });
  };
  switch (kind) {
    case 'brilliant': onUi((d, t) => { rise([N.D5, N.A5, N.D6, N.Fs6], 0.16, 0.4)(d, t); sparkle(d, t + 0.3, 5, 0.35, 0.05); })(); break;
    case 'great': onUi(rise([N.D5, N.A5, N.D6], 0.16, 0.35))(); break;
    case 'best':
    case 'excellent': onUi(rise([N.Fs5, N.D6], 0.16, 0.35))(); break;
    case 'good': onUi(rise([N.Fs5], 0.16, 0.35))(); break;
    case 'book': onUi(rise([N.A4], 0.14, 0.3))(); break;
    case 'inaccuracy': onUi(sag(N.B4, N.A4, 0.24, 0.15))(); break;
    case 'mistake': onUi(sag(N.Fs4, N.D4, 0.28, 0.18))(); break;
    case 'miss': onUi(sag(N.D4, N.A3, 0.32, 0.2))(); break;
    case 'blunder': onUi((d, t) => { sag(N.A3, 110, 0.42, 0.24)(d, t); sub(d, t + 0.05, 98, 48, 0.45, 0.3, 0.02); })(); break;
    case 'checkmate': playWin(); break;
    // Two equal tones — a tie.
    case 'draw': onUi((d, t) => { glass(d, t, N.A4, { peak: 0.15, dur: 0.35, bright: 0.25 }); glass(d, t + 0.17, N.A4, { peak: 0.13, dur: 0.5, bright: 0.25 }); })(); break;
  }
}
