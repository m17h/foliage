// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Kaiser-windowed half-band lowpass design (cutoff at a quarter of the sample rate). */

export function besselI0(x: number): number {
  let s = 1;
  let t = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 100; k++) {
    t *= q / (k * k);
    s += t;
    if (t < 1e-18 * s) break;
  }
  return s;
}

/**
 * Half-band FIR of `taps` (= 4k+3) coefficients: centre ½, zeros at even offsets, unity DC gain.
 * Returns only the nonzero side taps h[c+1], h[c+3], … (one side; the filter is symmetric).
 */
export function kaiserHalfband(taps: number, beta: number): Float64Array {
  if ((taps - 3) % 4 !== 0) throw new Error('half-band length must be 4k+3');
  const c = (taps - 1) / 2;
  const K = (c + 1) / 2;
  const side = new Float64Array(K);
  const i0b = besselI0(beta);
  let sum = 0;
  for (let j = 0; j < K; j++) {
    const x = 2 * j + 1;
    const r = x / c;
    const sinc = Math.sin((Math.PI * x) / 2) / (Math.PI * x);
    side[j] = (sinc * besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r)))) / i0b;
    sum += side[j];
  }
  // Unity DC gain: ½ + 2·Σside = 1.
  for (let j = 0; j < K; j++) side[j] *= 0.25 / sum;
  return side;
}

/** Full impulse response of a half-band built from its side taps (for analysis/tests). */
export function halfbandImpulse(side: Float64Array): Float64Array {
  const K = side.length;
  const c = 2 * K - 1;
  const h = new Float64Array(2 * c + 1);
  h[c] = 0.5;
  for (let j = 0; j < K; j++) h[c + 2 * j + 1] = h[c - 2 * j - 1] = side[j];
  return h;
}
