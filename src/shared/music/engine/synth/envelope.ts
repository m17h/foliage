// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Amplitude envelopes.
 *
 * ADSR semantics (times in seconds, from the layer/note start):
 *   attack 0→1, hold at 1, decay 1→sustain, sustain while the gate is open; when the gate closes
 *   (t = gate) the release fades from *whatever level the envelope has at that moment* to 0.
 *   So a gate shorter than attack+hold+decay releases from mid-attack/decay without a jump.
 * Curves: 'exp' (default) = analog-style concave attack (1−e^(−3x)) and exponential decay/release
 *   (e^(−5x), offset so it lands exactly on the target — no residual step). 'linear' = straight lines.
 * Anti-click: attack is at least 0.5 ms and release at least 1 ms whatever the spec says.
 *
 * Points envelopes ({points:[[t,gain],...]}) are breakpoint gains (0..1, default linear
 * interpolation) on an absolute timeline; the gate does not affect them.
 */
import type { Adsr, AmpEnv, Num, Points } from '../spec/schema';
import { num, paramArray } from '../render/params';

export interface AdsrValues {
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
  curve: 'linear' | 'exp';
}

export const ADSR_DEFAULTS: AdsrValues = { attack: 0.002, hold: 0, decay: 0.1, sustain: 1, release: 0.05, curve: 'exp' };

export const MIN_ATTACK = 0.0005;
export const MIN_RELEASE = 0.001;

export function isPointsEnv(env: AmpEnv | undefined): env is Points {
  return !!env && typeof env === 'object' && Array.isArray((env as Points).points);
}

/** Fill in ADSR defaults and clamp to safe ranges. `defaults` overrides the global defaults. */
export function resolveAdsr(a: Adsr | undefined, defaults: Partial<AdsrValues> = {}): AdsrValues {
  const d = { ...ADSR_DEFAULTS, ...defaults };
  return {
    attack: Math.max(MIN_ATTACK, num(a?.attack, d.attack)),
    hold: Math.max(0, num(a?.hold, d.hold)),
    decay: Math.max(0, num(a?.decay, d.decay)),
    sustain: Math.min(1, Math.max(0, num(a?.sustain, d.sustain))),
    release: Math.max(MIN_RELEASE, num(a?.release, d.release)),
    curve: a?.curve ?? d.curve,
  };
}

const KA = 3;
const KD = 5;
const EA = Math.exp(-KA);
const ED = Math.exp(-KD);
const riseExp = (x: number) => (1 - Math.exp(-KA * x)) / (1 - EA);
const fallExp = (x: number) => (Math.exp(-KD * x) - ED) / (1 - ED);

/** ADSR level at time t (seconds) assuming the gate is still open. */
export function adsrGateLevel(a: AdsrValues, t: number): number {
  const lin = a.curve === 'linear';
  if (t < a.attack) {
    const x = t / a.attack;
    return lin ? x : riseExp(x);
  }
  t -= a.attack;
  if (t < a.hold) return 1;
  t -= a.hold;
  if (t < a.decay) {
    const x = t / a.decay;
    const f = lin ? 1 - x : fallExp(x);
    return a.sustain + (1 - a.sustain) * f;
  }
  return a.sustain;
}

/** Seconds after which an ADSR with this gate is silent for good. */
export function adsrEnd(a: AdsrValues, gate: number): number {
  const g = Math.max(0, gate);
  const ahd = a.attack + a.hold + a.decay;
  if (a.sustain <= 0 && g >= ahd) return ahd;
  return g + a.release;
}

