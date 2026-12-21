// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Zero-phase 2x / 4x oversampling for memoryless nonlinearities, as a cascade of linear-phase
 * Kaiser half-band stages (every other tap of a half-band FIR is zero, the centre tap is ½):
 *
 *   stage 1 (base ↔ 2x): 71 taps, β = 9 — flat (±0.001 dB) to 20 kHz @ 48 kHz, -6 dB at fs/2,
 *                         ≤ -89 dB from 28.8 kHz (in the 2x domain) on.
 *   stage 2 (2x ↔ 4x):   27 taps, β = 9.5 — passband to 28 kHz, ≤ -92 dB from 72 kHz (4x domain),
 *                         i.e. everything that would fold back into the audio band.
 *
 * Only the samples that are actually needed are computed: upsampling evaluates the odd phase only
 * (the even phase is the input itself), decimation evaluates only the kept outputs, and symmetric
 * taps are pre-added. ≈ 64 multiplies per base-rate sample for 4x (the previous direct-form 193-tap
 * design needed ≈ 390). Processing runs in blocks (bounded scratch memory, cache friendly).
 *
 * Offline / zero-phase: every stage is centred, so the round trip has no latency. Samples outside
 * the supplied buffer are zero; callers should allocate their usual tail room.
 */
import { kaiserHalfband } from './halfband';

/** In-place shaper for the oversampled signal: `v[0..len)` holds high-rate samples starting at
 * high-rate index `start` (which is negative in the pre-roll and may exceed n·factor in the post-roll). */
export type BlockShaper = (v: Float64Array, len: number, start: number) => void;

interface Stage {
  /** Upsampling odd-phase coefficients (gain 2 included): y[2m+1] = Σ up[j]·(x[m−j] + x[m+1+j]). */
  up: Float64Array;
  /** Decimation side coefficients: y[m] = ½·x[2m] + Σ dn[j]·(x[2m−2j−1] + x[2m+2j+1]). */
  dn: Float64Array;
  K: number;
}

function makeStage(taps: number, beta: number): Stage {
  const side = kaiserHalfband(taps, beta);
  const K = side.length;
  const up = new Float64Array(K);
  for (let j = 0; j < K; j++) up[j] = 2 * side[j];
  return { up, dn: side, K };
}

let STAGES: Stage[] | undefined;
const stages = (): Stage[] => (STAGES ??= [makeStage(71, 9), makeStage(27, 9.5)]);

const BLOCK = 2048;

// Kernels. The unrolled versions (generated for the two fixed designs, coefficients held in
// locals) are ~2x faster than the generic loops and bit-identical to them (same summation order).

function interpolate(s: Float64Array, i0: number, count: number, d: Float64Array, c: Float64Array, K: number): void {
  if (K === 18) return up18(s, i0, count, d, c);
  if (K === 7) return up7(s, i0, count, d, c);
  for (let k = 0, i = i0, o = 0; k < count; k++, i++, o += 2) {
    let acc = 0;
    for (let j = 0; j < K; j++) acc += c[j] * (s[i - j] + s[i + 1 + j]);
    d[o] = s[i];
    d[o + 1] = acc;
  }
}

function decimate(s: Float64Array, i0: number, count: number, d: Float64Array | Float32Array, o0: number, c: Float64Array, K: number): void {
  if (K === 18) return dn18(s, i0, count, d, o0, c);
  if (K === 7) return dn7(s, i0, count, d, o0, c);
  for (let k = 0, i = i0; k < count; k++, i += 2) {
    let acc = 0.5 * s[i];
    for (let j = 0; j < K; j++) acc += c[j] * (s[i - 2 * j - 1] + s[i + 2 * j + 1]);
    d[o0 + k] = acc;
  }
}

