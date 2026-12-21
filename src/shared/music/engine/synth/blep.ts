// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Band-limited step (BLEP) and ramp (BLAMP) corrections.
 *
 * Because we render offline into whole buffers, we can use *linear-phase* residuals that extend
 * both before and after a discontinuity (no minimum-phase approximation, no latency). A naive
 * waveform plus `amp · residual(t − tc)` around each discontinuity at fractional time tc equals the
 * ideal continuous waveform low-passed by a Kaiser-windowed sinc and then sampled — aliasing is
 * suppressed to the kernel's stopband (~-80 dB) instead of PolyBLEP's ~-40 dB.
 *
 * The tables hold the *continuous* band-limited step / ramp; the naive step/ramp is subtracted
 * analytically, so table interpolation never straddles the jump at t = 0 (which would mis-correct
 * discontinuities that land within a table step of a sample instant).
 *
 * Kernel: half-width Z samples, cutoff at CUTOFF·Nyquist; the transition band ends just above
 * Nyquist, so any folded energy lands above ~19 kHz and is tiny.
 */

export const BLEP_Z = 16; // half-width in samples
const OS = 128; // table entries per sample
const CUTOFF = 0.84; // fraction of Nyquist
const BETA = 8.3;

function besselI0(x: number): number {
  let s = 1;
  let t = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 60; k++) {
    t *= q / (k * k);
    s += t;
    if (t < 1e-17 * s) break;
  }
  return s;
}

const N = 2 * BLEP_Z * OS + 1; // entries for t = -Z .. +Z
/** Band-limited unit step bl(t), t = -Z + j/OS: 0 → 1 (continuous). */
export const blepTable = new Float64Array(N + 1);
/** Band-limited ramp ∫bl: 0 → Z (continuous). */
export const blampTable = new Float64Array(N + 1);

(function build() {
  const h = new Float64Array(N);
  const i0b = besselI0(BETA);
  for (let j = 0; j < N; j++) {
    const t = -BLEP_Z + j / OS;
    const x = Math.PI * CUTOFF * t;
    const sinc = t === 0 ? 1 : Math.sin(x) / x;
    const r = t / BLEP_Z;
    h[j] = CUTOFF * sinc * (besselI0(BETA * Math.sqrt(Math.max(0, 1 - r * r))) / i0b);
  }
  // Integrate (trapezoid) → band-limited step, normalised to end at exactly 1.
  const step = new Float64Array(N);
  let acc = 0;
  for (let j = 1; j < N; j++) {
    acc += (h[j - 1] + h[j]) / (2 * OS);
    step[j] = acc;
  }
  const total = step[N - 1];
  for (let j = 0; j < N; j++) blepTable[j] = step[j] / total;
  // Integrate again → band-limited ramp; remove drift so it ends exactly at t = +Z.
  acc = 0;
  for (let j = 1; j < N; j++) {
    acc += (blepTable[j - 1] + blepTable[j]) / (2 * OS);
    blampTable[j] = acc;
  }
  const drift = blampTable[N - 1] - BLEP_Z;
  for (let j = 0; j < N; j++) blampTable[j] -= (drift * j) / (N - 1);
  blepTable[N] = 1;
  blampTable[N] = BLEP_Z + 1 / OS;
})();

/**
 * Add `amp` × BLEP residual for a discontinuity at fractional sample time `tc` into `out`.
 * Samples at index k >= tc must already include the jump (naive waveform convention).
 */
export function addBlep(out: Float32Array, tc: number, amp: number): void {
  const k0 = Math.max(0, Math.ceil(tc - BLEP_Z));
  const k1 = Math.min(out.length - 1, Math.floor(tc + BLEP_Z));
  for (let k = k0; k <= k1; k++) {
    const t = k - tc;
    const u = (t + BLEP_Z) * OS;
    const j = u | 0;
    const bl = blepTable[j] + (u - j) * (blepTable[j + 1] - blepTable[j]);
    out[k] += amp * (bl - (t >= 0 ? 1 : 0));
  }
}

/** Add `slopeChange` (value units per sample) × BLAMP residual for a corner at time `tc`. */
export function addBlamp(out: Float32Array, tc: number, slopeChange: number): void {
  const k0 = Math.max(0, Math.ceil(tc - BLEP_Z));
  const k1 = Math.min(out.length - 1, Math.floor(tc + BLEP_Z));
  for (let k = k0; k <= k1; k++) {
    const t = k - tc;
    const u = (t + BLEP_Z) * OS;
    const j = u | 0;
    const bl = blampTable[j] + (u - j) * (blampTable[j + 1] - blampTable[j]);
    out[k] += slopeChange * (bl - (t > 0 ? t : 0));
  }
}
