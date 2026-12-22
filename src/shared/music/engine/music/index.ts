// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Music renderer: parts → note events → groove → instrument voices → tracks (effects,
 * gain, pan, sends) → buses → mix. Master is applied by the caller (render/index.ts).
 * With `loop`, the output is exactly `bars` long and everything past the end is folded
 * back onto the start so the file loops seamlessly.
 */
import type { Effect, MusicSpec, Param, Track } from '../spec/schema';
import { applyEffects, applyLoopEffects, effectsTail } from '../effects/index';
import { isStatic, num, paramArray, resolveRandom } from '../render/params';
import { dbToGain, type RenderContext, type Stereo } from '../types';
import { Accum, padTo, panGains, scaleInPlace, wrapLoop } from './buffer';
import { applyGroove, type TimedNote } from './groove';
import { recording } from '../../recorded';
import { instrumentDuckKeys, instrumentPieceNames, renderInstrument } from './instruments/index';
import { instrumentRecordings } from '../presets/index';
import { expandPart, type SeqEvent } from './parts';
import { parseKey, type Key } from './theory';

export * from './theory';
export { parseMelody, parseProgression, expandPart, type SeqEvent, type PartContext } from './parts';
export { applyGroove, swingBeat, metricAccent, type TimedNote } from './groove';

export interface TrackPlan {
  name: string;
  track: Track;
  notes: TimedNote[];
}

export interface MusicPlan {
  tempo: number;
  beatsPerBar: number;
  key?: Key;
  songBeats: number;
  /** Seconds (exact loop length when spec.loop). */
  songSeconds: number;
  songSamples: number;
  loop: boolean;
  tracks: TrackPlan[];
}

/** Sequence the song (no audio): parts → grooved, timed notes per track. */
export function planMusic(spec: MusicSpec, ctx: RenderContext): MusicPlan {
  const sr = ctx.sampleRate;
  const tempo = spec.tempo > 0 ? spec.tempo : 120;
  const [tsNum, tsDen] = spec.timeSignature ?? [4, 4];
  const beatsPerBar = tsNum > 0 && tsDen > 0 ? (tsNum * 4) / tsDen : 4;
  let key: Key | undefined;
  if (spec.key) {
    key = parseKey(spec.key);
    if (!key) ctx.warn(`music: can't parse key "${spec.key}" (expected e.g. "D minor", "F# dorian", "Bb major")`);
  }
  const hum = { timing: spec.humanize?.timing ?? 6, velocity: spec.humanize?.velocity ?? 0.08 };
  const perTrack: { track: Track; events: SeqEvent[] }[] = [];
  let endBeat = 0;
  spec.tracks.forEach((track) => {
    const inst = spec.instruments[track.instrument];
    if (!inst) ctx.warn(`track "${track.name}": unknown instrument "${track.instrument}" (defined: ${Object.keys(spec.instruments).join(', ') || 'none'})`);
    const pieces = inst ? instrumentPieceNames(inst, ctx) : undefined;
    const events: SeqEvent[] = [];
    track.parts.forEach((part, pi) => {
      const ex = expandPart(part, { beatsPerBar, tempo, key, rng: ctx.rng.fork(`parts:${track.name}:${pi}`), pieces, label: `track "${track.name}" part ${pi + 1} (${part.kind})` });
      // A part of a song file stops at the end of its section (`until`).
      const stop = part.until !== undefined ? (part.until - 1) * beatsPerBar : Infinity;
      for (const e of ex.events) {
        if (e.beat >= stop - 1e-9) continue;
        events.push(e.beat + e.dur > stop + 0.1 ? { ...e, dur: stop + 0.1 - e.beat } : e);
      }
      endBeat = Math.max(endBeat, Math.min(stop, ex.endBeat));
    });
    perTrack.push({ track, events });
  });
  const songBeats = spec.bars !== undefined && spec.bars > 0 ? spec.bars * beatsPerBar : Math.max(1, Math.ceil(endBeat / beatsPerBar - 1e-9)) * beatsPerBar;
  // With an intro the song is played through and its loop begins again for a few seconds, so the
  // loop's start is heard the way it sounds after the loop's end.
  const intro = spec.loop && spec.intro ? { start: (spec.intro.bars * beatsPerBar * 60) / tempo, again: spec.intro.again } : undefined;
  const written = (songBeats * 60) / tempo;
  const songSeconds = written + (intro?.again ?? 0);
  const songSamples = Math.max(1, Math.round(songSeconds * sr));
  const loop = !!spec.loop && !intro;
  let dropped = 0;
  const tracks: TrackPlan[] = perTrack.map(({ track, events }) => {
    const inSong = events.filter((e) => e.beat < songBeats - 1e-9);
    dropped += events.length - inSong.length;
    const notes = applyGroove(inSong, {
      tempo,
      beatsPerBar,
      swing: spec.swing ?? 0,
      timing: track.humanize?.timing ?? hum.timing,
      velocity: track.humanize?.velocity ?? hum.velocity,
      rng: ctx.rng.fork(`humanize:${track.name}`),
      loopSeconds: loop ? songSamples / sr : undefined,
    });
    if (intro) for (const n of notes.filter((n) => n.time >= intro.start - 0.05 && n.time < intro.start + intro.again)) notes.push({ ...n, time: n.time + written - intro.start });
    return { name: track.name, track, notes };
  });
  if (dropped) ctx.warn(`music: ${dropped} note(s) start after bar ${spec.bars} and were dropped (raise \`bars\` or shorten parts)`);
  return { tempo, beatsPerBar, key, songBeats, songSeconds, songSamples, loop, tracks };
}

