// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Shared helpers for the synthesis sources: frequency resolution (freq + pitch + fine, note
 * following), equal-power panning, a 2x decimator, a tiny biquad, and numeric guards.
 * Kept local to synth/ so sources do not depend on the effects agent's DSP internals.
 */
import type { Num, Param, Pitch } from '../spec/schema';
import type { RenderContext } from '../types';
import { num, paramArray, pitchToParam, isStatic } from '../render/params';

/** Flush tiny values to zero (denormal guard for recursive filters). Works for float64 state. */
export const flush = (x: number): number => x + 1e-30 - 1e-30;

/** Replace NaN/±Infinity with 0 and clamp absurd values; returns true if anything was fixed. */
export function sanitize(x: Float32Array): boolean {
  let bad = false;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!(v > -1e6 && v < 1e6)) {
      x[i] = 0;
      bad = true;
    }
  }
  return bad;
}

export interface PitchFields {
  freq?: Pitch;
  pitch?: Param;
  fine?: Num;
}

/**
 * Per-sample frequency in Hz for a pitched source: `freq` (Hz Param or note name; when absent
 * follows ctx.note.freq, else `def`), times 2^(pitch/12), times 2^(fine/1200). Ramps on `freq`
 * default to exponential (musical) curves. Values are clamped to [0, maxFrac·sr].
 */
export function freqArray(src: PitchFields, ctx: RenderContext, n: number, def: number, label: string, maxFrac = 0.48): Float32Array {
  const sr = ctx.sampleRate;
  let base: Param | undefined = src.freq !== undefined ? pitchToParam(src.freq) : undefined;
  if (base === undefined) {
    if (ctx.note) base = ctx.note.freq;
    else if (label) ctx.warn(`${label}: no freq given and no note playing; using ${def} Hz`);
  }
  const f = paramArray(base, n, sr, { def, unit: 'hz', tempo: ctx.tempo, salt: 11 });
  if (src.pitch !== undefined) {
    if (isStatic(src.pitch)) {
      const m = Math.pow(2, num(src.pitch as Num) / 12);
      for (let i = 0; i < n; i++) f[i] *= m;
    } else {
      const st = paramArray(src.pitch, n, sr, { def: 0, tempo: ctx.tempo, salt: 12 });
      const k = Math.LN2 / 12; // 2^(st/12) as exp: same value to ~1 ulp, ~4x cheaper
      for (let i = 0; i < n; i++) f[i] *= Math.exp(st[i] * k);
    }
  }
  const fine = num(src.fine, 0);
  const fm = Math.pow(2, fine / 1200);
  const hi = maxFrac * sr;
  for (let i = 0; i < n; i++) {
    let v = f[i] * fm;
    if (!(v > 0)) v = 0;
    else if (v > hi) v = hi;
    f[i] = v;
  }
  return f;
}

/** Semitone Param → per-sample playback-rate multiplier 2^(st/12). */
export function pitchRatioArray(pitch: Param | undefined, ctx: RenderContext, n: number): Float32Array {
  const out = new Float32Array(n);
  if (isStatic(pitch)) {
    out.fill(Math.pow(2, num(pitch as Num | undefined, 0) / 12));
    return out;
  }
  const st = paramArray(pitch, n, ctx.sampleRate, { def: 0, tempo: ctx.tempo, salt: 13 });
  const k = Math.LN2 / 12;
  for (let i = 0; i < n; i++) out[i] = Math.exp(st[i] * k);
  return out;
}

/** Equal-power pan gains normalised so centre = 1/1 and hard L/R = √2/0 (constant power). */
export function panGains(pan: number): [number, number] {
  const p = pan < -1 ? -1 : pan > 1 ? 1 : pan;
  const th = ((p + 1) * Math.PI) / 4;
  return [Math.SQRT2 * Math.cos(th), Math.SQRT2 * Math.sin(th)];
}

// ───────────── 2x decimation (for oversampled synthesis) ─────────────

let decimKernel: Float64Array | undefined;
/** Symmetric lowpass FIR at 0.45·(base rate) for 2x→1x decimation, ~-90 dB stopband. */
function getDecimKernel(): Float64Array {
  if (decimKernel) return decimKernel;
  const taps = 63;
  const mid = (taps - 1) / 2;
  const fc = 0.235; // cycles per (oversampled) sample → 0.47 of base rate
  const beta = 9;
  const i0 = (x: number) => {
    let s = 1;
    let t = 1;
    for (let k = 1; k < 50; k++) {
      t *= (x * x) / 4 / (k * k);
      s += t;
    }
    return s;
  };
  const k = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const x = i - mid;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const r = x / mid;
    const w = i0(beta * Math.sqrt(1 - r * r)) / i0(beta);
    k[i] = sinc * w;
    sum += k[i];
  }
  for (let i = 0; i < taps; i++) k[i] /= sum;
  decimKernel = k;
  return k;
}

