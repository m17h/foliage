// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Layer rendering: source → amplitude envelope → insert effects → gain → pan.
 *
 * Length = source body (gate + release, or the natural decay) + effect tails, capped by
 * opts.maxLength. Default envelopes depend on the source:
 *  - osc / fm / noise / granular: ADSR defaults (2 ms attack, sustain 1, 50 ms release after the gate).
 *  - pluck / modal without `amp`: no envelope — the source rings out naturally (scrape exciters
 *    last for the gate, then the modes ring out).
 *  - sample / generated without `amp`: plays until the gate (default gate = sample duration in
 *    sfx) with a 30 ms release; looping samples fill the gate.
 * With an explicit `amp`, it is applied as given (but rendering stops early once a ringing
 * source or a one-shot sample has naturally ended).
 *
 * Velocity (ctx.note.velocity) is NOT applied here — callers (music voices) scale by their own
 * velocity sensitivity. Pan is equal-power for mono sources and a balance control for stereo.
 */
import type { Layer, Num } from '../spec/schema';
import { dbToGain, makeStereo, type RenderContext, type Stereo } from '../types';
import { applyEffects, effectsTail } from '../effects';
import { num, paramArray, isStatic } from './params';
import { renderSource, sourceTiming } from '../synth';
import { envelopeLength, fadeOutTail, renderEnvelope, resolveAdsr, renderAdsr } from '../synth/envelope';
import { panGains } from '../synth/common';

export interface LayerRenderOptions {
  /** Gate length in seconds (time before release). */
  gate: number;
  /** Optional hard cap on the rendered length in seconds. */
  maxLength?: number;
}

const SAMPLE_RELEASE = 0.03;
const END_FADE = 0.003;
const MAX_TAIL = 60;

/**
 * Render one layer from its own t=0 (layer.start is NOT applied; the caller places it).
 * Output length = gate + release + effect tails. If ctx.note is set (music voice),
 * sources without freq follow ctx.note.freq and velocity is available to the layer.
 */
export function renderLayer(layer: Layer, ctx: RenderContext, opts: LayerRenderOptions): Stereo {
  const sr = ctx.sampleRate;
  const gate = Number.isFinite(opts.gate) ? Math.max(0, opts.gate) : 0;
  const src = layer.source;
  const timing = sourceTiming(src, ctx);

  // ── how long the source body lasts and which envelope shapes it ──
  let bodySec: number;
  let envMode: 'spec' | 'none' | 'sample' = 'spec';
  if (layer.amp) {
    bodySec = envelopeLength(layer.amp, gate);
    if (timing.kind === 'ringing') bodySec = Math.min(bodySec, timing.ring + (timing.usesGate ? gate : 0));
    if (timing.kind === 'sample' && !timing.loop) bodySec = Math.min(bodySec, (timing.duration ?? 0) + 0.005);
  } else if (timing.kind === 'ringing') {
    envMode = 'none';
    bodySec = timing.ring + (timing.usesGate ? gate : 0);
  } else if (timing.kind === 'sample') {
    envMode = 'sample';
    const dur = timing.duration ?? 0;
    bodySec = timing.loop ? gate + SAMPLE_RELEASE : Math.min(gate + SAMPLE_RELEASE, dur);
  } else {
    bodySec = envelopeLength(undefined, gate);
  }
  const maxLen = opts.maxLength !== undefined && Number.isFinite(opts.maxLength) ? Math.max(0, opts.maxLength) : Infinity;
  bodySec = Math.max(1 / sr, Math.min(bodySec, maxLen));
  const nBody = Math.max(1, Math.ceil(bodySec * sr - 1e-6)); // epsilon: 0.1 + 0.05 must not round up a sample

  let tail = effectsTail(layer.effects, ctx);
  if (!Number.isFinite(tail) || tail < 0) tail = tail > 0 ? MAX_TAIL : 0;
  tail = Math.min(MAX_TAIL, tail);
  let total = nBody + Math.ceil(tail * sr);
  const capped = total > maxLen * sr;
  if (capped) total = Math.max(nBody, Math.floor(maxLen * sr));

  // ── source + envelope ──
  const body = renderSource(src, ctx, nBody, gate);
  if (envMode !== 'none') {
    let env: Float32Array;
    if (envMode === 'sample') {
      env = new Float32Array(nBody);
      renderAdsr(resolveAdsr({ attack: 0.0005, decay: 0, sustain: 1, release: SAMPLE_RELEASE, curve: 'linear' }), gate, env, sr);
    } else {
      env = renderEnvelope(layer.amp, gate, nBody, sr);
    }
    for (let i = 0; i < nBody; i++) {
      body.L[i] *= env[i];
      body.R[i] *= env[i];
    }
  }
  // Guarantee a click-free end even if the body was truncated (maxLength, early stop).
  fadeOutTail(body.L, END_FADE, sr);
  fadeOutTail(body.R, END_FADE, sr);

  // total >= nBody always; without effect tails the (exclusively owned) body is the output.
  let out: Stereo;
  if (total === nBody && body.L.length === nBody && body.L !== body.R) out = body;
  else {
    out = makeStereo(total, sr);
    out.L.set(body.L.subarray(0, Math.min(nBody, total)));
    out.R.set(body.R.subarray(0, Math.min(nBody, total)));
  }

  // ── insert chain ──
  if (layer.effects && layer.effects.length) applyEffects(out, layer.effects, ctx);

  // ── gain & pan ──
  const g = dbToGain(num(layer.gain as Num | undefined, 0));
  applyPan(out, layer.pan, g, ctx);
  if (capped) {
    fadeOutTail(out.L, 0.005, sr);
    fadeOutTail(out.R, 0.005, sr);
  }
  return out;
}

function isMono(b: Stereo): boolean {
  if (b.L === b.R) return true;
  for (let i = 0; i < b.L.length; i++) if (b.L[i] !== b.R[i]) return false;
  return true;
}

/** Apply linear gain and a pan Param: equal-power for mono content, balance for stereo content. */
function applyPan(buf: Stereo, pan: Layer['pan'], gain: number, ctx: RenderContext): void {
  const n = buf.L.length;
  const mono = isMono(buf);
  const gainsFor = (p: number): [number, number] => {
    const [a, b] = panGains(p);
    return mono ? [a, b] : [Math.min(1, a), Math.min(1, b)];
  };
  if (isStatic(pan)) {
    const p = num(pan as Num | undefined, 0);
    const [a, b] = p === 0 ? [1, 1] : gainsFor(p);
    const gl = a * gain;
    const gr = b * gain;
    if (gl === 1 && gr === 1) return;
    for (let i = 0; i < n; i++) {
      buf.L[i] *= gl;
      buf.R[i] *= gr;
    }
    return;
  }
  const pa = paramArray(pan, n, ctx.sampleRate, { def: 0, tempo: ctx.tempo, salt: 41 });
  const q = Math.PI / 4;
  for (let i = 0; i < n; i++) {
    const p = pa[i] < -1 ? -1 : pa[i] > 1 ? 1 : pa[i];
    let a = Math.SQRT2 * Math.cos((p + 1) * q);
    let b = Math.SQRT2 * Math.sin((p + 1) * q);
    if (!mono) {
      if (a > 1) a = 1;
      if (b > 1) b = 1;
    }
    buf.L[i] *= a * gain;
    buf.R[i] *= b * gain;
  }
}
