// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * FM (phase-modulation) synthesis, rendered at 2x the output rate and decimated with a linear-
 * phase FIR, so bright high-index tones don't fold back as inharmonic aliasing.
 *
 * Index semantics: an operator's output is `index · wave(phase)` in radians, added to the phase
 * of its target — so `index` is the classic FM modulation index β (sidebands up to ≈ β+1 deep,
 * independent of pitch). 0 = pure carrier, 1-3 = warm, 5+ = harsh/metallic.
 *
 * Non-sine waves use closed-form band-limited series (geometric harmonic roll-off chosen from the
 * operator's frequency), which stay smooth under phase modulation.
 */
import type { FmSource } from '../spec/schema';
import { makeStereo, type RenderContext, type Stereo } from '../types';
import { num, paramArray } from '../render/params';
import { dcBlock, decimate2, flush, freqArray } from './common';

type FmWave = 'sine' | 'triangle' | 'saw' | 'square';
const WAVE_CODE: Record<FmWave, number> = { sine: 0, triangle: 1, saw: 2, square: 3 };
const TWO_PI = 2 * Math.PI;
const INV_TWO_PI = 1 / TWO_PI;

/** Harmonic roll-off factor so harmonics reach -40 dB around the base-rate Nyquist. */
function rolloff(f: number, sr: number): number {
  if (!(f > 0)) return 0.9;
  const nh = (0.45 * sr) / f;
  const a = Math.pow(0.01, 1 / Math.max(1, nh));
  return a > 0.985 ? 0.985 : a;
}

function waveAt(code: number, x: number, a: number): number {
  switch (code) {
    case 0:
      return Math.sin(x);
    case 1: {
      let p = x * INV_TWO_PI;
      p -= Math.floor(p);
      // Triangle starting at 0 like sine: 0 → 1 at p=.25 → -1 at .75.
      return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    }
    case 2: {
      // Σ aⁿ sin(nx)/n = atan(a sin x / (1 − a cos x)) → (π − x)/2 as a → 1.
      return (2 / Math.PI) * Math.atan2(a * Math.sin(x), 1 - a * Math.cos(x));
    }
    default: {
      // Odd harmonics: Σ aⁿ sin(nx)/n (n odd) = ½ atan(2a sin x / (1 − a²)).
      return (2 / Math.PI) * Math.atan((2 * a * Math.sin(x)) / (1 - a * a));
    }
  }
}

export function renderFm(src: FmSource, ctx: RenderContext, n: number): Stereo {
  const sr = ctx.sampleRate;
  const out = makeStereo(n, sr);
  if (n <= 0) return out;
  const sr2 = 2 * sr;
  const n2 = 2 * n;
  const fc = freqArray(src, ctx, n, 440, 'fm');
  const ops = src.operators.map((op, k) => ({
    ratio: num(op.ratio, 1),
    fixed: op.fixed !== undefined ? num(op.fixed) : undefined,
    index: paramArray(op.index, n, sr, { def: 0, tempo: ctx.tempo, salt: 31 + k }),
    fb: Math.min(1, Math.max(0, num(op.feedback, 0))) * Math.PI * 0.5,
    code: WAVE_CODE[(op.wave ?? 'sine') as FmWave],
    phase: 0,
    y1: 0,
    y2: 0,
    a: 0.9,
  }));
  const K = ops.length;
  const stack = (src.algorithm ?? 'stack') === 'stack';
  const carrierCode = WAVE_CODE[(src.wave ?? 'sine') as FmWave];
  let carrierA = 0.9;
  let phc = 0;
  const hi = 0.48 * sr2;
  const x2 = new Float32Array(n2);

  for (let j = 0; j < n2; j++) {
    const i = j >> 1;
    // Interpolate the carrier frequency at odd sub-samples.
    const f0 = (j & 1) === 0 || i + 1 >= n ? fc[i] : 0.5 * (fc[i] + fc[i + 1]);
    if ((j & 31) === 0) {
      carrierA = rolloff(f0, sr);
      for (let k = 0; k < K; k++) {
        const o = ops[k];
        o.a = rolloff(o.fixed ?? o.ratio * f0, sr);
      }
    }
    let mod = 0;
    let sum = 0;
    for (let k = K - 1; k >= 0; k--) {
      const o = ops[k];
      let f = o.fixed ?? o.ratio * f0;
      if (f > hi) f = hi;
      else if (f < 0) f = 0;
      const arg = TWO_PI * o.phase + (stack ? mod : 0) + o.fb * (o.y1 + o.y2);
      const y = waveAt(o.code, arg, o.a);
      o.y2 = o.y1;
      o.y1 = flush(y);
      const v = o.index[i] * y;
      if (stack) mod = v;
      else sum += v;
      o.phase += f / sr2;
      if (o.phase >= 1) o.phase -= Math.floor(o.phase);
    }
    x2[j] = waveAt(carrierCode, TWO_PI * phc + (stack ? mod : sum), carrierA);
    phc += f0 / sr2;
    if (phc >= 1) phc -= Math.floor(phc);
  }
  decimate2(x2, out.L);
  dcBlock(out.L, sr);
  out.R.set(out.L);
  return out;
}