/** Decimate a 2x-oversampled signal `x` (length 2n) into `out` (length n). Linear phase, zero-latency aligned. */
export function decimate2(x: Float32Array | Float64Array, out: Float32Array): void {
  const k = getDecimKernel();
  const taps = k.length;
  const mid = (taps - 1) / 2;
  const n = out.length;
  const m = x.length;
  // Interior outputs (all taps in range): symmetric taps pre-added (32 multiplies instead of 63),
  // unrolled for the fixed 63-tap kernel. Edges use the bounds-checked loop.
  const lo = Math.ceil(mid / 2);
  const hi = Math.min(n, Math.floor((m - 1 - mid) / 2) + 1);
  const k0 = k[0], k1 = k[1], k2 = k[2], k3 = k[3], k4 = k[4], k5 = k[5], k6 = k[6], k7 = k[7], k8 = k[8], k9 = k[9], k10 = k[10], k11 = k[11], k12 = k[12], k13 = k[13], k14 = k[14], k15 = k[15], k16 = k[16], k17 = k[17], k18 = k[18], k19 = k[19], k20 = k[20], k21 = k[21], k22 = k[22], k23 = k[23], k24 = k[24], k25 = k[25], k26 = k[26], k27 = k[27], k28 = k[28], k29 = k[29], k30 = k[30], k31 = k[31];
  for (let i = 0; i < n; i++) {
    const c = 2 * i;
    if (taps === 63 && i >= lo && i < hi) {
      out[i] =
        k31 * x[c] +
        k0 * (x[c - 31] + x[c + 31]) +
        k1 * (x[c - 30] + x[c + 30]) +
        k2 * (x[c - 29] + x[c + 29]) +
        k3 * (x[c - 28] + x[c + 28]) +
        k4 * (x[c - 27] + x[c + 27]) +
        k5 * (x[c - 26] + x[c + 26]) +
        k6 * (x[c - 25] + x[c + 25]) +
        k7 * (x[c - 24] + x[c + 24]) +
        k8 * (x[c - 23] + x[c + 23]) +
        k9 * (x[c - 22] + x[c + 22]) +
        k10 * (x[c - 21] + x[c + 21]) +
        k11 * (x[c - 20] + x[c + 20]) +
        k12 * (x[c - 19] + x[c + 19]) +
        k13 * (x[c - 18] + x[c + 18]) +
        k14 * (x[c - 17] + x[c + 17]) +
        k15 * (x[c - 16] + x[c + 16]) +
        k16 * (x[c - 15] + x[c + 15]) +
        k17 * (x[c - 14] + x[c + 14]) +
        k18 * (x[c - 13] + x[c + 13]) +
        k19 * (x[c - 12] + x[c + 12]) +
        k20 * (x[c - 11] + x[c + 11]) +
        k21 * (x[c - 10] + x[c + 10]) +
        k22 * (x[c - 9] + x[c + 9]) +
        k23 * (x[c - 8] + x[c + 8]) +
        k24 * (x[c - 7] + x[c + 7]) +
        k25 * (x[c - 6] + x[c + 6]) +
        k26 * (x[c - 5] + x[c + 5]) +
        k27 * (x[c - 4] + x[c + 4]) +
        k28 * (x[c - 3] + x[c + 3]) +
        k29 * (x[c - 2] + x[c + 2]) +
        k30 * (x[c - 1] + x[c + 1]);
      continue;
    }
    let acc = 0;
    const j0 = Math.max(0, mid - c);
    const j1 = Math.min(taps - 1, m - 1 - c + mid);
    for (let j = j0; j <= j1; j++) acc += x[c + j - mid] * k[j];
    out[i] = acc;
  }
}

// ───────────── minimal biquad (RBJ) ─────────────

export class Biquad {
  b0 = 1;
  b1 = 0;
  b2 = 0;
  a1 = 0;
  a2 = 0;
  private z1 = 0;
  private z2 = 0;

  /** Constant 0 dB peak-gain bandpass (RBJ). */
  bandpass(f: number, q: number, sr: number): this {
    const w = (2 * Math.PI * Math.min(f, 0.49 * sr)) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
    return this;
  }

  lowpass(f: number, q: number, sr: number): this {
    const w = (2 * Math.PI * Math.min(f, 0.49 * sr)) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = (1 - cw) / 2 / a0;
    this.b1 = (1 - cw) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cw) / a0;
    this.a2 = (1 - alpha) / a0;
    return this;
  }

  highpass(f: number, q: number, sr: number): this {
    const w = (2 * Math.PI * Math.min(f, 0.49 * sr)) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = (1 + cw) / 2 / a0;
    this.b1 = -(1 + cw) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cw) / a0;
    this.a2 = (1 - alpha) / a0;
    return this;
  }

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  /** Transposed direct form II. */
  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = flush(this.b1 * x - this.a1 * y + this.z2);
    this.z2 = flush(this.b2 * x - this.a2 * y);
    return y;
  }
}

/** One-pole DC blocker in place (~10 Hz). */
export function dcBlock(x: Float32Array, sr: number): void {
  const R = Math.exp((-2 * Math.PI * 10) / sr);
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = x[i] - x1 + R * y1;
    x1 = x[i];
    y1 = flush(y);
    x[i] = y;
  }
}