/** Unrolled K=18 odd-phase interpolation: d[o..] ← pairs (s[i], interp) for i = i0 … i0+count−1. */
function up18(s: Float64Array, i0: number, count: number, d: Float64Array, c: Float64Array): void {
  const c0=c[0],c1=c[1],c2=c[2],c3=c[3],c4=c[4],c5=c[5],c6=c[6],c7=c[7],c8=c[8],c9=c[9],c10=c[10],c11=c[11],c12=c[12],c13=c[13],c14=c[14],c15=c[15],c16=c[16],c17=c[17];
  for (let k = 0, i = i0, o = 0; k < count; k++, i++, o += 2) {
    d[o] = s[i];
    d[o + 1] = c0*(s[i]+s[i+1])+c1*(s[i-1]+s[i+2])+c2*(s[i-2]+s[i+3])+c3*(s[i-3]+s[i+4])+c4*(s[i-4]+s[i+5])+c5*(s[i-5]+s[i+6])+c6*(s[i-6]+s[i+7])+c7*(s[i-7]+s[i+8])+c8*(s[i-8]+s[i+9])+c9*(s[i-9]+s[i+10])+c10*(s[i-10]+s[i+11])+c11*(s[i-11]+s[i+12])+c12*(s[i-12]+s[i+13])+c13*(s[i-13]+s[i+14])+c14*(s[i-14]+s[i+15])+c15*(s[i-15]+s[i+16])+c16*(s[i-16]+s[i+17])+c17*(s[i-17]+s[i+18]);
  }
}
/** Unrolled K=18 decimation: d[o0+k] ← ½·s[i] + Σ…, i = i0 + 2k. */
function dn18(s: Float64Array, i0: number, count: number, d: Float64Array | Float32Array, o0: number, c: Float64Array): void {
  const c0=c[0],c1=c[1],c2=c[2],c3=c[3],c4=c[4],c5=c[5],c6=c[6],c7=c[7],c8=c[8],c9=c[9],c10=c[10],c11=c[11],c12=c[12],c13=c[13],c14=c[14],c15=c[15],c16=c[16],c17=c[17];
  for (let k = 0, i = i0; k < count; k++, i += 2) {
    d[o0 + k] = 0.5 * s[i] + c0*(s[i-1]+s[i+1])+c1*(s[i-3]+s[i+3])+c2*(s[i-5]+s[i+5])+c3*(s[i-7]+s[i+7])+c4*(s[i-9]+s[i+9])+c5*(s[i-11]+s[i+11])+c6*(s[i-13]+s[i+13])+c7*(s[i-15]+s[i+15])+c8*(s[i-17]+s[i+17])+c9*(s[i-19]+s[i+19])+c10*(s[i-21]+s[i+21])+c11*(s[i-23]+s[i+23])+c12*(s[i-25]+s[i+25])+c13*(s[i-27]+s[i+27])+c14*(s[i-29]+s[i+29])+c15*(s[i-31]+s[i+31])+c16*(s[i-33]+s[i+33])+c17*(s[i-35]+s[i+35]);
  }
}
/** Unrolled K=7 odd-phase interpolation: d[o..] ← pairs (s[i], interp) for i = i0 … i0+count−1. */
function up7(s: Float64Array, i0: number, count: number, d: Float64Array, c: Float64Array): void {
  const c0=c[0],c1=c[1],c2=c[2],c3=c[3],c4=c[4],c5=c[5],c6=c[6];
  for (let k = 0, i = i0, o = 0; k < count; k++, i++, o += 2) {
    d[o] = s[i];
    d[o + 1] = c0*(s[i]+s[i+1])+c1*(s[i-1]+s[i+2])+c2*(s[i-2]+s[i+3])+c3*(s[i-3]+s[i+4])+c4*(s[i-4]+s[i+5])+c5*(s[i-5]+s[i+6])+c6*(s[i-6]+s[i+7]);
  }
}
/** Unrolled K=7 decimation: d[o0+k] ← ½·s[i] + Σ…, i = i0 + 2k. */
function dn7(s: Float64Array, i0: number, count: number, d: Float64Array | Float32Array, o0: number, c: Float64Array): void {
  const c0=c[0],c1=c[1],c2=c[2],c3=c[3],c4=c[4],c5=c[5],c6=c[6];
  for (let k = 0, i = i0; k < count; k++, i += 2) {
    d[o0 + k] = 0.5 * s[i] + c0*(s[i-1]+s[i+1])+c1*(s[i-3]+s[i+3])+c2*(s[i-5]+s[i+5])+c3*(s[i-7]+s[i+7])+c4*(s[i-9]+s[i+9])+c5*(s[i-11]+s[i+11])+c6*(s[i-13]+s[i+13]);
  }
}

export class Oversampler {
  readonly latency = 0;
  private readonly st: Stage[];
  private scratch: Float64Array[] = [];
  constructor(readonly factor: 2 | 4 = 4) {
    this.st = stages().slice(0, factor === 4 ? 2 : 1);
  }

