// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Loudness & peak measurement per ITU-R BS.1770-4 / EBU R128.
 * Momentary = 400 ms windows, short-term = 3 s windows, integrated = gated.
 */
import type { Stereo } from '../types';

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function kWeightingFilters(sr: number): [Biquad, Biquad] {
  // Stage 1: high shelf (head acoustics)
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // Stage 2: RLB highpass
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  const K1 = Math.tan((Math.PI * f1) / sr);
  const d = 1 + K1 / Q1 + K1 * K1;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K1 * K1 - 1)) / d, a2: (1 - K1 / Q1 + K1 * K1) / d };
  return [shelf, hp];
}

/** Both K-weighting stages on one channel, accumulating y² into `p`. Bit-identical to
 * filter(filter(x, s), h) (each stage output is rounded to float32 exactly as before). */
function kWeightSquaredInto(x: Float32Array, s: Biquad, h: Biquad, p: Float64Array): void {
  const fr = Math.fround;
  // Feedback state stays float64; only the value handed on (the old Float32Array) is rounded.
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0; // stage 1
  let u1 = 0, u2 = 0, w1 = 0, w2 = 0; // stage 2 (its inputs u are stage-1 outputs rounded to float32)
  const { b0, b1, b2, a1, a2 } = s;
  const c0 = h.b0, c1 = h.b1, c2 = h.b2, d1 = h.a1, d2 = h.a2;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = yi;
    const ui = fr(yi);
    const wi = c0 * ui + c1 * u1 + c2 * u2 - d1 * w1 - d2 * w2;
    u2 = u1; u1 = ui; w2 = w1; w1 = wi;
    const wo = fr(wi);
    p[i] += wo * wo;
  }
}

/** Squared K-weighted signal summed over channels (L+R weights = 1). */
function kPower(buf: Stereo): Float64Array {
  const [s, h] = kWeightingFilters(buf.sampleRate);
  const p = new Float64Array(buf.L.length);
  // p = l² + r²: adding l² to 0 first is exact, so the sum matches the two-array form bit for bit.
  kWeightSquaredInto(buf.L, s, h, p);
  kWeightSquaredInto(buf.R, s, h, p);
  return p;
}

function prefixSum(power: Float64Array): Float64Array {
  const prefix = new Float64Array(power.length + 1);
  for (let i = 0; i < power.length; i++) prefix[i + 1] = prefix[i] + power[i];
  return prefix;
}

const toLufs = (meanPower: number) => (meanPower <= 1e-20 ? -Infinity : -0.691 + 10 * Math.log10(meanPower));
const fromLufs = (l: number) => Math.pow(10, (l + 0.691) / 10);

/** Block loudness values (LUFS) for a window/step in seconds. Signals shorter than the window are zero-padded. */
function blocks(power: Float64Array, sr: number, win: number, step: number, prefix = prefixSum(power)): number[] {
  const w = Math.max(1, Math.round(win * sr));
  const s = Math.max(1, Math.round(step * sr));
  const out: number[] = [];
  const last = Math.max(0, power.length - w);
  for (let start = 0; start <= last; start += s) {
    const end = Math.min(power.length, start + w);
    out.push(toLufs((prefix[end] - prefix[start]) / w));
  }
  return out;
}

export interface LoudnessStats {
  /** Gated integrated loudness, LUFS. -Infinity for silence. */
  integrated: number;
  /** Max momentary loudness (400 ms), LUFS. Best single number for short SFX. */
  momentaryMax: number;
  /** Max short-term loudness (3 s), LUFS. */
  shortTermMax: number;
  /** Loudness range (EBU Tech 3342), LU. */
  range: number;
}

function maxOf(a: number[]): number {
  let m = -Infinity;
  for (const v of a) if (v > m) m = v;
  return m;
}

export function measureLoudness(buf: Stereo): LoudnessStats {
  const sr = buf.sampleRate;
  const p = kPower(buf);
  const prefix = prefixSum(p);
  const m = blocks(p, sr, 0.4, 0.1, prefix);
  const st = blocks(p, sr, 3, 0.1, prefix);
  const meanP = (arr: number[]) => arr.reduce((a, v) => a + fromLufs(v), 0) / arr.length;
  // Integrated: absolute gate -70, relative gate -10 LU.
  let integrated = -Infinity;
  const abs = m.filter((v) => v > -70);
  if (abs.length) {
    const rel = toLufs(meanP(abs)) - 10;
    const gated = abs.filter((v) => v > rel);
    if (gated.length) integrated = toLufs(meanP(gated));
  }
  // LRA from short-term values: abs gate -70, relative -20, 10th..95th percentile.
  let range = 0;
  const stAbs = st.filter((v) => v > -70);
  if (stAbs.length > 1) {
    const rel = toLufs(meanP(stAbs)) - 20;
    const g = stAbs.filter((v) => v > rel).sort((a, b) => a - b);
    if (g.length > 1) range = g[Math.floor(0.95 * (g.length - 1))] - g[Math.floor(0.1 * (g.length - 1))];
  }
  return { integrated, momentaryMax: maxOf(m), shortTermMax: maxOf(st), range };
}

