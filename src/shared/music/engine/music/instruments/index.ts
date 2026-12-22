// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Instrument dispatch: synth / recorded / kit / preset → a song-aligned stereo buffer (instrument effects + gain applied). */
import type { Effect, Instrument, Num } from '../../spec/schema';
import { getPreset } from '../../presets/index';
import { applyEffects, applyLoopEffects, effectsTail } from '../../effects/index';
import { num, resolveRandom } from '../../render/params';
import { dbToGain, makeStereo, widen, type RenderContext, type Stereo } from '../../types';
import { Accum, scaleInPlace, wrapLoop } from '../buffer';
import type { TimedNote } from '../groove';
import { renderKit, resolveKitPieces } from './kit';
import { renderFretted } from './fretted';
import { recordedSources, renderRecorded } from './recorded';
import { renderSynth } from './synth';

/** Follow preset references to a concrete instrument (effects appended, gains summed, transposes summed). */
export function resolveInstrument(inst: Instrument, ctx: Pick<RenderContext, 'warn'>, depth = 0): { inst: Exclude<Instrument, { type: 'preset' }>; transpose: number } | undefined {
  if (inst.type !== 'preset') return { inst, transpose: 0 };
  if (depth > 4) {
    ctx.warn(`instrument preset "${inst.name}": too many nested preset references`);
    return undefined;
  }
  const p = getPreset(inst.name);
  if (!p || p.kind !== 'instrument') {
    ctx.warn(`unknown instrument preset "${inst.name}" (see list_presets kind "instrument") — track is silent`);
    return undefined;
  }
  const inner = resolveInstrument(p.spec as Instrument, ctx, depth + 1);
  if (!inner) return undefined;
  const base = inner.inst;
  const effects: Effect[] | undefined = inst.effects?.length ? [...(base.effects ?? []), ...inst.effects] : base.effects;
  const gain: Num | undefined = inst.gain === undefined ? base.gain : num(base.gain, 0) + num(inst.gain, 0);
  return { inst: { ...base, effects, gain } as typeof base, transpose: inner.transpose + (inst.transpose ?? 0) };
}

/** Kit piece names (for parsing steps rows), or undefined for pitched instruments. */
export function instrumentPieceNames(inst: Instrument, ctx: RenderContext): Set<string> | undefined {
  const r = resolveInstrument(inst, { warn: () => {} });
  if (r?.inst.type === 'code') return r.inst.pieces ? new Set(r.inst.pieces) : undefined;
  if (!r || r.inst.type !== 'kit') return undefined;
  return new Set(resolveKitPieces(r.inst, { ...ctx, warn: () => {} }).keys());
}

/** Duck keys referenced by an instrument's effect chain. */
export function instrumentDuckKeys(inst: Instrument): string[] {
  const r = resolveInstrument(inst, { warn: () => {} });
  return (r?.inst.effects ?? []).filter((e) => e.type === 'duck' && !e.bypass).map((e) => (e as { key: string }).key);
}

/**
 * Render all notes of a track through its instrument. The result starts at song time 0
 * and includes release + instrument effect tails.
 */
export function renderInstrument(instrument: Instrument, notes: TimedNote[], ctx: RenderContext, label: string, songSamples: number, loopSamples?: number): Stereo {
  const sr = ctx.sampleRate;
  const r = resolveInstrument(instrument, ctx);
  if (!r) return makeStereo(songSamples, sr);
  const inst = r.inst;
  const ns = r.transpose && inst.type !== 'kit' ? notes.map((n) => ({ ...n, midi: n.midi + r.transpose })) : notes;
  const capacity = songSamples + Math.round(2 * sr);
  let acc: Accum;
  switch (inst.type) {
    case 'code': {
      const played = ctx.played?.(label);
      if (!played) ctx.warn(`"${label}" plays an instrument written as code, which was not rendered here, so it is silent.`);
      acc = new Accum(sr, capacity);
      if (played) acc.add(widen(played), 0);
      break;
    }
    case 'recorded': {
      const sources = recordedSources(inst);
      if (!sources || sr !== 48000) {
        ctx.warn('Recorded instruments are not loaded here, so synthesized ones play in their place.');
        return renderInstrument({ type: 'preset', name: inst.standIn ?? 'velvet-tine-rhodes' }, ns, ctx, label, songSamples, loopSamples);
      }
      acc = (inst.fretted ? renderFretted : renderRecorded)(inst, sources, ns, ctx, label, capacity);
      break;
    }
    case 'synth':
      acc = renderSynth(inst, ns, ctx, label, capacity);
      break;
    case 'kit':
      acc = renderKit(inst, ns, ctx, label, capacity);
      break;
  }
  const effects = inst.effects?.length ? resolveRandom(inst.effects, ctx.rng.fork(`fx:${label}`)) : undefined;
  const tail = effects ? effectsTail(effects, ctx) : 0;
  const tailS = Math.ceil(Math.min(30, Math.max(0, tail)) * sr);
  // Loops: fold ringing notes onto the start *before* the chain so stateful effects see them.
  const buf = loopSamples ? wrapLoop(acc.toStereo(), loopSamples) : acc.toStereo(Math.max(songSamples, acc.length) + tailS);
  if (effects) (loopSamples ? applyLoopEffects : applyEffects)(buf, effects, ctx);
  const g = dbToGain(num(resolveRandom(inst.gain, ctx.rng.fork(`gain:${label}`)), 0));
  scaleInPlace(buf, g);
  return buf;
}
