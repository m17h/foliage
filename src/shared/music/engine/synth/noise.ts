// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Noise colours. Steady colours (white/pink/brown/blue/violet) are normalised to ≈ -12 dBFS RMS
 * so switching colour doesn't change loudness wildly; sparse colours (velvet/crackle) use a
 * fixed impulse amplitude scale.
 *
 *  white  : flat.
 *  pink   : -3 dB/oct (Paul Kellet's refined 7-pole filter) — wind, surf, natural beds.
 *  brown  : -6 dB/oct (leaky integrator) — rumble, distant thunder.
 *  blue   : +3 dB/oct (differentiated pink) — hiss, spray.
 *  violet : +6 dB/oct (differentiated white) — sizzle, fizz.
 *  velvet : one random-sign impulse per period at a random position (density/s) — smooth sparse noise.
 *  crackle: Poisson pops with heavy-tailed amplitudes and tiny noisy decays (density/s) — fire, vinyl, static.
 */
import type { NoiseSource } from '../spec/schema';
import { makeStereo, type RenderContext, type Stereo } from '../types';
import type { Rng } from '../rng';
import { num } from '../render/params';
import { panGains } from './common';

const TARGET_RMS = 0.25;

function white(out: Float32Array, rng: Rng): void {
  for (let i = 0; i < out.length; i++) out[i] = rng.next() * 2 - 1;
}

function pink(out: Float32Array, rng: Rng): void {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < out.length; i++) {
    const w = rng.next() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
}

/** Leaky integrator with its corner at ~20 Hz (sample-rate independent): -6 dB/oct across the audio band. */
function brown(out: Float32Array, rng: Rng, sr: number): void {
  const a = Math.exp((-2 * Math.PI * 20) / sr);
  let x = 0;
  for (let i = 0; i < out.length; i++) {
    x = a * x + (1 - a) * (rng.next() * 2 - 1);
    out[i] = x;
  }
}

function differentiate(out: Float32Array): void {
  let prev = 0;
  for (let i = 0; i < out.length; i++) {
    const v = out[i];
    out[i] = v - prev;
    prev = v;
  }
}

/** Scale a steady noise buffer to TARGET_RMS (measured over the buffer, deterministic). */
function normaliseRms(out: Float32Array): void {
  let s = 0;
  for (let i = 0; i < out.length; i++) s += out[i] * out[i];
  const rms = Math.sqrt(s / Math.max(1, out.length));
  if (rms > 1e-9) {
    const g = TARGET_RMS / rms;
    for (let i = 0; i < out.length; i++) out[i] *= g;
  }
}

function steady(color: string, out: Float32Array, rng: Rng, sr: number): void {
  switch (color) {
    case 'pink':
      pink(out, rng);
      break;
    case 'brown':
      brown(out, rng, sr);
      break;
    case 'blue':
      pink(out, rng);
      differentiate(out);
      break;
    case 'violet':
      white(out, rng);
      differentiate(out);
      break;
    default:
      white(out, rng);
  }
  normaliseRms(out);
}

function velvet(out: Float32Array, density: number, sr: number, rng: Rng): void {
  const period = Math.max(1, sr / Math.max(1, density));
  for (let t = 0; t < out.length; t += period) {
    const k = Math.floor(t + rng.next() * period);
    if (k < out.length) out[k] += rng.next() < 0.5 ? -0.8 : 0.8;
  }
}

/** Crackle pops (stereo: each pop gets a random pan). */
function crackle(L: Float32Array, R: Float32Array | null, density: number, sr: number, rng: Rng): void {
  const n = L.length;
  const rate = Math.max(0.01, density) / sr; // pops per sample
  let t = -Math.log(1 - rng.next()) / rate;
  while (t < n) {
    const start = Math.floor(t);
    const amp = 0.9 * Math.pow(rng.next(), 2.5) * (rng.next() < 0.5 ? -1 : 1);
    const tau = sr * rng.range(0.00004, 0.0007); // 0.04-0.7 ms decay
    const len = Math.min(n - start, Math.ceil(tau * 6) + 1);
    const [gl, gr] = R ? panGains(rng.range(-0.8, 0.8)) : [1, 1];
    for (let m = 0; m < len; m++) {
      const v = amp * Math.exp(-m / tau) * (m === 0 ? 1 : rng.next() * 1.4 - 0.7);
      L[start + m] += v * gl;
      if (R) R[start + m] += v * gr;
    }
    t += -Math.log(1 - rng.next()) / rate;
  }
}

export function renderNoise(src: NoiseSource, ctx: RenderContext, n: number): Stereo {
  const sr = ctx.sampleRate;
  const out = makeStereo(n, sr);
  if (n <= 0) return out;
  const rng = ctx.rng.fork('noise');
  const stereo = src.stereo ?? true;
  const color = src.color;
  if (color === 'crackle') {
    crackle(out.L, stereo ? out.R : null, num(src.density, 40), sr, rng);
    if (!stereo) out.R.set(out.L);
    return out;
  }
  if (color === 'velvet') {
    const d = num(src.density, 2000);
    velvet(out.L, d, sr, rng.fork('L'));
    if (stereo) velvet(out.R, d, sr, rng.fork('R'));
    else out.R.set(out.L);
    return out;
  }
  steady(color, out.L, rng.fork("L"), sr);
  if (stereo) steady(color, out.R, rng.fork("R"), sr);
  else out.R.set(out.L);
  return out;
}
