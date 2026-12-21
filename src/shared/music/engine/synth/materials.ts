// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Modal material tables: mode frequency ratios (relative to the `freq` of the modal source),
 * relative gains, fundamental decay (T60 seconds) and damping exponent α (mode k decays in
 * T0 · ratioₖ^−α, so higher modes die faster; large α = strongly damped highs, like wood).
 *
 * Sources: free-free beam (Euler-Bernoulli: 1, 2.756, 5.404, 8.933, 13.34, 18.64); ideal
 * circular membrane (Bessel zeros j_mn / j_01); church bell partials (hum, prime, tierce, quint,
 * nominal, ...); the rest are measured/approximated tables typical of small objects.
 */

export interface Material {
  ratios: number[];
  gains: number[];
  /** T60 of the reference (ratio 1) mode, seconds. */
  decay: number;
  /** Decay exponent: Tₖ = decay · ratioₖ^−α. */
  damping: number;
}

export const MATERIALS: Record<string, Material> = {
  metal: {
    // Dense, inharmonic plate-like spectrum.
    ratios: [1, 1.47, 2.09, 2.56, 2.93, 3.6, 4.15, 4.78, 5.41, 5.93, 6.7, 7.45, 8.2, 9.3, 10.6, 12.1],
    gains: [1, 0.8, 0.75, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.27, 0.24, 0.2, 0.17, 0.14, 0.12],
    decay: 2.2,
    damping: 0.35,
  },
  bar: {
    ratios: [1, 2.756, 5.404, 8.933, 13.344, 18.638],
    gains: [1, 0.55, 0.3, 0.18, 0.1, 0.06],
    decay: 1.2,
    damping: 0.7,
  },
  membrane: {
    ratios: [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.6, 3.652, 4.06, 4.154],
    gains: [1, 0.8, 0.65, 0.55, 0.5, 0.4, 0.35, 0.3, 0.28, 0.25, 0.2, 0.18],
    decay: 0.45,
    damping: 0.9,
  },
  bell: {
    // hum, prime, tierce (minor third), quint, nominal, superquint-ish, ... (freq = prime)
    ratios: [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166, 5.433, 6.796],
    gains: [0.55, 0.75, 0.65, 0.35, 1, 0.45, 0.35, 0.3, 0.25, 0.18, 0.12],
    decay: 3.5,
    damping: 0.55,
  },
  glass: {
    ratios: [1, 2.32, 4.25, 6.63, 9.38, 12.4],
    gains: [1, 0.5, 0.3, 0.2, 0.12, 0.08],
    decay: 1.8,
    damping: 0.45,
  },
  wood: {
    ratios: [1, 2.57, 4.2, 5.93, 7.6, 9.9],
    gains: [1, 0.45, 0.3, 0.2, 0.12, 0.07],
    decay: 0.1,
    damping: 1.3,
  },
  plastic: {
    ratios: [1, 1.73, 2.65, 3.95, 5.2, 6.9],
    gains: [1, 0.55, 0.35, 0.22, 0.12, 0.07],
    decay: 0.07,
    damping: 1.0,
  },
  stone: {
    ratios: [1, 1.62, 2.41, 3.37, 4.51, 5.82, 7.3],
    gains: [1, 0.7, 0.5, 0.35, 0.25, 0.16, 0.1],
    decay: 0.05,
    damping: 0.8,
  },
  ceramic: {
    ratios: [1, 2.23, 3.58, 5.1, 6.84, 8.75, 11.1],
    gains: [1, 0.65, 0.45, 0.3, 0.2, 0.12, 0.08],
    decay: 0.5,
    damping: 0.6,
  },
};
