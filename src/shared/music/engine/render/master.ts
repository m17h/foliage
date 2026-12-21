// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Master stage: rumble highpass → master effects → mono → normalisation (+ true-peak limiting
 * for music/ambience) → silence trim (sfx) → fades. Loops skip trim/fades and process with
 * wrap-around state so the loop seam stays seamless.
 *
 * Normalisation:
 *  - sfx 'loudness': gain = min(gain to put max momentary loudness at the target (-16 LUFS),
 *    gain to put the true peak at the ceiling (-1 dBTP)). Never limits/squashes transients.
 *  - music/ambience 'loudness': integrated loudness to the target (-16 / -24 LUFS), then a
 *    transparent lookahead true-peak limiter (1.5 ms lookahead, 4x-oversampled peak detection,
 *    smooth release). Warns when more than 6 dB of limiting would be needed.
 *  - 'peak': true peak to the ceiling.  'none': untouched (warns if it clips).
 */
import type { Master } from '../spec/schema';
import { dbToGain, makeStereo, type RenderContext, type Stereo } from '../types';
import { applyEffects, applyLoopEffects, effectsTail } from '../effects';
import { integratedWithGain, kPower, measureLoudness, samplePeakDb, truePeakDb } from '../analysis/loudness';

export type SpecKind = 'sfx' | 'music' | 'ambience';

const LIMIT_WARN_DB = 6;

// ───────────── highpass (4th-order Butterworth, two biquads) ─────────────

function hpCoefs(f: number, q: number, sr: number): [number, number, number, number, number] {
  const w = (2 * Math.PI * Math.min(f, 0.45 * sr)) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const cw = Math.cos(w);
  const a0 = 1 + alpha;
  return [(1 + cw) / 2 / a0, -(1 + cw) / a0, (1 + cw) / 2 / a0, (-2 * cw) / a0, (1 - alpha) / a0];
}

function highpass4(x: Float32Array, f: number, sr: number, loop: boolean): void {
  const sections = [hpCoefs(f, 0.5411961, sr), hpCoefs(f, 1.3065630, sr)];
  for (const [b0, b1, b2, a1, a2] of sections) {
    let z1 = 0;
    let z2 = 0;
    const n = x.length;
    // Loops: warm the filter state on one full pass so the seam matches the steady state.
    if (loop) {
      for (let i = 0; i < n; i++) {
        const xi = x[i];
        const y = b0 * xi + z1;
        z1 = b1 * xi - a1 * y + z2 + 1e-30 - 1e-30;
        z2 = b2 * xi - a2 * y;
      }
    }
    for (let i = 0; i < n; i++) {
      const xi = x[i];
      const y = b0 * xi + z1;
      z1 = b1 * xi - a1 * y + z2 + 1e-30 - 1e-30;
      z2 = b2 * xi - a2 * y;
      x[i] = y;
    }
  }
}

// ───────────── true-peak lookahead limiter ─────────────

let osKernel: Float64Array[] | undefined;
/** 4x polyphase interpolation kernels (phases 1..3), 12 taps, Kaiser-windowed sinc. */
function getOsKernel(): Float64Array[] {
  if (osKernel) return osKernel;
  const taps = 12;
  const out: Float64Array[] = [];
  for (let ph = 1; ph < 4; ph++) {
    const k = new Float64Array(taps);
    const frac = ph / 4;
    for (let j = 0; j < taps; j++) {
      const x = j - (taps / 2 - 1) - frac; // tap j reads sample i + j - (taps/2 - 1)
      const sinc = Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const r = x / (taps / 2 + 0.5);
      const w = Math.abs(r) >= 1 ? 0 : Math.cos((Math.PI * r) / 2) ** 2;
      k[j] = sinc * w;
    }
    out.push(k);
  }
  osKernel = out;
  return out;
}

