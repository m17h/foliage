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

/** K-weighted power of audio that comes in pieces: squared and summed over the channels (L+R weights = 1).
 * Both stages of both channels run in one pass, in transposed form: this is where measuring a song spends its time. */
export class KMeter {
  private readonly filters: [Biquad, Biquad];
  private readonly state = new Float64Array(8);
  constructor(sampleRate: number) {
    this.filters = kWeightingFilters(sampleRate);
  }

  /** The next samples of the audio; their power goes into `out`. */
  measure(L: Float32Array, R: Float32Array, out: Float64Array): void {
    const [{ b0, b1, b2, a1, a2 }, { b0: c0, b1: c1, b2: c2, a1: d1, a2: d2 }] = this.filters;
    let [l1, l2, l3, l4, r1, r2, r3, r4] = this.state;
    for (let i = 0; i < L.length; i++) {
      // The tiny offset keeps silence from decaying into denormal numbers, which are about 40 times slower.
      const x = L[i] + 1e-15;
      const y = b0 * x + l1;
      l1 = b1 * x - a1 * y + l2;
      l2 = b2 * x - a2 * y;
      const w = c0 * y + l3;
      l3 = c1 * y - d1 * w + l4;
      l4 = c2 * y - d2 * w;
      const u = R[i] + 1e-15;
      const v = b0 * u + r1;
      r1 = b1 * u - a1 * v + r2;
      r2 = b2 * u - a2 * v;
      const z = c0 * v + r3;
      r3 = c1 * v - d1 * z + r4;
      r4 = c2 * v - d2 * z;
      out[i] = w * w + z * z;
    }
    this.state.set([l1, l2, l3, l4, r1, r2, r3, r4]);
  }
}

/** The K-weighted power of every sample. */
export function kPower(buf: Stereo): Float64Array {
  const p = new Float64Array(buf.L.length);
  new KMeter(buf.sampleRate).measure(buf.L, buf.R, p);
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

const meanP = (arr: number[]) => arr.reduce((a, v) => a + fromLufs(v), 0) / arr.length;

/** Integrated loudness from momentary blocks: absolute gate -70, relative gate -10 LU. */
function gatedLoudness(m: number[]): number {
  const abs = m.filter((v) => v > -70);
  if (!abs.length) return -Infinity;
  const rel = toLufs(meanP(abs)) - 10;
  const gated = abs.filter((v) => v > rel);
  return gated.length ? toLufs(meanP(gated)) : -Infinity;
}

/** Integrated loudness of audio with this K-weighted power after a slowly changing gain (a limiter's). */
export function integratedWithGain(power: Float64Array, gain: Float32Array, sr: number): number {
  const prefix = new Float64Array(power.length + 1);
  for (let i = 0; i < power.length; i++) prefix[i + 1] = prefix[i] + power[i] * gain[i] * gain[i];
  return gatedLoudness(blocks(power, sr, 0.4, 0.1, prefix));
}

/** `p`: its K-weighted power, when that is known already. */
export function measureLoudness(buf: Stereo, p = kPower(buf)): LoudnessStats {
  const sr = buf.sampleRate;
  const prefix = prefixSum(p);
  const m = blocks(p, sr, 0.4, 0.1, prefix);
  const st = blocks(p, sr, 3, 0.1, prefix);
  const integrated = gatedLoudness(m);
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
export function momentaryCurve(buf: Stereo, step = 0.05, power = kPower(buf)): number[] {
  return blocks(power, buf.sampleRate, 0.4, step);
}

/** Mean power of the blocks loudness is gated by (400 ms, ten times a second), from K-weighted power that comes
 * in pieces: a track measured once is known at every level. */
export class BlockMeter {
  private readonly size: number;
  private readonly step: number;
  /** Where blocks start and end, and the sum of all power before each. */
  private readonly places: number[];
  private readonly before = new Map<number, number>();
  private sum = 0;
  private at = 0;
  private next = 0;
  constructor(private readonly samples: number, sampleRate: number) {
    this.size = Math.max(1, Math.round(0.4 * sampleRate));
    this.step = Math.max(1, Math.round(0.1 * sampleRate));
    const places = new Set<number>();
    for (const start of this.starts()) places.add(start).add(Math.min(samples, start + this.size));
    this.places = [...places].sort((a, b) => a - b);
  }

  private starts(): number[] {
    const last = Math.max(0, this.samples - this.size);
    return Array.from({ length: Math.floor(last / this.step) + 1 }, (_, i) => i * this.step);
  }

  add(power: Float64Array): void {
    let { sum } = this;
    let i = 0;
    for (;;) {
      const place = this.next < this.places.length ? this.places[this.next] - this.at : Infinity;
      for (const stop = Math.min(power.length, place); i < stop; i++) sum += power[i];
      if (i !== place) break;
      this.before.set(this.places[this.next++], sum);
    }
    this.sum = sum;
    this.at += power.length;
  }

  blocks(): Float64Array {
    return Float64Array.from(this.starts(), (start) => fromLufs(toLufs((this.before.get(Math.min(this.samples, start + this.size)) - this.before.get(start)) / this.size)));
  }
}

/** Integrated loudness of audio with these block powers, played `gain` times as loud. */
export const loudnessAt = (powers: Float64Array, gain: number): number => gatedLoudness(Array.from(powers, (p) => toLufs(p * gain * gain)));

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