function copyStereo(b: Stereo): Stereo {
  return { sampleRate: b.sampleRate, L: b.L.slice(), R: b.R.slice() };
}

/** Seconds a level takes to move at the start of a section. */
const STEP_TIME = 0.03;

/** Levels that change at moments of the song, ready just before each moment. */
function scaleSteps(buf: Stereo, steps: { time: number; db: number }[], loop: boolean): void {
  const n = buf.L.length;
  const sr = buf.sampleRate;
  const ramp = Math.max(1, Math.round(STEP_TIME * sr));
  // A loop's last level goes back to its first at the end.
  const moves = loop ? [...steps, { time: n / sr, db: steps[0].db }] : steps;
  let from = dbToGain(steps[0].db);
  let k = 0;
  for (const { time, db } of moves) {
    const to = dbToGain(db);
    const at = Math.min(n, Math.max(0, Math.round(time * sr) - ramp));
    for (; k < at; k++) {
      buf.L[k] *= from;
      buf.R[k] *= from;
    }
    for (let i = 0; i < ramp && k < n && at > 0; i++, k++) {
      const g = from + ((to - from) * i) / ramp;
      buf.L[k] *= g;
      buf.R[k] *= g;
    }
    from = to;
  }
  for (; k < n; k++) {
    buf.L[k] *= from;
    buf.R[k] *= from;
  }
}

function duckKeys(effects: Effect[] | undefined): string[] {
  return (effects ?? []).filter((e) => e.type === 'duck' && !e.bypass).map((e) => (e as { key: string }).key);
}

/**
 * Mix `src` into several destinations (each with its own gain) with the same panning: the pan
 * automation and its per-sample cos/sin are computed once instead of once per destination.
 * Per destination the arithmetic is exactly that of mixPanned.
 */
function mixPannedMulti(dsts: { acc: Accum; gain: number }[], src: Stereo, pan: Param | undefined, tempo: number): void {
  const live = dsts.filter((d) => d.gain !== 0);
  if (!live.length) return;
  if (isStatic(pan) || live.length === 1) {
    for (const d of live) mixPanned(d.acc, src, pan, d.gain, tempo);
    return;
  }
  const n = src.L.length;
  for (const d of live) d.acc.ensure(n);
  const p = paramArray(pan, n, src.sampleRate, { tempo, salt: 7 });
  const sL = src.L;
  const sR = src.R;
  const D = live.length;
  const Ls = live.map((d) => d.acc.L);
  const Rs = live.map((d) => d.acc.R);
  const gs = live.map((d) => d.gain);
  for (let i = 0; i < n; i++) {
    const x = p[i] < -1 ? -1 : p[i] > 1 ? 1 : p[i];
    const th = ((x + 1) * Math.PI) / 4;
    const cl = Math.min(1, Math.cos(th) * Math.SQRT2);
    const cr = Math.min(1, Math.sin(th) * Math.SQRT2);
    const l = sL[i];
    const r = sR[i];
    for (let k = 0; k < D; k++) {
      Ls[k][i] += l * (cl * gs[k]);
      Rs[k][i] += r * (cr * gs[k]);
    }
  }
  for (const d of live) if (n > d.acc.length) d.acc.length = n;
}

/** Mix `src` into `dst` with gain, constant-power panning (static or automated). */
function mixPanned(dst: Accum, src: Stereo, pan: Param | undefined, gain: number, tempo: number): void {
  if (gain === 0) return;
  if (isStatic(pan)) {
    const [gl, gr] = panGains(num(pan as never, 0));
    dst.add(src, 0, gl * gain, gr * gain);
    return;
  }
  const n = src.L.length;
  dst.ensure(n);
  const p = paramArray(pan, n, src.sampleRate, { tempo, salt: 7 });
  const L = dst.L;
  const R = dst.R;
  for (let i = 0; i < n; i++) {
    const x = p[i] < -1 ? -1 : p[i] > 1 ? 1 : p[i];
    const th = ((x + 1) * Math.PI) / 4;
    const gl = Math.min(1, Math.cos(th) * Math.SQRT2) * gain;
    const gr = Math.min(1, Math.sin(th) * Math.SQRT2) * gain;
    L[i] += src.L[i] * gl;
    R[i] += src.R[i] * gr;
  }
  if (n > dst.length) dst.length = n;
}