/** Per-sample peak (max |x| over the sample and its 3 inter-sample points to the next sample), max of L/R. */
function peakEnvelope(buf: Stereo, gain: number, detectAbove: number, loop: boolean): Float32Array {
  const n = buf.L.length;
  const out = new Float32Array(n);
  const K = getOsKernel();
  const taps = K[0].length;
  const off = taps / 2 - 1;
  for (const x of [buf.L, buf.R]) {
    for (let i = 0; i < n; i++) {
      let m = Math.abs(x[i]) * gain;
      const nx = i + 1 < n ? x[i + 1] : loop ? x[0] : 0;
      // Inter-sample overs are only possible near loud samples; skip quiet spans.
      if (Math.max(m, Math.abs(nx) * gain) > detectAbove) {
        if (i >= off && i + taps - off <= n) {
          // Interior: all taps in range (no wrap) — unrolled, bit-identical to the loop below.
          const o = i - off;
          for (let p = 0; p < 3; p++) {
            const k = K[p];
            const acc = 0 + x[o] * k[0] + x[o + 1] * k[1] + x[o + 2] * k[2] + x[o + 3] * k[3] + x[o + 4] * k[4] + x[o + 5] * k[5] +
              x[o + 6] * k[6] + x[o + 7] * k[7] + x[o + 8] * k[8] + x[o + 9] * k[9] + x[o + 10] * k[10] + x[o + 11] * k[11];
            const v = Math.abs(acc) * gain;
            if (v > m) m = v;
          }
          if (m > out[i]) out[i] = m;
          continue;
        }
        for (let p = 0; p < 3; p++) {
          const k = K[p];
          let acc = 0;
          for (let j = 0; j < taps; j++) {
            let idx = i + j - off;
            if (idx < 0 || idx >= n) {
              if (!loop) continue;
              idx = ((idx % n) + n) % n;
            }
            acc += x[idx] * k[j];
          }
          const v = Math.abs(acc) * gain;
          if (v > m) m = v;
        }
      }
      if (m > out[i]) out[i] = m;
    }
  }
  return out;
}

/** Sliding minimum over the forward window [i, i+w) (van Herk / Gil-Werman, O(n)). */
function forwardMin(x: Float32Array, w: number, loop: boolean): Float32Array {
  const n = x.length;
  const m = n + w;
  const ext = new Float32Array(m);
  for (let i = 0; i < m; i++) ext[i] = i < n ? x[i] : loop ? x[(i - n) % n] : 1;
  const pre = new Float32Array(m);
  const suf = new Float32Array(m);
  for (let i = 0; i < m; i++) pre[i] = i % w === 0 ? ext[i] : Math.min(pre[i - 1], ext[i]);
  for (let i = m - 1; i >= 0; i--) suf[i] = i === m - 1 || (i + 1) % w === 0 ? ext[i] : Math.min(suf[i + 1], ext[i]);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i + w - 1;
    out[i] = j < m ? Math.min(suf[i], pre[j]) : suf[i];
  }
  return out;
}

/**
 * Apply `gain` and a true-peak limiter at `ceiling` (linear). Returns the max gain reduction in dB.
 * Gain computer: required gain per sample → forward min over the lookahead window → box filter
 * (so reduction ramps in smoothly and reaches full depth exactly at the peak) → one-pole release.
 */
function limit(buf: Stereo, gain: number, ceiling: number, sr: number, loop: boolean, release = 0.08, curve?: Float32Array): number {
  const n = buf.L.length;
  const la = Math.max(2, Math.round(0.0015 * sr));
  const target = ceiling * 0.989; // ~0.1 dB margin for the final verification
  const peaks = peakEnvelope(buf, gain, target * 0.5, loop);
  const req = new Float32Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    req[i] = peaks[i] > target ? target / peaks[i] : 1;
    if (req[i] < 1) any = true;
  }
  if (!any) {
    curve?.fill(gain);
    for (let i = 0; i < n; i++) {
      buf.L[i] *= gain;
      buf.R[i] *= gain;
    }
    return 0;
  }
  const held = forwardMin(req, la + 1, loop);
  // Backward box average over la+1 samples (loop: wrap from the end).
  const smooth = new Float32Array(n);
  let acc = 0;
  const W = la + 1;
  // Before the buffer start (non-loop) the gain is extended backwards from the first sample, so a
  // peak at t≈0 is already fully reduced (there is no audio before it to ramp over).
  for (let k = 0; k < W; k++) acc += loop ? held[(n - W + k + n * W) % n] : held[0];
  for (let i = 0; i < n; i++) {
    acc += held[i];
    const outIdx = i - W;
    acc -= outIdx >= 0 ? held[outIdx] : loop ? held[(outIdx + n * W) % n] : held[0];
    smooth[i] = acc / W;
  }
  // Release smoothing (instant attack — already smooth — slow recovery).
  const rc = 1 - Math.exp(-1 / (release * sr));
  let g = 1;
  if (loop) {
    // Warm the release state across the seam.
    for (let i = 0; i < n; i++) {
      const s = smooth[i];
      g = s < g ? s : g + (s - g) * rc;
    }
  } else g = 1;
  let minG = 1;
  for (let i = 0; i < n; i++) if (smooth[i] < minG) minG = smooth[i];
  const L = buf.L;
  const R = buf.R;
  for (let i = 0; i < n; i++) {
    const s = smooth[i];
    g = s < g ? s : g + (s - g) * rc;
    if (curve) curve[i] = g * gain;
    L[i] *= g * gain;
    R[i] *= g * gain;
  }
  return -20 * Math.log10(Math.max(1e-9, minG));
}

