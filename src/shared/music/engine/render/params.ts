// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Parameter evaluation: turns spec Params (numbers, ramps, breakpoints, LFOs) into
 * per-sample Float32Arrays or single values. Randomness ({rand:[a,b]}) must be
 * resolved beforehand with resolveRandom(); any rand left over evaluates to its midpoint.
 */
import type { Curve, Lfo, Num, Param, Pitch, TimeVal } from '../spec/schema';
import { hash01, type Rng } from '../rng';
import { noteToFreq } from '../spec/notes';

export interface ParamOptions {
  /** Value when the param is undefined. */
  def?: number;
  /** 'hz' makes the default ramp curve exponential (geometric). */
  unit?: 'hz' | 'linear';
  /** Seconds already elapsed at sample 0 (e.g. when evaluating a slice). Default 0. */
  offset?: number;
  /** BPM for synced LFO rates. Default 120. */
  tempo?: number;
  /** Salt for random LFO shapes so different params don't move identically. */
  salt?: number;
}

// ───────────── randomness ─────────────

function isRand(x: unknown): x is { rand: [number, number] } {
  return typeof x === 'object' && x !== null && Array.isArray((x as { rand?: unknown }).rand);
}

/**
 * Deep-copy `value`, replacing every {rand:[a,b]} with a concrete number from `rng`.
 * Call it once per rendered instance (per sfx render, per drum hit, per ambience event)
 * so each instance gets fresh variation. Draw order is stable (object key order).
 */
export function resolveRandom<T>(value: T, rng: Rng): T {
  if (isRand(value)) {
    const [a, b] = value.rand;
    return rng.range(a, b) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => resolveRandom(v, rng)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = resolveRandom(v, rng);
    return out as T;
  }
  return value;
}

/** Number from a Num (rand → midpoint if unresolved). */
export function num(x: Num | undefined, def = 0): number {
  if (x === undefined || x === null) return def;
  if (typeof x === 'number') return Number.isFinite(x) ? x : def;
  if (isRand(x)) return (x.rand[0] + x.rand[1]) / 2;
  return def;
}

// ───────────── time & pitch helpers ─────────────

/** Seconds from a TimeVal: number, "1/8", "1/8d", "1/4t", "1.5b". */
export function timeValToSeconds(v: TimeVal | undefined, tempo = 120, def = 0): number {
  if (v === undefined) return def;
  if (typeof v !== 'string') return num(v, def);
  const beat = 60 / tempo;
  const b = /^(\d+(?:\.\d+)?)b$/.exec(v);
  if (b) return parseFloat(b[1]) * beat;
  const m = /^(\d+)\/(\d+)([dt]?)$/.exec(v);
  if (!m) return def;
  let beats = (4 * parseInt(m[1], 10)) / parseInt(m[2], 10); // whole note = 4 beats
  if (m[3] === 'd') beats *= 1.5;
  if (m[3] === 't') beats *= 2 / 3;
  return beats * beat;
}

/** Rate in Hz from a TimeVal: numbers are Hz, synced strings are periods. */
export function rateToHz(v: TimeVal | undefined, tempo = 120, def = 1): number {
  if (v === undefined) return def;
  if (typeof v !== 'string') return num(v, def);
  const s = timeValToSeconds(v, tempo, 0);
  return s > 0 ? 1 / s : def;
}

/** Convert a Pitch (note-name string or Param in Hz) into a Param in Hz. */
export function pitchToParam(p: Pitch | undefined): Param | undefined {
  if (typeof p === 'string') return noteToFreq(p);
  return p;
}

// ───────────── curves ─────────────

export function shape(curve: Curve, x: number): number {
  switch (curve) {
    case 'linear':
      return x;
    case 'exp':
      return 1 - Math.pow(1 - x, 3);
    case 'log':
      return x * x * x;
    case 'smooth':
      return x * x * (3 - 2 * x);
    case 'step':
      return x >= 1 ? 1 : 0;
  }
}

function interp(a: number, b: number, x: number, curve: Curve, unit: 'hz' | 'linear'): number {
  if (curve === 'step') return x >= 1 ? b : a;
  if (unit === 'hz' && curve === 'exp' && a > 0 && b > 0) return a * Math.pow(b / a, x); // geometric = linear in pitch
  return a + (b - a) * shape(curve, x);
}

// ───────────── evaluation ─────────────

type Obj = Record<string, unknown>;
const isObj = (p: unknown): p is Obj => typeof p === 'object' && p !== null && !isRand(p);

/** True if the param is constant over time (fast paths). */
export function isStatic(p: Param | undefined): boolean {
  return p === undefined || typeof p === 'number' || isRand(p);
}

