// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Band-limited oscillators: sine, triangle (BLAMP), saw / square / pulse (BLEP), supersaw.
 * Per-sample frequency (freq Param + pitch semitones + fine cents), unison with equal-power
 * stereo spread, slow analog drift, random start phase by default.
 */
import type { OscSource } from '../spec/schema';
import { makeStereo, type RenderContext, type Stereo } from '../types';
import type { Rng } from '../rng';
import { num, paramArray } from '../render/params';
import { addBlamp, addBlep } from './blep';
import { flush, freqArray, panGains } from './common';

export type OscWave = 'sine' | 'triangle' | 'saw' | 'square' | 'pulse';

const CENT_LN = Math.LN2 / 1200;

/** 2^(c/1200). Detune/drift offsets are small (|c| < ~60 cents): a degree-6 Taylor polynomial of
 * e^y is accurate to < 5e-15 relative there and much cheaper than Math.pow/exp; larger offsets
 * fall back to Math.exp. */
export function centsRatio(c: number): number {
  const y = c * CENT_LN;
  if (y > 0.03 || y < -0.03) return Math.exp(y);
  return 1 + y * (1 + y * (0.5 + y * (1 / 6 + y * (1 / 24 + y * (1 / 120 + y * (1 / 720))))));
}

/**
 * Render one band-limited oscillator voice into `out` (which is zeroed first).
 * `freq` is per-sample Hz; `ratio` multiplies it; `cents` (optional, per-sample) adds detune/drift.
 * Returns the final phase. Exported for reuse (e.g. music voices, LFO-rate sources).
 */
export function renderOscVoice(
  wave: OscWave,
  freq: Float32Array,
  sampleRate: number,
  out: Float32Array,
  opts: { phase?: number; ratio?: number; cents?: Float32Array | null; pulseWidth?: Float32Array | null } = {},
): number {
  const n = out.length;
  out.fill(0);
  const ratio = (opts.ratio ?? 1) / sampleRate;
  const cents = opts.cents ?? null;
  const pwArr = opts.pulseWidth ?? null;
  let p = opts.phase ?? 0;
  p -= Math.floor(p);
  const TWO_PI = 2 * Math.PI;
  const dtAt = (i: number): number => {
    let dt = freq[i] * ratio;
    if (cents) dt *= centsRatio(cents[i]);
    return dt > 0.45 ? 0.45 : dt > 0 ? dt : 0;
  };

  switch (wave) {
    case 'sine':
      for (let i = 0; i < n; i++) {
        out[i] = Math.sin(TWO_PI * p);
        p += dtAt(i);
        if (p >= 1) p -= 1;
      }
      break;
    case 'saw':
      for (let i = 0; i < n; i++) {
        out[i] += 2 * p - 1;
        const dt = dtAt(i);
        let pn = p + dt;
        if (pn >= 1) {
          addBlep(out, i + (1 - p) / dt, -2);
          pn -= 1;
        }
        p = pn;
      }
      break;
    case 'triangle':
      for (let i = 0; i < n; i++) {
        out[i] += p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
        const dt = dtAt(i);
        let pn = p + dt;
        if (p < 0.5 && pn >= 0.5) addBlamp(out, i + (0.5 - p) / dt, -8 * dt);
        if (pn >= 1) {
          addBlamp(out, i + (1 - p) / dt, 8 * dt);
          pn -= 1;
          if (pn >= 0.5) addBlamp(out, i + (1.5 - p) / dt, -8 * dt);
        }
        p = pn;
      }
      break;
    case 'square':
    case 'pulse': {
      for (let i = 0; i < n; i++) {
        let w = wave === 'square' || !pwArr ? 0.5 : pwArr[i];
        if (!(w >= 0.01)) w = 0.01;
        else if (w > 0.99) w = 0.99;
        out[i] += (p < w ? 1 : -1) - (2 * w - 1); // DC-free
        const dt = dtAt(i);
        let pn = p + dt;
        if (p < w && pn >= w) addBlep(out, i + (w - p) / dt, -2);
        if (pn >= 1) {
          addBlep(out, i + (1 - p) / dt, 2);
          pn -= 1;
          if (pn >= w) addBlep(out, i + (1 + w - p) / dt, -2);
        }
        p = pn;
      }
      break;
    }
  }
  return p;
}

/** Slow smoothed-random pitch wander in cents (cosine-interpolated random targets). */
function driftCurve(out: Float32Array, amount: number, sr: number, rng: Rng): void {
  const n = out.length;
  let a = rng.gauss() * amount * 0.5;
  let i = 0;
  while (i < n) {
    const seg = Math.max(1, Math.round(sr * rng.range(0.15, 0.5)));
    const b = rng.gauss() * amount * 0.5;
    const end = Math.min(n, i + seg);
    // cos(π·(k−i)/seg) by rotating a unit phasor (error grows ~k·ε, ≤ 1e-11 per segment)
    // instead of a Math.cos per sample.
    const th = Math.PI / seg;
    const C = Math.cos(th);
    const Sn = Math.sin(th);
    let c = 1;
    let s = 0;
    const d = b - a;
    for (let k = i; k < end; k++) {
      out[k] = a + d * (0.5 - 0.5 * c);
      const cn = c * C - s * Sn;
      s = s * C + c * Sn;
      c = cn;
    }
    a = b;
    i = end;
  }
}