  private buf(level: number, len: number): Float64Array {
    const b = this.scratch[level];
    if (b && b.length >= len) return b;
    return (this.scratch[level] = new Float64Array(Math.max(len, (b?.length ?? 0) * 2)));
  }

  /**
   * Upsample `input`, apply `shape` to the high-rate signal block by block, decimate into `out`
   * (length n; must not alias `input`: neighbouring blocks read input context). With `silence` ≥ 0 and a shaper
   * that maps 0 → 0, blocks whose input (incl. filter context) is within ±silence are output as
   * exact zeros without any filtering or shaping.
   */
  run(input: Float32Array, shape: BlockShaper, out: Float32Array = new Float32Array(input.length), silence = -1): Float32Array {
    const n = input.length;
    const S = this.st.length;
    const lo = new Array<number>(S + 1);
    const hi = new Array<number>(S + 1);
    const ulo = new Array<number>(S + 1);
    const uhi = new Array<number>(S + 1);
    const arr: Float64Array[] = new Array(S + 1);
    for (let m0 = 0; m0 < n; m0 += BLOCK) {
      const m1 = Math.min(n, m0 + BLOCK);
      // Ranges needed by the decimation chain (all even above level 0).
      lo[0] = m0;
      hi[0] = m1;
      for (let l = 0; l < S; l++) {
        lo[l + 1] = 2 * lo[l] - 2 * this.st[l].K;
        hi[l + 1] = 2 * hi[l] + 2 * this.st[l].K;
      }
      // Ranges the upsampling chain must produce (top level = what the decimator reads).
      ulo[S] = lo[S];
      uhi[S] = hi[S];
      for (let l = S - 1; l >= 0; l--) {
        ulo[l] = ulo[l + 1] / 2 - this.st[l].K;
        uhi[l] = uhi[l + 1] / 2 + this.st[l].K;
        if (l > 0) {
          ulo[l] -= ulo[l] & 1;
          uhi[l] += uhi[l] & 1;
        }
      }
      // Level 0: input with zeros outside [0, n).
      const x0 = ulo[0];
      const len0 = uhi[0] - x0;
      const a0 = this.buf(0, len0);
      const s0 = Math.max(0, x0);
      const s1 = Math.min(n, uhi[0]);
      let loud = silence < 0;
      a0.fill(0, 0, len0);
      for (let i = s0; i < s1; i++) {
        const v = input[i];
        a0[i - x0] = v;
        if (!loud && (v > silence || v < -silence)) loud = true;
      }
      if (!loud) {
        out.fill(0, m0, m1);
        continue;
      }
      arr[0] = a0;
      // Up chain.
      for (let l = 0; l < S; l++) {
        const { up, K } = this.st[l];
        const src = arr[l];
        const so = ulo[l];
        const q0 = ulo[l + 1];
        const q1 = uhi[l + 1];
        const dst = this.buf(l + 1, q1 - q0);
        interpolate(src, (q0 >> 1) - so, (q1 - q0) >> 1, dst, up, K);
        arr[l + 1] = dst;
      }
      shape(arr[S], hi[S] - lo[S], lo[S]);
      // Down chain.
      for (let l = S - 1; l >= 0; l--) {
        const { dn, K } = this.st[l];
        const src = arr[l + 1];
        const so = lo[l + 1];
        const p0 = lo[l];
        const p1 = hi[l];
        if (l === 0) decimate(src, 2 * p0 - so, p1 - p0, out, p0, dn, K);
        else {
          const dst = this.buf(l, p1 - p0);
          decimate(src, 2 * p0 - so, p1 - p0, dst, 0, dn, K);
          arr[l] = dst;
        }
      }
    }
    return out;
  }

  /** Per-sample callback form; the callback index is in the oversampled domain (negative in the pre-roll).
   * The callback must be memoryless: samples near block edges may be evaluated more than once. */
  process(input: Float32Array, nonlinear: (sample: number, highRateIndex: number) => number): Float32Array {
    return this.run(input, (v, len, start) => {
      for (let k = 0; k < len; k++) {
        const y = nonlinear(v[k], start + k);
        v[k] = Number.isFinite(y) ? y : 0;
      }
    });
  }
}