/** Value of the param at time t (seconds). */
export function paramAt(p: Param | undefined, t: number, opts: ParamOptions = {}): number {
  const def = opts.def ?? 0;
  if (p === undefined) return def;
  if (typeof p === 'number' || isRand(p)) return num(p as Num, def);
  const unit = opts.unit ?? 'linear';
  const o = p as Obj;
  if ('lfo' in o) {
    const base = paramAt(o.base as Param, t, opts);
    return base + lfoValue(o.lfo as Lfo, t, opts);
  }
  if ('points' in o) {
    const pts = (o.points as [Num, Num][]).map(([tt, v]) => [num(tt), num(v)] as [number, number]);
    const curve = (o.curve as Curve) ?? (unit === 'hz' ? 'exp' : 'linear');
    if (t <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      const [t1, v1] = pts[i];
      if (t <= t1) {
        const [t0, v0] = pts[i - 1];
        const x = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
        return interp(v0, v1, x, curve, unit);
      }
    }
    return pts[pts.length - 1][1];
  }
  if ('from' in o) {
    const from = num(o.from as Num);
    const to = num(o.to as Num);
    const time = Math.max(0, num(o.time as Num));
    const delay = num(o.delay as Num);
    const curve = (o.curve as Curve) ?? (unit === 'hz' ? 'exp' : 'linear');
    if (t <= delay) return from;
    if (time <= 0 || t >= delay + time) return to;
    return interp(from, to, (t - delay) / time, curve, unit);
  }
  return def;
}

function lfoValue(lfo: Lfo, t: number, opts: ParamOptions): number {
  const delay = num(lfo.delay);
  if (t < delay) return 0;
  const tl = t - delay;
  const fade = num(lfo.fadeIn);
  const env = fade > 0 ? Math.min(1, tl / fade) : 1;
  const rate = rateToHz(lfo.rate, opts.tempo ?? 120, 1);
  const depth = num(lfo.depth);
  const ph = tl * rate + num(lfo.phase);
  const frac = ph - Math.floor(ph);
  const salt = opts.salt ?? 0;
  let v: number;
  switch (lfo.shape ?? 'sine') {
    case 'sine':
      v = Math.sin(2 * Math.PI * frac);
      break;
    case 'triangle':
      v = 1 - 4 * Math.abs(frac - 0.5);
      v = -v;
      break;
    case 'square':
      v = frac < 0.5 ? 1 : -1;
      break;
    case 'saw':
      v = 1 - 2 * frac; // falling
      break;
    case 'ramp':
      v = 2 * frac - 1; // rising
      break;
    case 'random':
      v = hash01(Math.floor(ph), salt) * 2 - 1;
      break;
    case 'smooth-random': {
      const i = Math.floor(ph);
      const a = hash01(i, salt) * 2 - 1;
      const b = hash01(i + 1, salt) * 2 - 1;
      const x = frac * frac * (3 - 2 * frac);
      v = a + (b - a) * x;
      break;
    }
    default:
      v = 0;
  }
  return v * depth * env;
}

/** Per-sample values of the param for n samples. */
export function paramArray(p: Param | undefined, n: number, sampleRate: number, opts: ParamOptions = {}): Float32Array {
  const out = new Float32Array(n);
  if (isStatic(p)) {
    out.fill(p === undefined ? (opts.def ?? 0) : num(p as Num, opts.def ?? 0));
    return out;
  }
  const off = opts.offset ?? 0;
  // Evaluate at control rate (every 16 samples) and interpolate linearly: cheap and smooth.
  const step = 16;
  let prev = paramAt(p, off, opts);
  for (let i = 0; i < n; i += step) {
    const next = paramAt(p, off + Math.min(n, i + step) / sampleRate, opts);
    const end = Math.min(n, i + step);
    const len = end - i;
    for (let j = 0; j < len; j++) out[i + j] = prev + ((next - prev) * j) / step;
    prev = next;
  }
  return out;
}

/** Longest time (seconds) at which any automation in the param still changes. LFOs → Infinity. */
export function paramExtent(p: Param | undefined): number {
  if (p === undefined || isStatic(p)) return 0;
  const o = p as Obj;
  if ('lfo' in o) return Infinity;
  if ('points' in o) {
    const pts = o.points as [Num, Num][];
    return num(pts[pts.length - 1][0]);
  }
  if ('from' in o) return num(o.delay as Num) + num(o.time as Num);
  return 0;
}

/** Scale/offset helper: returns a Param that evaluates to f(original). Static params stay static. */
export function staticValue(p: Param | undefined, def: number): number {
  return paramAt(p, 0, { def });
}

export { isObj as isParamObject };
