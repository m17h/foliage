// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Drum kit: named one-shot pieces (inline layers or sfx preset references), per-hit
 * random re-draw (round-robin realism), velocity → gain + subtle brightness, choke groups.
 */
import type { KitInstrument, Layer, Num, SfxSpec } from '../../spec/schema';
import { getPreset } from '../../presets/index';
import { num, resolveRandom } from '../../render/params';
import { toMidi } from '../../spec/notes';
import { dbToGain, type RenderContext } from '../../types';
import { Accum, VoicePool, audibleLength, panGains, velocityGain } from '../buffer';
import type { TimedNote } from '../groove';
import { applyBrightness } from '../transform';
import { renderOneShot } from './oneshot';
import { RecordedPiece, softTone, darken } from './recorded';

export interface ResolvedPiece {
  name: string;
  layers: Layer[];
  length: Num;
  gain: Num;
  pan: Num;
  choke?: string;
  note?: number;
  recorded?: RecordedPiece;
}

/** General MIDI drum map defaults by piece name. */
const GM: [RegExp, number][] = [
  [/open.?hat|ohh|hat.?open/i, 46],
  [/pedal.?hat|phh/i, 44],
  [/closed.?hat|chh|^hh$|^hat$|hihat|hi-hat|^hats?$/i, 42],
  [/kick|^bd$|bass.?drum/i, 36],
  [/rim|stick/i, 37],
  [/clap/i, 39],
  [/snare|^sd$/i, 38],
  [/floor|tom.?low|low.?tom|tom.?1$/i, 45],
  [/tom.?high|hi.?tom|high.?tom|tom.?3$/i, 50],
  [/tom/i, 47],
  [/crash/i, 49],
  [/ride/i, 51],
  [/shaker|maraca/i, 70],
  [/tamb/i, 54],
  [/cowbell/i, 56],
  [/conga/i, 63],
  [/bongo/i, 60],
];

export function resolveKitPieces(inst: KitInstrument, ctx: RenderContext): Map<string, ResolvedPiece> {
  const out = new Map<string, ResolvedPiece>();
  for (const [name, p] of Object.entries(inst.pieces)) {
    let note: number | undefined;
    try {
      note = p.note !== undefined ? toMidi(p.note) : undefined;
    } catch {
      ctx.warn(`kit piece "${name}": invalid note ${JSON.stringify(p.note)}`);
    }
    const recorded = 'recorded' in p ? RecordedPiece.of(p.recorded, p.pitch ?? 0) : null;
    if (recorded) {
      out.set(name, { name, layers: [], length: 0, gain: p.gain ?? 0, pan: p.pan ?? 0, choke: p.choke, note, recorded });
      continue;
    }
    if ('recorded' in p) ctx.warn('Recorded instruments are not loaded here, so synthesized ones play in their place.');
    const preset = 'preset' in p ? p.preset : 'recorded' in p ? (p.standIn ?? 'drum-rim') : undefined;
    if (typeof preset === 'string') {
      const pr = getPreset(preset);
      if (!pr || pr.kind !== 'sfx' || (pr.spec as SfxSpec).type !== 'sfx') {
        ctx.warn(`kit piece "${name}": unknown sfx/drum preset "${preset}" (see list_presets kind "sfx", category "drums")`);
        continue;
      }
      const spec = pr.spec as SfxSpec;
      out.set(name, { name, layers: spec.layers, length: spec.length ?? 0.5, gain: p.gain ?? 0, pan: p.pan ?? 0, choke: p.choke, note });
    } else if ('layers' in p) {
      out.set(name, { name, layers: p.layers, length: p.length ?? 0.5, gain: p.gain ?? 0, pan: p.pan ?? 0, choke: p.choke, note });
    }
  }
  return out;
}

/** midi → piece name: explicit `note`s first, then GM defaults by name. */
export function kitNoteMap(pieces: Map<string, ResolvedPiece>): Map<number, string> {
  const m = new Map<number, string>();
  for (const p of pieces.values()) if (p.note !== undefined && !m.has(Math.round(p.note))) m.set(Math.round(p.note), p.name);
  for (const p of pieces.values()) {
    if (p.note !== undefined) continue;
    for (const [re, n] of GM) {
      if (re.test(p.name)) {
        if (!m.has(n)) m.set(n, p.name);
        break;
      }
    }
  }
  return m;
}

export function renderKit(inst: KitInstrument, notes: TimedNote[], ctx: RenderContext, label: string, capacity: number): Accum {
  const sr = ctx.sampleRate;
  const out = new Accum(sr, capacity);
  const pool = new VoicePool(out);
  const pieces = resolveKitPieces(inst, ctx);
  const noteMap = kitNoteMap(pieces);
  const rng = ctx.rng.fork(`kit:${label}`);
  const chokeFade = Math.round(0.007 * sr);
  notes.forEach((n, i) => {
    const name = n.piece ?? noteMap.get(Math.round(n.midi));
    const piece = name !== undefined ? pieces.get(name) : undefined;
    if (!piece) {
      ctx.warn(`track "${label}": no kit piece for ${n.piece ? `"${n.piece}"` : `note ${n.midi}`} (pieces: ${[...pieces.keys()].join(', ')})`);
      return;
    }
    const start = Math.round(n.time * sr);
    pool.flushBefore(start);
    if (piece.choke) for (const v of [...pool.active]) if (v.group === piece.choke) pool.cut(v, start, chokeFade);
    const hrng = rng.fork(i);
    const r = resolveRandom({ layers: piece.layers, gain: piece.gain, pan: piece.pan, length: piece.length }, hrng.fork('rand'));
    if (piece.recorded) {
      const hit = piece.recorded.pick(n.velocity);
      const dark = softTone(n.velocity, hit.level, 0.35, 300);
      const buf = dark ? { sampleRate: sr, L: hit.L.slice(), R: hit.R.slice() } : { sampleRate: sr, L: hit.L, R: hit.R };
      if (dark) {
        darken(buf.L, dark);
        darken(buf.R, dark);
      }
      const g = velocityGain(n.velocity, 0.8) * dbToGain(num(r.gain, 0));
      const [pl, pr] = panGains(num(r.pan, 0));
      pool.add({ buf, start, end: start + buf.L.length, gateEnd: start, gainL: g * pl, gainR: g * pr, group: piece.choke, shared: !dark });
      return;
    }
    const layers = r.layers.map((l) => applyBrightness(l, n.velocity, 0.25));
    const buf = renderOneShot(layers, Math.max(0.001, num(r.length, 0.5)), { ...ctx, rng: hrng, note: undefined });
    const len = audibleLength(buf);
    if (!len) return;
    const g = velocityGain(n.velocity, 0.8) * dbToGain(num(r.gain, 0));
    const [pl, pr] = panGains(num(r.pan, 0));
    pool.add({ buf, start, end: start + len, gateEnd: start, gainL: g * pl, gainR: g * pr, group: piece.choke });
  });
  pool.finish();
  return out;
}
