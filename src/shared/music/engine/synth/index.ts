// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Synthesis sources. `renderSource` renders any spec Source for n samples from t = 0 (no
 * envelope); `sourceTiming` tells the layer renderer how the source behaves in time so the
 * default envelope never chops natural decays.
 */
import type { Source } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { renderOsc } from './osc';
import { renderFm } from './fm';
import { renderNoise } from './noise';
import { renderPluck, pluckRingTime } from './pluck';
import { renderModal, modalRingTime } from './modal';
import { sanitize } from './common';

export type SourceTiming =
  /** Sustains while the gate is open (osc, fm, noise, granular): default ADSR applies. */
  | { kind: 'gated' }
  /** Rings and decays by itself (pluck, modal): `ring` = seconds to ~-60 dB (from t=0, incl. scrape gate when relevant). */
  | { kind: 'ringing'; ring: number; usesGate: boolean }
  /** Plays a recording: `duration` = playback seconds (undefined if missing); `loop` fills the gate. */
  | { kind: 'sample'; duration: number | undefined; loop: boolean };

export function sourceTiming(src: Source, ctx: RenderContext): SourceTiming {
  switch (src.type) {
    case 'pluck':
      return { kind: 'ringing', ring: pluckRingTime(src), usesGate: false };
    case 'modal':
      return { kind: 'ringing', ring: modalRingTime(src), usesGate: src.exciter === 'scrape' };
    default:
      return { kind: 'gated' };
  }
}

/** Render a source (no amplitude envelope) for n samples. `gate` (s) is used by gate-aware exciters (modal scrape). */
export function renderSource(src: Source, ctx: RenderContext, n: number, gate: number): Stereo {
  let out: Stereo;
  switch (src.type) {
    case 'osc':
      out = renderOsc(src, ctx, n);
      break;
    case 'fm':
      out = renderFm(src, ctx, n);
      break;
    case 'noise':
      out = renderNoise(src, ctx, n);
      break;
    case 'pluck':
      out = renderPluck(src, ctx, n);
      break;
    case 'modal':
      out = renderModal(src, ctx, n, gate);
      break;
    default: {
      const t = (src as { type?: string }).type;
      throw new Error(`Unknown source type "${t}"`);
    }
  }
  const badL = sanitize(out.L);
  const badR = out.R !== out.L && sanitize(out.R);
  if (badL || badR) ctx.warn(`${src.type} source produced invalid samples (NaN/Inf); they were zeroed`);
  return out;
}

export { renderOsc, renderOscVoice, type OscWave } from './osc';
export { renderFm } from './fm';
export { renderNoise } from './noise';
export { renderPluck, pluckRingTime } from './pluck';
export { renderModal, modalRingTime } from './modal';
export { MATERIALS, type Material } from './materials';
export * from './envelope';
export { freqArray, pitchRatioArray, panGains } from './common';