/** Momentary loudness curve (400 ms window, `step` seconds hop), LUFS. */
export function momentaryCurve(buf: Stereo, step = 0.05): number[] {
  return blocks(kPower(buf), buf.sampleRate, 0.4, step);
}

/** Sample peak, dBFS. */
export function samplePeakDb(buf: Stereo): number {
  let m = 0;
  for (let i = 0; i < buf.L.length; i++) {
    const a = Math.abs(buf.L[i]);
    const b = Math.abs(buf.R[i]);
    if (a > m) m = a;
    if (b > m) m = b;
  }
  return m <= 1e-12 ? -240 : 20 * Math.log10(m);
}

// 4x oversampling true-peak estimator (Hann-windowed sinc, 16 taps per phase).
const TP_TAPS = 16;
const TP_PHASES = 4;
let tpKernel: Float32Array[] | undefined;
function truePeakKernel(): Float32Array[] {
  if (tpKernel) return tpKernel;
  const kernels: Float32Array[] = [];
  for (let ph = 0; ph < TP_PHASES; ph++) {
    const k = new Float32Array(TP_TAPS);
    const frac = ph / TP_PHASES;
    for (let j = 0; j < TP_TAPS; j++) {
      // tap j reads input sample (i + j - TP_TAPS/2 + 1); we interpolate at i + frac
      const x = j - TP_TAPS / 2 + 1 - frac;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 * (1 + Math.cos((Math.PI * x) / (TP_TAPS / 2 + 1)));
      k[j] = sinc * w;
    }
    kernels.push(k);
  }
  tpKernel = kernels;
  return kernels;
}

/** Interpolated value with phase kernel k around sample i (all 16 taps in range). Same summation
 * order as the generic loop (bit-identical), unrolled (~3x faster). */
function tpTap(x: Float32Array, i: number, k: Float32Array): number {
  const o = i - (TP_TAPS / 2 - 1);
  return 0 + x[o] * k[0] + x[o + 1] * k[1] + x[o + 2] * k[2] + x[o + 3] * k[3] + x[o + 4] * k[4] + x[o + 5] * k[5] + x[o + 6] * k[6] + x[o + 7] * k[7] +
    x[o + 8] * k[8] + x[o + 9] * k[9] + x[o + 10] * k[10] + x[o + 11] * k[11] + x[o + 12] * k[12] + x[o + 13] * k[13] + x[o + 14] * k[14] + x[o + 15] * k[15];
}

function channelTruePeak(x: Float32Array): number {
  const K = truePeakKernel();
  let m = 0;
  const n = x.length;
  const half = TP_TAPS / 2 - 1;
  const k1 = K[1], k2 = K[2], k3 = K[3];
  const lo = half, hi = n - TP_TAPS / 2; // interior: every tap index within [0, n)
  for (let i = 0; i < n; i++) {
    const a = Math.abs(x[i]);
    if (a > m) m = a;
    // Inter-sample peaks stay within a few dB of their neighbours: skip clearly quiet spans.
    if (Math.max(a, i + 1 < n ? Math.abs(x[i + 1]) : 0) < m * 0.5) continue;
    if (i >= lo && i < hi) {
      let v = Math.abs(tpTap(x, i, k1));
      if (v > m) m = v;
      v = Math.abs(tpTap(x, i, k2));
      if (v > m) m = v;
      v = Math.abs(tpTap(x, i, k3));
      if (v > m) m = v;
      continue;
    }
    for (let ph = 1; ph < TP_PHASES; ph++) {
      const k = K[ph];
      let acc = 0;
      for (let j = 0; j < TP_TAPS; j++) {
        const idx = i + j - half;
        if (idx >= 0 && idx < n) acc += x[idx] * k[j];
      }
      const v = Math.abs(acc);
      if (v > m) m = v;
    }
  }
  return m;
}

/** True peak (4x oversampled), dBTP. */
export function truePeakDb(buf: Stereo): number {
  const m = Math.max(channelTruePeak(buf.L), channelTruePeak(buf.R));
  return m <= 1e-12 ? -240 : 20 * Math.log10(m);
}
