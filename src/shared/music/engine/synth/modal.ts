// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Modal synthesis: an exciter (impulse / mallet / noise burst / scrape) drives a bank of
 * exponentially decaying two-pole resonators, one per vibration mode of the struck object.
 *
 *  - Modes come from the material table (materials.ts) or `modes`; mode k rings at
 *    freq·ratioₖ with T60 = decay·ratioₖ^−α (α = material damping, modified by brightness).
 *  - brightness tilts mode gains (ratio^±1) and how fast high modes die.
 *  - inharmonicity: seeded random detuning (±4% at 1) and gain scatter — no two hits identical.
 *  - hardness: mallet contact time 4 ms (felt) → 0.16 ms (steel). The raised-cosine pulse's
 *    spectrum low-passes the strike, so soft mallets excite fewer high modes — like reality.
 *  - Modes are spread slightly across the stereo field (mono-compatible).
 */
import type { ModalSource } from '../spec/schema';
import { makeStereo, type RenderContext, type Stereo } from '../types';
import type { Rng } from '../rng';
import { num } from '../render/params';
import { flush, freqArray, panGains } from './common';
import { MATERIALS } from './materials';

interface Mode {
  ratio: number;
  gain: number;
  t60: number;
}

/** Mode set before random jitter (deterministic: used for ring-time estimation too). */
function baseModes(src: ModalSource): Mode[] {
  const mat = MATERIALS[src.material ?? 'wood'] ?? MATERIALS.wood;
  const bright = Math.min(1, Math.max(0, num(src.brightness, 0.5)));
  const T0 = Math.max(0.005, num(src.decay, mat.decay));
  const alpha = mat.damping * (1.5 - bright);
  const tilt = (bright - 0.5) * 2;
  const list: Mode[] = [];
  if (src.modes && src.modes.length) {
    src.modes.forEach((m, k) => {
      const ratio = Math.max(0.01, num(m.ratio, 1));
      const gain = num(m.gain, 1 / (k + 1));
      const t60 = m.decay !== undefined ? Math.max(0.005, num(m.decay)) : T0 * Math.pow(ratio, -alpha);
      list.push({ ratio, gain, t60 });
    });
  } else {
    mat.ratios.forEach((ratio, k) => {
      list.push({ ratio, gain: mat.gains[k] ?? 0.1, t60: T0 * Math.pow(ratio, -alpha) });
    });
  }
  for (const m of list) m.gain *= Math.pow(m.ratio, tilt);
  return list;
}

/** Seconds until the longest mode has decayed 60 dB (+ exciter time for scrapes, added by the caller). */
export function modalRingTime(src: ModalSource): number {
  let t = 0;
  for (const m of baseModes(src)) if (m.gain > 0) t = Math.max(t, m.t60);
  return t + 0.01;
}

/** Build the exciter signal. Normalised so all exciters give comparable loudness. */
function exciter(src: ModalSource, n: number, gate: number, sr: number, rng: Rng): Float32Array {
  const hard = Math.min(1, Math.max(0, num(src.hardness, 0.5)));
  const kind = src.exciter ?? 'mallet';
  if (kind === 'impulse') {
    const e = new Float32Array(1);
    e[0] = 1;
    return e;
  }
  if (kind === 'mallet') {
    const tau = 0.004 * Math.pow(0.04, hard); // contact time, s
    const W = Math.max(1, Math.round(tau * sr));
    const e = new Float32Array(W + 1);
    let sum = 0;
    for (let k = 0; k <= W; k++) {
      e[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / W);
      sum += e[k];
    }
    if (W === 1) {
      e[0] = 1;
      e[1] = 0;
      sum = 1;
    }
    for (let k = 0; k <= W; k++) e[k] /= sum;
    return e;
  }
  const fc = 800 + 15000 * hard * hard;
  const a = Math.exp((-2 * Math.PI * fc) / sr);
  if (kind === 'noise') {
    const len = Math.max(8, Math.round((0.003 + 0.02 * (1 - hard)) * sr));
    const e = new Float32Array(len);
    let lp = 0;
    let energy = 0;
    for (let k = 0; k < len; k++) {
      lp = a * lp + (1 - a) * (rng.next() * 2 - 1);
      e[k] = lp * Math.exp((-5 * k) / len);
      energy += e[k] * e[k];
    }
    const g = 0.5 / Math.sqrt(Math.max(1e-12, energy));
    for (let k = 0; k < len; k++) e[k] *= g;
    return e;
  }
  // scrape: friction noise over the gate with stick-slip bumps and slow roughness.
  const len = Math.max(16, Math.min(n, Math.round(Math.max(0.02, gate) * sr)));
  const e = new Float32Array(len);
  let lp = 0;
  let rough = 0;
  let roughTarget = rng.next();
  const roughRate = 1 - Math.exp((-2 * Math.PI * 30) / sr);
  const bumpRate = (60 + 200 * hard) / sr;
  let energy = 0;
  for (let k = 0; k < len; k++) {
    if (rng.next() < 0.002) roughTarget = rng.next();
    rough += (roughTarget - rough) * roughRate;
    lp = a * lp + (1 - a) * (rng.next() * 2 - 1);
    let v = lp * (0.3 + 0.7 * rough);
    if (rng.next() < bumpRate) v += (rng.next() * 2 - 1) * 0.8;
    e[k] = v;
    energy += v * v;
  }
  // Fade the friction in/out over 10 ms so the scrape itself doesn't click.
  const f = Math.min(len >> 1, Math.round(0.01 * sr));
  for (let k = 0; k < f; k++) {
    const w = k / f;
    e[k] *= w;
    e[len - 1 - k] *= w;
  }
  const g = (0.5 * Math.sqrt(len / (0.01 * sr))) / Math.sqrt(Math.max(1e-12, energy));
  for (let k = 0; k < len; k++) e[k] *= g * 0.36;
  return e;
}

