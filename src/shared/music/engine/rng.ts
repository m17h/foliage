// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Deterministic seeded random numbers (mulberry32) with labelled forks. */
export interface Rng {
  /** Uniform [0, 1). */
  next(): number;
  range(min: number, max: number): number;
  int(minInclusive: number, maxInclusive: number): number;
  /** Approximately normal(0, 1). */
  gauss(): number;
  /** Independent stream derived from this seed + label; stable regardless of call order. */
  fork(label: string | number): Rng;
  readonly seed: number;
}

export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stateless hash of two integers to [0,1). Useful for per-cycle random LFOs. */
export function hash01(a: number, b = 0): number {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function createRng(seed: number): Rng {
  const s0 = seed >>> 0;
  let state = s0 || 0x6d2b79f5;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    seed: s0,
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => Math.floor(min + (max - min + 1) * next()),
    gauss: () => {
      let u = 0;
      while (u === 0) u = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
    },
    fork: (label) => createRng((hashString(String(label)) ^ Math.imul(s0, 2654435761)) >>> 0),
  };
  return rng;
}