// ───────────── helpers ─────────────

function scale(buf: Stereo, g: number): void {
  if (g === 1) return;
  for (let i = 0; i < buf.L.length; i++) {
    buf.L[i] *= g;
    buf.R[i] *= g;
  }
}

function copy(buf: Stereo): Stereo {
  return { sampleRate: buf.sampleRate, L: buf.L.slice(), R: buf.R.slice() };
}

/** Make sure the measured true peak is at or below the ceiling (tiny static trim if needed). */
function enforceCeiling(buf: Stereo, ceilingDb: number, curve?: Float32Array): void {
  for (let it = 0; it < 3; it++) {
    const tp = truePeakDb(buf);
    if (tp <= ceilingDb) return;
    const g = dbToGain(ceilingDb - tp - 0.02);
    if (curve) for (let i = 0; i < curve.length; i++) curve[i] *= g;
    scale(buf, g);
  }
}

function fadeIn(buf: Stereo, seconds: number): void {
  const n = Math.min(buf.L.length, Math.round(seconds * buf.sampleRate));
  for (let k = 0; k < n; k++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * k) / n);
    buf.L[k] *= w;
    buf.R[k] *= w;
  }
}

function fadeOut(buf: Stereo, seconds: number): void {
  const len = buf.L.length;
  const n = Math.min(len, Math.round(seconds * buf.sampleRate));
  for (let k = 0; k < n; k++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * k) / n);
    buf.L[len - 1 - k] *= w;
    buf.R[len - 1 - k] *= w;
  }
}

/** Trim leading/trailing audio below `thresh` (linear), keeping `pre`/`post` seconds of margin. */
function trimSilence(buf: Stereo, thresh: number, pre: number, post: number): Stereo {
  const n = buf.L.length;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (Math.abs(buf.L[i]) > thresh || Math.abs(buf.R[i]) > thresh) {
      first = i;
      break;
    }
  }
  if (first < 0) return makeStereo(Math.min(n, Math.max(1, Math.round(0.01 * buf.sampleRate))), buf.sampleRate);
  for (let i = n - 1; i >= first; i--) {
    if (Math.abs(buf.L[i]) > thresh || Math.abs(buf.R[i]) > thresh) {
      last = i;
      break;
    }
  }
  // Keep `pre` of margin before the onset — padding with silence if the sound starts at t=0, so
  // the master fade-in only ever touches the (near-)silent pre-roll and never the transient.
  const s = first - Math.round(pre * buf.sampleRate);
  const e = Math.min(n, last + 1 + Math.round(post * buf.sampleRate));
  if (s === 0 && e === n) return buf;
  const len = e - s;
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const from = Math.max(0, s);
  L.set(buf.L.subarray(from, e), from - s);
  R.set(buf.R.subarray(from, e), from - s);
  return { sampleRate: buf.sampleRate, L, R };
}