export function renderModal(src: ModalSource, ctx: RenderContext, n: number, gate: number): Stereo {
  const sr = ctx.sampleRate;
  const out = makeStereo(n, sr);
  if (n <= 0) return out;
  const rng = ctx.rng.fork('modal');
  const f0 = freqArray(src, ctx, n, 400, '', 0.48);
  const inh = Math.min(1, Math.max(0, num(src.inharmonicity, 0.1)));
  const modes = baseModes(src).map((m, k) => {
    const jr = rng.fork(k);
    const isRef = Math.abs(m.ratio - 1) < 1e-9;
    return {
      ratio: isRef ? m.ratio : m.ratio * (1 + inh * 0.04 * jr.gauss()),
      gain: m.gain * Math.max(0.1, 1 + inh * 0.3 * jr.gauss()),
      t60: m.t60,
    };
  });
  // Normalise mode gains (RMS sum) so dense tables aren't louder.
  let g2 = 0;
  for (const m of modes) g2 += m.gain * m.gain;
  const gnorm = 0.8 / Math.sqrt(Math.max(1e-9, g2));
  const e = exciter(src, n, gate, sr, rng.fork('exc'));
  const eLen = Math.min(e.length, n);

  const BLOCK = 32;
  const L = out.L;
  const R = out.R;
  modes.forEach((m, k) => {
    const r = Math.exp(-6.907755 / (Math.max(0.002, m.t60) * sr));
    const pan = (k % 2 === 1 ? 1 : -1) * Math.min(0.35, 0.07 * k);
    const [pl, pr] = panGains(pan);
    const amp = m.gain * gnorm;
    let y1 = 0;
    let y2 = 0;
    let b1 = 0;
    let b2 = -r * r;
    let gin = 0;
    // Stop once the mode has decayed far below audibility and the exciter is over.
    const lifeSamples = Math.min(n, Math.ceil(m.t60 * 1.5 * sr) + eLen);
    for (let i0 = 0; i0 < lifeSamples; i0 += BLOCK) {
      const fk = f0[i0] * m.ratio;
      if (fk < 20 || fk > 0.47 * sr) {
        // Out of range: let the resonator ring down silently (no input).
        gin = 0;
      } else {
        const th = (2 * Math.PI * fk) / sr;
        b1 = 2 * r * Math.cos(th);
        // Fade modes near Nyquist so automation can't pop them in/out.
        const edge = fk > 0.4 * sr ? (0.47 * sr - fk) / (0.07 * sr) : 1;
        gin = amp * Math.sin(th) * edge;
      }
      b2 = -r * r;
      const i1 = Math.min(lifeSamples, i0 + BLOCK);
      for (let i = i0; i < i1; i++) {
        const x = i < eLen ? e[i] : 0;
        const y = b1 * y1 + b2 * y2 + gin * x;
        y2 = y1;
        y1 = flush(y);
        L[i] += y * pl;
        R[i] += y * pr;
      }
    }
  });
  return out;
}
