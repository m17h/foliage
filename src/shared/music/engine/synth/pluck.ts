// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Plucked string: extended Karplus-Strong (Jaffe & Smith).
 *
 *  loop:  y[n] = exc[n] + g · AP(LP(y[n − N]))
 *   - LP: two-tap loop lowpass (1−s) + s·z⁻¹; s from brightness (bright = little HF loss/round trip).
 *   - AP: first-order allpass whose phase delay *at the fundamental* makes the total loop delay
 *         exactly sr/f — accurate tuning even for high notes.
 *   - g: per-period gain so the fundamental decays 60 dB in `decay` seconds (compensating the
 *        LP's attenuation at f0).
 *  Excitation: one period of noise, lowpassed by brightness, with a pick-position comb
 *  (x[n] − x[n−P], P = pick·period) that notches harmonics like a real pluck point.
 *  Pitch automation switches to a time-varying cubic Lagrange fractional delay (glide-safe).
 *  Optional body: a few resonant bandpasses modelling guitar / harp / koto bodies.
 */
import type { PluckSource } from '../spec/schema';
import { makeStereo, type RenderContext, type Stereo } from '../types';
import { num } from '../render/params';
import { Biquad, dcBlock, flush, freqArray } from './common';

/** Seconds the string rings (≈ -60 dB). */
export function pluckRingTime(src: PluckSource): number {
  return Math.max(0.01, num(src.decay, 1.5));
}

const BODIES: Record<string, [number, number, number][]> = {
  // [freq Hz, Q, gain]
  guitar: [
    [98, 8, 0.7],
    [204, 10, 0.55],
    [390, 6, 0.35],
    [780, 4, 0.2],
    [2800, 1.5, 0.12],
  ],
  harp: [
    [140, 5, 0.4],
    [320, 6, 0.4],
    [700, 4, 0.25],
    [1600, 2, 0.15],
  ],
  koto: [
    [170, 7, 0.5],
    [360, 8, 0.45],
    [950, 5, 0.3],
    [2200, 3, 0.2],
    [4200, 2, 0.12],
  ],
};

export function renderPluck(src: PluckSource, ctx: RenderContext, n: number): Stereo {
  const sr = ctx.sampleRate;
  const out = makeStereo(n, sr);
  if (n <= 0) return out;
  const rng = ctx.rng.fork('pluck');
  const f = freqArray(src, ctx, n, 220, 'pluck', 0.24);
  for (let i = 0; i < n; i++) if (f[i] < 20) f[i] = 20;
  const T = pluckRingTime(src);
  const bright = Math.min(1, Math.max(0, num(src.brightness, 0.6)));
  const pick = Math.min(0.95, Math.max(0.02, num(src.pick, 0.25)));
  let fmin = Infinity;
  let fmax = 0;
  for (let i = 0; i < n; i++) {
    if (f[i] < fmin) fmin = f[i];
    if (f[i] > fmax) fmax = f[i];
  }
  const dynamic = fmax - fmin > 1e-6 * fmax;

  // Loop lowpass amount from brightness, limited so the requested decay stays reachable at the
  // highest pitch: |H(ω0)|² = 1 − 2s(1−s)(1−cos ω0) must be ≥ ρ² (ρ = per-period decay), since
  // the loop gain g can't exceed 1 without making DC unstable.
  let s = 0.5 - 0.45 * bright;
  {
    const w0 = (2 * Math.PI * fmax) / sr;
    const rho = Math.pow(10, -3 / (T * fmax));
    const c = (1 - rho * rho) / (2 * (1 - Math.cos(w0)));
    if (c < 0.25) s = Math.min(s, Math.max(0.005, (1 - Math.sqrt(1 - 4 * c)) / 2));
  }

  // ── excitation ──
  const period = sr / f[0];
  const E = Math.max(2, Math.round(period));
  const exc = new Float32Array(Math.min(n, E));
  const fcExc = 600 + 16000 * bright * bright;
  const aExc = Math.exp((-2 * Math.PI * fcExc) / sr);
  let lpState = 0;
  for (let k = 0; k < exc.length; k++) {
    lpState = aExc * lpState + (1 - aExc) * (rng.next() * 2 - 1);
    exc[k] = lpState;
  }
  let mean = 0;
  for (let k = 0; k < exc.length; k++) mean += exc[k];
  mean /= exc.length;
  for (let k = 0; k < exc.length; k++) exc[k] -= mean;
  const P = Math.max(1, Math.round(pick * E));
  for (let k = exc.length - 1; k >= P; k--) exc[k] -= exc[k - P];
  let peak = 0;
  for (let k = 0; k < exc.length; k++) peak = Math.max(peak, Math.abs(exc[k]));
  if (peak > 0) for (let k = 0; k < exc.length; k++) exc[k] *= 0.6 / peak;

  // ── loop ──
  let size = 1;
  while (size < sr / fmin + 8) size <<= 1;
  const mask = size - 1;
  const buf = new Float64Array(size);
  let w = 0;
  let vPrev = 0;
  let lpPrev = 0;
  let apPrev = 0;
  const y = out.L;

  const loopGain = (fr: number, w0: number): number => {
    const mag = Math.sqrt((1 - s) * (1 - s) + s * s + 2 * s * (1 - s) * Math.cos(w0));
    const g = Math.pow(10, -3 / (T * fr)) / Math.max(1e-6, mag);
    return g > 0.99999 ? 0.99999 : g;
  };

  if (!dynamic) {
    const fr = f[0];
    const d = sr / fr;
    const w0 = (2 * Math.PI * fr) / sr;
    // Exact phase delay of the loop lowpass at the fundamental.
    const tauLp = Math.atan2(s * Math.sin(w0), 1 - s + s * Math.cos(w0)) / w0;
    const N = Math.max(1, Math.floor(d - tauLp - 0.5));
    const tau = d - tauLp - N; // allpass phase delay at w0, in [0.5, 1.5)
    const a = Math.sin((w0 * (1 - tau)) / 2) / Math.sin((w0 * (1 + tau)) / 2);
    const g = loopGain(fr, w0);
    for (let i = 0; i < n; i++) {
      const v = buf[(w - N) & mask];
      const lp = (1 - s) * v + s * vPrev;
      vPrev = v;
      const ap = a * lp + lpPrev - a * apPrev;
      lpPrev = lp;
      apPrev = flush(ap);
      const yi = (i < exc.length ? exc[i] : 0) + g * ap;
      buf[w & mask] = yi;
      w++;
      y[i] = yi;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const fr = f[i];
      const w0 = (2 * Math.PI * fr) / sr;
      const D = Math.max(3, sr / fr - s); // read delay (LP adds ~s samples)
      const pos = w - D;
      const ip = Math.floor(pos);
      const t = pos - ip;
      const xm1 = buf[(ip - 1) & mask];
      const x0 = buf[ip & mask];
      const x1 = buf[(ip + 1) & mask];
      const x2 = buf[(ip + 2) & mask];
      // Cubic Lagrange interpolation at fractional offset t from x0.
      const v =
        ((-t * (t - 1) * (t - 2)) / 6) * xm1 +
        (((t + 1) * (t - 1) * (t - 2)) / 2) * x0 +
        ((-(t + 1) * t * (t - 2)) / 2) * x1 +
        (((t + 1) * t * (t - 1)) / 6) * x2;
      const lp = (1 - s) * v + s * vPrev;
      vPrev = v;
      const g = loopGain(fr, w0);
      const yi = (i < exc.length ? exc[i] : 0) + g * flush(lp);
      buf[w & mask] = yi;
      w++;
      y[i] = yi;
    }
  }

  // ── body ──
  const body = src.body && src.body !== 'none' ? BODIES[src.body] : undefined;
  if (body) {
    const filters = body.map(([bf, q]) => new Biquad().bandpass(bf, q, sr));
    for (let i = 0; i < n; i++) {
      const x = y[i];
      let acc = 0.6 * x;
      for (let k = 0; k < filters.length; k++) acc += body[k][2] * filters[k].process(x);
      y[i] = acc;
    }
  }
  dcBlock(y, sr);
  out.R.set(y);
  return out;
}