/** Stable topological order (Kahn) of `names` given `deps[name]` = names it depends on. Returns order + names left in cycles. */
function topoOrder(names: string[], deps: Map<string, string[]>): { order: string[]; cyclic: string[] } {
  const set = new Set(names);
  const done = new Set<string>();
  const order: string[] = [];
  let progress = true;
  while (progress && order.length < names.length) {
    progress = false;
    for (const n of names) {
      if (done.has(n)) continue;
      if ((deps.get(n) ?? []).every((d) => !set.has(d) || done.has(d) || d === n)) {
        done.add(n);
        order.push(n);
        progress = true;
      }
    }
  }
  const cyclic = names.filter((n) => !done.has(n));
  return { order: [...order, ...cyclic], cyclic };
}

export function renderMusic(spec: MusicSpec, ctx: RenderContext): Stereo {
  const sr = ctx.sampleRate;
  const plan = planMusic(spec, ctx);
  const { tempo, songSamples, loop } = plan;
  const loopSamples = loop ? songSamples : undefined;
  const mctx: RenderContext = { ...ctx, tempo };
  const buses = spec.buses ?? {};
  const busNames = Object.keys(buses);

  // ── which tracks are needed (mix + sidechain keys) ──
  const byName = new Map<string, TrackPlan>();
  for (const t of plan.tracks) {
    if (byName.has(t.name)) ctx.warn(`music: duplicate track name "${t.name}" (sidechain keys/sends use the first)`);
    else byName.set(t.name, t);
  }
  const anySolo = spec.tracks.some((t) => t.solo);
  const inMix = (t: Track) => !t.mute && (!anySolo || !!t.solo);
  const deps = new Map<string, string[]>();
  for (const t of plan.tracks) {
    const inst = spec.instruments[t.track.instrument];
    deps.set(t.name, [...duckKeys(t.track.effects), ...(inst ? instrumentDuckKeys(inst) : [])]);
  }
  const busKeys = busNames.flatMap((b) => duckKeys(buses[b].effects));
  const needed = new Set<string>();
  const keyNames = new Set<string>();
  const stack = [...plan.tracks.filter((t) => inMix(t.track)).map((t) => t.name), ...busKeys];
  for (const k of busKeys) keyNames.add(k);
  while (stack.length) {
    const n = stack.pop()!;
    if (needed.has(n)) continue;
    if (!byName.has(n)) {
      ctx.warn(`duck: key "${n}" is not a track name (tracks: ${[...byName.keys()].join(', ')})`);
      continue;
    }
    needed.add(n);
    for (const d of deps.get(n) ?? []) {
      keyNames.add(d);
      stack.push(d);
    }
  }
  const { order, cyclic } = topoOrder(
    [...byName.keys()].filter((n) => needed.has(n)),
    deps,
  );
  if (cyclic.length) ctx.warn(`duck: circular sidechain between tracks ${cyclic.join(', ')} — those keys are unavailable`);

  // ── render tracks ──
  const keyBufs = new Map<string, Stereo>();
  const tctx: RenderContext = { ...mctx, getKey: (name) => keyBufs.get(name) };
  const master = new Accum(sr, songSamples + Math.round(4 * sr));
  const busIn = new Map<string, Accum>();
  const busAcc = (bus: string, from: string): Accum | undefined => {
    if (!(bus in buses)) {
      ctx.warn(`${from}: send to unknown bus "${bus}" (buses: ${busNames.join(', ') || 'none'})`);
      return undefined;
    }
    let acc = busIn.get(bus);
    if (!acc) {
      acc = new Accum(sr, songSamples + Math.round(4 * sr));
      busIn.set(bus, acc);
    }
    return acc;
  };
  const sendTo = (bus: string, from: string, src: Stereo, pan: Param | undefined, db: number) => {
    const acc = busAcc(bus, from);
    if (acc) mixPanned(acc, src, pan, dbToGain(db), tempo);
  };

  /** Everything a track's audio depends on: its notes, instrument and effects, and the tracks that duck it. */
  const keys = new Map<string, string>();
  const trackKey = (name: string): string => {
    const known = keys.get(name);
    if (known !== undefined) return known;
    keys.set(name, name);
    const tp = byName.get(name);
    const key = tp
      ? JSON.stringify([name, ctx.rng.fork(`track:${name}`).next(), tp.notes, spec.instruments[tp.track.instrument], instrumentRecordings(spec.instruments[tp.track.instrument]).map((r) => !!recording(r)), tp.track.effects, tempo, sr, songSamples, loop, (deps.get(name) ?? []).map((d) => [byName.get(d)?.track.gain, trackKey(d)])])
      : name;
    keys.set(name, key);
    return key;
  };

  for (const name of order) {
    const tp = byName.get(name)!;
    const track = tp.track;
    const inst = spec.instruments[track.instrument];
    if (!inst) continue;
    const trng = ctx.rng.fork(`track:${name}`);
    // What code played comes with every render, so without effects there is nothing worth keeping.
    const given = inst.type === 'code' && !inst.effects?.length && !track.effects?.length;
    const cacheKey = ctx.tracks && !given && trackKey(name);
    const kept = cacheKey ? ctx.tracks!.get(cacheKey) : undefined;
    let buf = kept ? copyStereo(kept) : renderInstrument(inst, tp.notes, { ...tctx, rng: trng }, name, songSamples, loopSamples);
    const fx = track.effects?.length ? resolveRandom(track.effects, trng.fork('fx')) : undefined;
    if (!kept) {
      const tailS = fx && !loopSamples ? Math.ceil(Math.min(30, Math.max(0, effectsTail(fx, tctx))) * sr) : 0;
      buf = loopSamples ? wrapLoop(buf, loopSamples) : padTo(buf, buf.L.length + tailS);
      if (fx) (loopSamples ? applyLoopEffects : applyEffects)(buf, fx, tctx);
      if (cacheKey) ctx.tracks!.set(cacheKey, copyStereo(buf));
    }
    scaleInPlace(buf, dbToGain(num(resolveRandom(track.gain, trng.fork('gain')), 0)));
    if (track.steps?.length) scaleSteps(buf, track.steps, loop);
    if (keyNames.has(name)) keyBufs.set(name, buf);
    if (!inMix(track)) continue;
    ctx.onTrack?.(name, buf);
    const pan = track.pan !== undefined ? resolveRandom(track.pan, trng.fork('pan')) : undefined;
    const through = track.out ? busAcc(track.out, `track "${name}"`) : undefined;
    const dsts: { acc: Accum; gain: number }[] = [{ acc: through ?? master, gain: 1 }];
    for (const [bus, db] of Object.entries(track.sends ?? {})) {
      const acc = busAcc(bus, `track "${name}"`);
      if (acc) dsts.push({ acc, gain: dbToGain(db) });
    }
    mixPannedMulti(dsts, buf, pan, tempo);
  }

  // ── buses (in send order; sends that would form a cycle are dropped) ──
  const busDeps = new Map<string, string[]>();
  for (const b of busNames) busDeps.set(b, []);
  const reach = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return Object.keys(buses[from]?.sends ?? {}).some((n) => n in buses && accepted.has(`${from}>${n}`) && reach(n, to, seen));
  };
  const accepted = new Set<string>();
  for (const b of busNames) {
    for (const target of Object.keys(buses[b].sends ?? {})) {
      if (!(target in buses)) {
        ctx.warn(`bus "${b}": send to unknown bus "${target}"`);
        continue;
      }
      if (reach(target, b)) {
        ctx.warn(`bus "${b}": send to "${target}" would create a feedback loop — ignored`);
        continue;
      }
      accepted.add(`${b}>${target}`);
      busDeps.get(target)!.push(b);
    }
  }
  const busOrder = topoOrder(busNames, busDeps).order;
  for (const b of busOrder) {
    const input = busIn.get(b);
    if (!input || input.length === 0) continue;
    const bus = buses[b];
    const brng = ctx.rng.fork(`bus:${b}`);
    const fx = resolveRandom(bus.effects, brng.fork('fx'));
    const tailS = Math.ceil(Math.min(30, Math.max(0, effectsTail(fx, tctx))) * sr);
    const buf = loopSamples ? wrapLoop(input.toStereo(), loopSamples) : input.toStereo(input.length + tailS);
    busIn.delete(b);
    (loopSamples ? applyLoopEffects : applyEffects)(buf, fx, tctx);
    scaleInPlace(buf, dbToGain(num(resolveRandom(bus.gain, brng.fork('gain')), 0)));
    master.add(buf, 0);
    for (const [target, db] of Object.entries(bus.sends ?? {})) if (accepted.has(`${b}>${target}`)) sendTo(target, `bus "${b}"`, buf, undefined, db);
  }

  // ── output ──
  if (loopSamples) return wrapLoop(master.toStereo(), loopSamples, 0);
  const full = master.toStereo(Math.max(songSamples, master.length));
  let end = full.L.length;
  while (end > songSamples && Math.abs(full.L[end - 1]) < 1e-5 && Math.abs(full.R[end - 1]) < 1e-5) end--;
  return end === full.L.length ? full : { sampleRate: sr, L: full.L.slice(0, end), R: full.R.slice(0, end) };
}
