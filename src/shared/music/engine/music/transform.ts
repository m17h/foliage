// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Spec transforms used by the music/ambience renderers: scaling Params, velocity →
 * brightness, pitch shifting of layers. All return modified copies (inputs untouched).
 */
import type { Effect, Layer, Num, Param, Pitch, Points } from '../spec/schema';
import { num, paramAt, paramExtent, pitchToParam } from '../render/params';

type Obj = Record<string, unknown>;
const isRand = (x: unknown): x is { rand: [number, number] } => typeof x === 'object' && x !== null && Array.isArray((x as Obj).rand);

function mapNum(x: Num, f: (v: number) => number): Num {
  if (typeof x === 'number') return f(x);
  if (isRand(x)) return { rand: [f(x.rand[0]), f(x.rand[1])] };
  return x;
}

/** Apply `f` to every value of a Param (static, ramp, points, modulated base). LFO depth is scaled by `depthScale`. */
export function mapParam(p: Param, f: (v: number) => number, depthScale = 1): Param {
  if (typeof p === 'number' || isRand(p)) return mapNum(p as Num, f);
  const o = p as Obj;
  if ('lfo' in o) {
    const lfo = o.lfo as Obj;
    return { base: mapParam(o.base as Param, f), lfo: { ...lfo, depth: mapNum(lfo.depth as Num, (d) => d * depthScale) } } as unknown as Param;
  }
  if ('points' in o) {
    return { ...(o as object), points: (o.points as [Num, Num][]).map(([t, v]) => [t, mapNum(v, f)]) } as Param;
  }
  if ('from' in o) return { ...(o as object), from: mapNum(o.from as Num, f), to: mapNum(o.to as Num, f) } as Param;
  return p;
}

export function scaleParam(p: Param, factor: number): Param {
  return mapParam(p, (v) => v * factor, factor);
}

export function addToParam(p: Param | undefined, c: number): Param {
  if (p === undefined) return c;
  return mapParam(p, (v) => v + c);
}

/**
 * Sum two params into one (used to add glide automation to a pitch param).
 * The result keeps `a`'s LFO (if any) and samples the automated parts densely.
 */
export function sumParams(a: Param | undefined, b: Points): Param {
  if (a === undefined) return b;
  if (typeof a === 'number' || isRand(a)) return mapParam(b, (v) => v + num(a as Num)) as Param;
  const o = a as Obj;
  if ('lfo' in o) return { base: sumParams(o.base as Param, b), lfo: o.lfo } as unknown as Param;
  // Automated + points: sample at the union of breakpoints plus a 10 ms grid over the automated span.
  const times = new Set<number>();
  for (const [t] of b.points) times.add(num(t));
  const ext = Math.min(30, paramExtent(a));
  for (let t = 0; t <= ext; t += 0.01) times.add(t);
  times.add(ext);
  const sorted = [...times].filter((t) => t >= 0).sort((x, y) => x - y);
  const bAt = (t: number) => paramAt(b, t, { unit: 'linear' });
  return { points: sorted.map((t) => [t, paramAt(a, t) + bAt(t)] as [number, number]), curve: 'linear' };
}

/** Filter freq Pitch → numeric Param (note names converted to Hz). */
function freqParam(p: Pitch): Param {
  return pitchToParam(p) ?? 1000;
}

/** Scale lowpass/bandpass cutoffs in an effect chain by `factor`. */
export function scaleFilterCutoffs(effects: Effect[] | undefined, factor: number): Effect[] | undefined {
  if (!effects || factor === 1) return effects;
  return effects.map((fx) => {
    if (fx.type === 'filter' && (fx.mode === 'lowpass' || fx.mode === 'bandpass')) {
      return { ...fx, freq: mapParam(freqParam(fx.freq), (v) => Math.min(20000, v * factor)) };
    }
    return fx;
  });
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Velocity → brightness. `amount` 0..1. Velocity 0.75 is neutral; louder notes open
 * filters, raise FM index, brighten plucks and harden mallets.
 */
export function applyBrightness(layer: Layer, velocity: number, amount: number): Layer {
  if (!(amount > 0)) return layer;
  const d = velocity - 0.75;
  const cutoff = Math.pow(2, amount * d * 4); // ±~1 octave at amount 1
  const out: Layer = { ...layer, effects: scaleFilterCutoffs(layer.effects, cutoff) };
  const s = layer.source;
  switch (s.type) {
    case 'fm': {
      const idx = Math.max(0.05, 1 + amount * d * 2.4);
      out.source = { ...s, operators: s.operators.map((op) => ({ ...op, index: scaleParam(op.index, idx) })) };
      break;
    }
    case 'pluck':
      out.source = { ...s, brightness: clamp01(num(s.brightness, 0.6) + amount * d * 0.8) };
      break;
    case 'modal':
      out.source = {
        ...s,
        hardness: clamp01(num(s.hardness, 0.5) + amount * d * 0.9),
        brightness: clamp01(num(s.brightness, 0.5) + amount * d * 0.5),
      };
      break;
    default:
      break;
  }
  return out;
}

/** Shift a layer's pitch by `semis` (sources with a pitch param, modal freq; noise → filter cutoffs). */
export function shiftLayerPitch(layer: Layer, semis: number): Layer {
  if (!semis) return layer;
  const ratio = Math.pow(2, semis / 12);
  const s = layer.source;
  switch (s.type) {
    case 'osc':
    case 'fm':
    case 'pluck':
      return { ...layer, source: { ...s, pitch: addToParam(s.pitch, semis) } as Layer['source'] };
    case 'modal': {
      const f = s.freq === undefined ? 400 : freqParam(s.freq);
      return { ...layer, source: { ...s, freq: scaleParam(f, ratio) } };
    }
    case 'noise':
      return { ...layer, effects: scaleFilterCutoffs(layer.effects, ratio) };
    default:
      return layer;
  }
}

/** True if any {rand} appears anywhere in the value. */
export function hasRandom(x: unknown): boolean {
  if (isRand(x)) return true;
  if (Array.isArray(x)) return x.some(hasRandom);
  if (x && typeof x === 'object') return Object.values(x as Obj).some(hasRandom);
  return false;
}
