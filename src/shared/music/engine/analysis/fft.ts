// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Windowed spectra for analysis. */
import { FFT } from '../dsp/fft';

const plans = new Map<number, FFT>();

/** In-place complex FFT. The length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  let plan = plans.get(re.length);
  if (!plan) plans.set(re.length, (plan = new FFT(re.length)));
  plan.forward(re, im);
}

const hannCache = new Map<number, Float64Array>();
export function hann(n: number): Float64Array {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    hannCache.set(n, w);
  }
  return w;
}

/**
 * Power spectrum (|X|², bins 0..n/2) of a windowed frame of `x` starting at `start`
 * (zero-padded past the end). Writes into `out` (length n/2+1).
 */
export function framePower(x: Float32Array, start: number, n: number, out: Float64Array, re: Float64Array = new Float64Array(n), im: Float64Array = new Float64Array(n)): void {
  const w = hann(n);
  const from = Math.min(n, Math.max(0, -start));
  const to = Math.max(from, Math.min(n, x.length - start));
  re.fill(0, 0, from);
  for (let i = from; i < to; i++) re[i] = x[start + i] * w[i];
  re.fill(0, to);
  im.fill(0);
  fft(re, im);
  for (let k = 0; k <= n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k];
}
