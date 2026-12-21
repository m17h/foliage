// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Render a stack of one-shot layers like an sfx (layer.start / layer.length honoured). Randomness must be resolved by the caller. */
import type { Layer } from '../../spec/schema';
import { num } from '../../render/params';
import { renderLayer } from '../../render/layer';
import { makeStereo, type RenderContext, type Stereo } from '../../types';

export function renderOneShot(layers: Layer[], length: number, ctx: RenderContext): Stereo {
  const sr = ctx.sampleRate;
  const parts: { buf: Stereo; at: number }[] = [];
  let total = 1;
  layers.forEach((layer, i) => {
    if (layer.mute) return;
    const gate = Math.max(0.001, num(layer.length, length));
    const at = Math.max(0, Math.round(num(layer.start, 0) * sr));
    const buf = renderLayer(layer, { ...ctx, rng: ctx.rng.fork(`layer:${i}`) }, { gate });
    parts.push({ buf, at });
    total = Math.max(total, at + buf.L.length);
  });
  if (parts.length === 1 && parts[0].at === 0) return parts[0].buf;
  const out = makeStereo(total, sr);
  for (const { buf, at } of parts) {
    const L = buf.L;
    const R = buf.R;
    for (let i = 0; i < L.length; i++) {
      out.L[at + i] += L[i];
      out.R[at + i] += R[i];
    }
  }
  return out;
}

/** Sum note-following layers (start/length ignored: the note decides). */
export function renderVoiceLayers(layers: Layer[], gate: number, ctx: RenderContext): Stereo {
  const bufs: Stereo[] = [];
  layers.forEach((layer, i) => {
    if (layer.mute) return;
    bufs.push(renderLayer(layer, { ...ctx, rng: ctx.rng.fork(`layer:${i}`) }, { gate }));
  });
  if (bufs.length === 1) return bufs[0];
  const total = Math.max(1, ...bufs.map((b) => b.L.length));
  const out = makeStereo(total, ctx.sampleRate);
  for (const b of bufs) {
    for (let i = 0; i < b.L.length; i++) {
      out.L[i] += b.L[i];
      out.R[i] += b.R[i];
    }
  }
  return out;
}