/** Render an ADSR into `out` (length n) at `sampleRate`. */
export function renderAdsr(a: AdsrValues, gate: number, out: Float32Array, sampleRate: number): void {
  const n = out.length;
  const g = Math.max(0, gate);
  const lin = a.curve === 'linear';
  const gateLevel = adsrGateLevel(a, g);
  const gateIdx = Math.min(n, Math.ceil(g * sampleRate));
  const rel = a.release;
  if (lin) {
    for (let i = 0; i < gateIdx; i++) out[i] = adsrGateLevel(a, i / sampleRate);
    for (let i = gateIdx; i < n; i++) {
      const x = (i / sampleRate - g) / rel;
      out[i] = x >= 1 ? 0 : gateLevel * (1 - x);
    }
    return;
  }
  // Exponential curves: same segment tests as adsrGateLevel, but e^(−K·x) advances geometrically
  // (x grows by a constant per sample) and is re-anchored with an exact exp at every segment start
  // and every 256 samples, so it stays within ~1e-13 of the per-sample exp.
  const A = a.attack;
  const H = a.hold;
  const D = a.decay;
  const S = a.sustain;
  const qA = Math.exp(-KA / (sampleRate * A));
  const qD = D > 0 ? Math.exp(-KD / (sampleRate * D)) : 0;
  const qR = Math.exp(-KD / (sampleRate * rel));
  let seg = -1;
  let anchor = 0;
  let e = 0;
  for (let i = 0; i < gateIdx; i++) {
    let t = i / sampleRate;
    if (t < A) {
      if (seg !== 0 || i - anchor >= 256) {
        seg = 0;
        anchor = i;
        e = Math.exp(-KA * (t / A));
      } else e *= qA;
      out[i] = (1 - e) / (1 - EA);
      continue;
    }
    t -= A;
    if (t < H) {
      out[i] = 1;
      continue;
    }
    t -= H;
    if (t < D) {
      if (seg !== 1 || i - anchor >= 256) {
        seg = 1;
        anchor = i;
        e = Math.exp(-KD * (t / D));
      } else e *= qD;
      out[i] = S + (1 - S) * ((e - ED) / (1 - ED));
      continue;
    }
    out[i] = S;
  }
  seg = -1;
  for (let i = gateIdx; i < n; i++) {
    const x = (i / sampleRate - g) / rel;
    if (x >= 1) {
      out[i] = 0;
      continue;
    }
    if (seg !== 2 || i - anchor >= 256) {
      seg = 2;
      anchor = i;
      e = Math.exp(-KD * x);
    } else e *= qR;
    out[i] = gateLevel * ((e - ED) / (1 - ED));
  }
}

/** Release time of an envelope spec (0 for Points envelopes). */
export function envelopeRelease(env: AmpEnv | undefined): number {
  if (isPointsEnv(env)) return 0;
  return resolveAdsr(env as Adsr | undefined).release;
}

/** Time of the last breakpoint of a Points envelope and its final value. */
export function pointsExtent(env: Points): { end: number; last: number } {
  const pts = env.points;
  const last = pts[pts.length - 1];
  return { end: num(last[0] as Num), last: num(last[1] as Num) };
}

/**
 * Seconds of audio an envelope needs for a given gate: ADSR → until the release ends;
 * Points → until the last breakpoint (or the gate if later and the envelope ends non-zero).
 */
export function envelopeLength(env: AmpEnv | undefined, gate: number): number {
  if (isPointsEnv(env)) {
    const { end, last } = pointsExtent(env);
    return Math.abs(last) > 1e-4 ? Math.max(end, gate) : end;
  }
  return adsrEnd(resolveAdsr(env as Adsr | undefined), gate);
}

/** Render any amplitude envelope (ADSR default when undefined) for `n` samples. */
export function renderEnvelope(env: AmpEnv | undefined, gate: number, n: number, sampleRate: number): Float32Array {
  if (isPointsEnv(env)) {
    const out = paramArray(env, n, sampleRate, { def: 0, unit: 'linear' });
    for (let i = 0; i < n; i++) if (!(out[i] > 0)) out[i] = 0;
    return out;
  }
  const out = new Float32Array(n);
  renderAdsr(resolveAdsr(env as Adsr | undefined), gate, out, sampleRate);
  return out;
}

/** Apply a raised-cosine fade over the last `seconds` of `x` (anti-click tail). */
export function fadeOutTail(x: Float32Array, seconds: number, sampleRate: number, end = x.length): void {
  const len = Math.min(end, Math.max(1, Math.round(seconds * sampleRate)));
  for (let k = 0; k < len; k++) {
    const i = end - len + k;
    x[i] *= 0.5 + 0.5 * Math.cos((Math.PI * (k + 1)) / len);
  }
}

/** Apply a raised-cosine fade over the first `seconds` of `x`. */
export function fadeInHead(x: Float32Array, seconds: number, sampleRate: number): void {
  const len = Math.min(x.length, Math.max(1, Math.round(seconds * sampleRate)));
  for (let k = 0; k < len; k++) x[k] *= 0.5 - 0.5 * Math.cos((Math.PI * k) / len);
}