/** Apply master processing: highpass, chain, normalization, true-peak limiting, fades, trim. Returns a (possibly trimmed) buffer. */
export function applyMaster(buf: Stereo, master: Master | undefined, ctx: RenderContext, kind: SpecKind, opts?: { loop?: boolean; /** Filled with the gain applied to every sample (loudness and limiting), so stems can follow the full mix. */ curve?: Float32Array }): Stereo {
  const m = master ?? {};
  const loop = !!opts?.loop;
  const sr = buf.sampleRate;
  let out = copy(buf);
  if (out.L.length === 0) return out;

  // 1. Rumble highpass.
  const hp = m.highpass ?? (kind === 'sfx' ? 25 : 20);
  if (hp > 0) {
    highpass4(out.L, hp, sr, loop);
    highpass4(out.R, hp, sr, loop);
  }

  // 2. Master effects (with tail room; loops wrap the tail back onto the start).
  if (m.effects && m.effects.length) {
    if (loop) applyLoopEffects(out, m.effects, ctx);
    else {
      const extra = Math.round(Math.min(30, Math.max(0, effectsTail(m.effects, ctx) || 0)) * sr);
      const work = makeStereo(out.L.length + extra, sr);
      work.L.set(out.L);
      work.R.set(out.R);
      applyEffects(work, m.effects, ctx);
      out = work;
    }
  }

  // 3. Mono.
  if (m.mono) {
    for (let i = 0; i < out.L.length; i++) {
      const v = 0.5 * (out.L[i] + out.R[i]);
      out.L[i] = v;
      out.R[i] = v;
    }
  }

  // 4. Normalisation.
  const mode = m.normalize ?? 'loudness';
  const ceilingDb = m.peak ?? -1;
  const ceiling = dbToGain(ceilingDb);
  const leveled = mode === 'loudness' && kind !== 'sfx';
  const tp0 = leveled ? samplePeakDb(out) : truePeakDb(out);
  const silent = tp0 < -150;
  if (silent) {
    ctx.warn('master: the render is silent');
  } else if (mode === 'peak') {
    scale(out, dbToGain(ceilingDb - tp0));
    enforceCeiling(out, ceilingDb);
  } else if (mode === 'loudness') {
    if (kind === 'sfx') {
      const target = m.loudness ?? -16;
      const lm = measureLoudness(out).momentaryMax;
      const gLoud = Number.isFinite(lm) ? target - lm : 0;
      const gPeak = ceilingDb - tp0;
      const g = Math.min(gLoud, gPeak);
      if (gLoud - gPeak > 6)
        ctx.warn(
          `master: peak-limited — reaches only ${(lm + g).toFixed(1)} LUFS (target ${target}); the sound is very transient/peaky. Add body/sustain or a compressor/transient shaper for more loudness.`,
        );
      if (g > 40) ctx.warn(`master: the mix is very quiet (needed +${g.toFixed(0)} dB)`);
      scale(out, dbToGain(g));
      enforceCeiling(out, ceilingDb);
    } else {
      const target = m.loudness ?? (kind === 'music' ? -16 : -24);
      const pre = out;
      let integ = measureLoudness(pre).integrated;
      if (!Number.isFinite(integ)) integ = measureLoudness(pre).momentaryMax;
      let gDb = Number.isFinite(integ) ? target - integ : 0;
      let result = pre;
      let reduction = 0;
      // Limiting lowers loudness a little; iterate the make-up gain (converges in 1-2 steps). The
      // limiter's gain moves slowly, so the loudness follows from the power measured once.
      const curve = opts?.curve ?? new Float32Array(pre.L.length);
      const power = kPower(pre);
      for (let it = 0; it < 4; it++) {
        result = copy(pre);
        reduction = limit(result, dbToGain(gDb), ceiling, sr, loop, undefined, curve);
        if (!reduction) break;
        const got = integratedWithGain(power, curve, sr);
        if (!Number.isFinite(got) || Math.abs(got - target) < 0.1) break;
        gDb += target - got;
      }
      if (reduction > LIMIT_WARN_DB)
        ctx.warn(
          `master: ${reduction.toFixed(1)} dB of peak limiting was needed to reach ${target} LUFS — the mix is too peaky/dynamic. Compress drums/transients or lower the loudness target.`,
        );
      out = result;
      enforceCeiling(out, ceilingDb, curve);
    }
  } else if (tp0 > 0) {
    ctx.warn(`master: normalize "none" and the true peak is +${tp0.toFixed(1)} dBTP — it will clip when exported`);
  }

  // 5. Trim (sfx) and fades — not for loops.
  if (!loop) {
    const fi = Math.max(0, m.fadeIn ?? 0.001);
    const fo = Math.max(0, m.fadeOut ?? 0.01);
    if (kind === 'sfx' && (m.trim ?? true) && !silent) {
      out = trimSilence(out, dbToGain(-70), Math.max(fi, 0.0005), Math.max(fo, 0.002));
    }
    if (fi > 0) fadeIn(out, fi);
    if (fo > 0) fadeOut(out, fo);
  }
  return out;
}