/** Adam Szabo's measured JP-8000 supersaw detune offsets (relative frequency, max ≈ ±0.11). */
const SUPERSAW_OFFSETS = [-0.11002313, -0.06288439, -0.01952356, 0, 0.01991221, 0.06216538, 0.10745242];

interface VoiceSpec {
  cents: number;
  pan: number;
  gain: number;
}

export function renderOsc(src: OscSource, ctx: RenderContext, n: number): Stereo {
  const sr = ctx.sampleRate;
  const out = makeStereo(n, sr);
  if (n <= 0) return out;
  const rng = ctx.rng.fork('osc');
  const f = freqArray(src, ctx, n, 440, 'osc');
  const isSuper = src.wave === 'supersaw';
  const wave: OscWave = isSuper ? 'saw' : (src.wave as OscWave);
  const pw = src.wave === 'pulse' ? paramArray(src.pulseWidth, n, sr, { def: 0.5, tempo: ctx.tempo, salt: 21 }) : null;
  const drift = Math.max(0, num(src.drift, 0));
  const spread = Math.min(1, Math.max(0, num(src.unison?.spread, 0.8)));

  // Voice layout.
  const voices: VoiceSpec[] = [];
  if (isSuper) {
    const detune = Math.max(0, num(src.unison?.detune, 45)); // total spread in cents
    const mix = 0.5; // Szabo's mix curves at 0.5: centre ≈ 0.72, sides ≈ 0.50
    const centreGain = -0.55366 * mix + 0.99785;
    const sideGain = -0.73764 * mix * mix + 1.2841 * mix + 0.044372;
    const norm = 1 / Math.sqrt(centreGain * centreGain + 6 * sideGain * sideGain);
    const pans = [-1, 0.66, -0.33, 0, 0.33, -0.66, 1];
    for (let v = 0; v < 7; v++) {
      const rel = SUPERSAW_OFFSETS[v] / 0.11002313; // -1..~1
      voices.push({ cents: (rel * detune) / 2, pan: pans[v] * spread, gain: (v === 3 ? centreGain : sideGain) * norm });
    }
  } else {
    const nv = Math.max(1, Math.min(16, Math.round(src.unison?.voices ?? 1)));
    const detune = Math.max(0, num(src.unison?.detune, 15));
    for (let v = 0; v < nv; v++) {
      const x = nv === 1 ? 0 : v / (nv - 1) - 0.5; // detune position -0.5..0.5
      // Pan slots alternate outside-in (L, R, L, R ...) so neighbouring detunes sit on opposite sides.
      const slot = v % 2 === 0 ? v / 2 : nv - 1 - (v - 1) / 2;
      const pan = nv === 1 ? 0 : (2 * slot) / (nv - 1) - 1;
      voices.push({ cents: x * detune, pan: pan * spread, gain: 1 / Math.sqrt(nv) });
    }
  }

  const tmp = new Float32Array(n);
  const cents = new Float32Array(n);
  const fixedPhase = typeof src.phase === 'number' ? src.phase : undefined;
  voices.forEach((vs, v) => {
    const vr = rng.fork(v);
    const phase = fixedPhase ?? vr.next();
    let centsArr: Float32Array | null = null;
    if (drift > 0 || vs.cents !== 0) {
      if (drift > 0) driftCurve(cents, drift, sr, vr.fork('drift'));
      else cents.fill(0);
      if (vs.cents !== 0) for (let i = 0; i < n; i++) cents[i] += vs.cents;
      centsArr = cents;
    }
    renderOscVoice(wave, f, sr, tmp, { phase, cents: centsArr, pulseWidth: pw });
    const [gl, gr] = panGains(vs.pan);
    const a = vs.gain * gl;
    const b = vs.gain * gr;
    for (let i = 0; i < n; i++) {
      out.L[i] += tmp[i] * a;
      out.R[i] += tmp[i] * b;
    }
  });

  if (isSuper) {
    // JP-8000 style pitch-tracking highpass (one-pole TPT at half the fundamental) thins the mud.
    let sl = 0;
    let srr = 0;
    let G = 0;
    for (let i = 0; i < n; i++) {
      if ((i & 15) === 0) {
        const g = Math.tan((Math.PI * Math.min(0.45 * sr, Math.max(5, 0.5 * f[i]))) / sr);
        G = g / (1 + g);
      }
      const vl = (out.L[i] - sl) * G;
      const lpl = vl + sl;
      sl = flush(lpl + vl);
      out.L[i] -= lpl;
      const vr = (out.R[i] - srr) * G;
      const lpr = vr + srr;
      srr = flush(lpr + vr);
      out.R[i] -= lpr;
    }
  }
  return out;
}
