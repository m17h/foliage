// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Music renderer: parts → note events → groove → instrument voices → tracks (effects,
 * gain, pan, sends) → buses → mix. Master is applied by the caller (render/index.ts).
 * With `loop`, the output is exactly `bars` long and everything past the end is folded
 * back onto the start so the file loops seamlessly.
 */
import type { Bus, Effect, Instrument, MusicSpec, Param, Track } from '../spec/schema';
import { applyEffects, applyLoopEffects, effectsTail } from '../effects/index';
import { isStatic, num, paramArray, resolveRandom } from '../render/params';
import { createRng } from '../rng';
import { dbToGain, isNarrow, makeStereo, widen, type Narrow, type RenderContext, type Stereo, type TrackAudio } from '../types';
import { Accum, padTo, panGains, scaleInPlace, wrapLoop } from './buffer';
import { applyGroove, type TimedNote } from './groove';
import { longHash, SONG_RENDER_VERSION } from '../../rendered';
import { instrumentDuckKeys, instrumentPieceNames, renderInstrument } from './instruments/index';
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

/** Seconds a level takes to move at the start of a section. */
const STEP_TIME = 0.03;
/** Samples mixed at a time: what is worked on stays in the processor's own memory. */
const CHUNK = 4096;

export type LevelSteps = { time: number; db: number }[];

/** Samples `start` to `end` of a track, going from one gain to another over `ramp` samples (0: `from` all through). */
interface Stretch { start: number; end: number; from: number; to: number; ramp: number }

/** Levels that change at moments of the song, ready just before each moment. */
function stretches(steps: LevelSteps, n: number, sr: number, loop: boolean): Stretch[] {
  const ramp = Math.max(1, Math.round(STEP_TIME * sr));
  // A loop's last level goes back to its first at the end.
  const moves = loop ? [...steps, { time: n / sr, db: steps[0].db }] : steps;
  const out: Stretch[] = [];
  const add = (stretch: Stretch) => { if (stretch.end > stretch.start) out.push(stretch); };
  let from = dbToGain(steps[0].db);
  let k = 0;
  for (const { time, db } of moves) {
    const to = dbToGain(db);
    const at = Math.min(n, Math.max(0, Math.round(time * sr) - ramp));
    if (at > k) {
      add({ start: k, end: at, from, to: from, ramp: 0 });
      k = at;
    }
    if (at > 0) {
      const end = Math.min(n, k + ramp);
      add({ start: k, end, from, to, ramp });
      k = end;
    }
    from = to;
  }
  add({ start: k, end: n, from, to: from, ramp: 0 });
  return out;
}

/** A finished track at its level, read piece by piece: nothing is copied to change how loud it is. */
export class Leveled {
  readonly length: number;
  private readonly stretches: Stretch[];
  constructor(readonly audio: Stereo | Narrow, private readonly gain = 1, steps?: LevelSteps, loop = false) {
    this.length = audio.L.length;
    this.stretches = steps?.length ? stretches(steps, this.length, audio.sampleRate, loop) : [];
  }

  /** Samples `at` to `at + count` into `L` and `R`. False when they are all silent: then nothing is written. */
  read(at: number, count: number, L: Float32Array, R: Float32Array): boolean {
    const { audio, gain } = this;
    const { L: left, R: right } = audio;
    let first = 0;
    while (first < count && left[at + first] === 0 && right[at + first] === 0) first++;
    if (first === count) return false;
    if (isNarrow(audio)) {
      const { scale } = audio;
      for (let i = 0; i < count; i++) {
        L[i] = Math.fround(left[at + i] * scale) * gain;
        R[i] = Math.fround(right[at + i] * scale) * gain;
      }
    } else for (let i = 0; i < count; i++) {
      L[i] = left[at + i] * gain;
      R[i] = right[at + i] * gain;
    }
    for (const { start, end, from, to, ramp } of this.stretches) {
      if (start >= at + count) break;
      if (end <= at) continue;
      for (let i = Math.max(0, start - at), last = Math.min(count, end - at); i < last; i++) {
        const g = ramp ? from + ((to - from) * (at + i - start)) / ramp : from;
        L[i] *= g;
        R[i] *= g;
      }
    }
    return true;
  }

  /** All of it as samples of its own. */
  whole(): Stereo {
    const out = makeStereo(this.length, this.audio.sampleRate);
    for (let at = 0; at < this.length; at += CHUNK) {
      const end = Math.min(this.length, at + CHUNK);
      this.read(at, end - at, out.L.subarray(at, end), out.R.subarray(at, end));
    }
    return out;
  }
}

function duckKeys(effects: Effect[] | undefined): string[] {
  return (effects ?? []).filter((e) => e.type === 'duck' && !e.bypass).map((e) => (e as { key: string }).key);
}

/** Adds a track to several places, each with its own gain, with constant-power panning (static or moving). `plain` gets it as it is, without panning. */
function mixPanned(dsts: { acc: Accum; gain: number }[], src: Leveled, pan: Param | undefined, tempo: number, plain?: Accum): void {
  const live = dsts.filter((d) => d.gain !== 0);
  const n = src.length;
  for (const acc of [...live.map((d) => d.acc), ...(plain ? [plain] : [])]) {
    acc.ensure(n);
    if (n > acc.length) acc.length = n;
  }
  const still = isStatic(pan) ? panGains(num(pan as never, 0)) : undefined;
  const moving = still ? undefined : paramArray(pan, n, src.audio.sampleRate, { tempo, salt: 7 });
  const l = new Float32Array(CHUNK);
  const r = new Float32Array(CHUNK);
  const left = new Float64Array(CHUNK);
  const right = new Float64Array(CHUNK);
  for (let at = 0; at < n; at += CHUNK) {
    const count = Math.min(CHUNK, n - at);
    if (!src.read(at, count, l, r)) continue;
    if (moving) for (let i = 0; i < count; i++) {
      const p = moving[at + i];
      const x = p < -1 ? -1 : p > 1 ? 1 : p;
      const th = ((x + 1) * Math.PI) / 4;
      left[i] = Math.min(1, Math.cos(th) * Math.SQRT2);
      right[i] = Math.min(1, Math.sin(th) * Math.SQRT2);
    }
    for (const { acc: { L, R }, gain } of live) {
      if (still) {
        const gl = still[0] * gain;
        const gr = still[1] * gain;
        for (let i = 0; i < count; i++) L[at + i] += l[i] * gl;
        for (let i = 0; i < count; i++) R[at + i] += r[i] * gr;
      } else for (let i = 0; i < count; i++) {
        L[at + i] += l[i] * (left[i] * gain);
        R[at + i] += r[i] * (right[i] * gain);
      }
    }
    if (plain) {
      const { L, R } = plain;
      for (let i = 0; i < count; i++) L[at + i] += l[i];
      for (let i = 0; i < count; i++) R[at + i] += r[i];
    }
  }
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

/**
 * The work a song is made of. Each piece holds all it needs, so any worker can do it, and gives the
 * same samples wherever it is done. `musicSteps` asks for them in rounds; the pieces of a round can
 * be done side by side.
 */
export interface TrackWork {
  kind: 'track';
  /** The same key is the same sound. */
  key: string;
  name: string;
  instrument: Instrument;
  effects?: Effect[];
  notes: TimedNote[];
  tempo: number;
  seed: number;
  sampleRate: number;
  songSamples: number;
  loopSamples?: number;
  /** The tracks it ducks under, as loud as they are in the mix. */
  under: Record<string, Stereo>;
  /** What its code played. */
  played?: TrackAudio;
}
export interface BusWork {
  kind: 'bus';
  name: string;
  bus: Bus;
  /** What was sent to it: the first `length` samples. Nobody needs it afterwards. */
  input: Stereo;
  length: number;
  tempo: number;
  seed: number;
  sampleRate: number;
  loopSamples?: number;
  under: Record<string, Stereo>;
}
export type MusicWork = TrackWork | BusWork;
export interface Made {
  audio: TrackAudio;
  warnings: string[];
}

function makeTrack({ name, instrument, notes, effects, sampleRate: sr, songSamples, loopSamples }: TrackWork, ctx: RenderContext): Stereo {
  const rng = ctx.rng.fork(`track:${name}`);
  let buf = renderInstrument(instrument, notes, { ...ctx, rng }, name, songSamples, loopSamples);
  const fx = effects?.length ? resolveRandom(effects, rng.fork('fx')) : undefined;
  const tailS = fx && !loopSamples ? Math.ceil(Math.min(30, Math.max(0, effectsTail(fx, ctx))) * sr) : 0;
  buf = loopSamples ? wrapLoop(buf, loopSamples) : padTo(buf, buf.L.length + tailS);
  if (fx) (loopSamples ? applyLoopEffects : applyEffects)(buf, fx, ctx);
  return buf;
}

function makeBus({ name, bus, input, length, sampleRate: sr, loopSamples }: BusWork, ctx: RenderContext): Stereo {
  const rng = ctx.rng.fork(`bus:${name}`);
  const fx = resolveRandom(bus.effects, rng.fork('fx'));
  const tailS = Math.ceil(Math.min(30, Math.max(0, effectsTail(fx, ctx))) * sr);
  const sent: Stereo = { sampleRate: sr, L: input.L.subarray(0, length), R: input.R.subarray(0, length) };
  const buf = loopSamples ? wrapLoop(sent, loopSamples) : makeStereo(length + tailS, sr);
  if (!loopSamples) {
    buf.L.set(sent.L);
    buf.R.set(sent.R);
  }
  (loopSamples ? applyLoopEffects : applyEffects)(buf, fx, ctx);
  scaleInPlace(buf, dbToGain(num(resolveRandom(bus.gain, rng.fork('gain')), 0)));
  return buf;
}

export function makeMusic(work: MusicWork): Made {
  const warnings: string[] = [];
  const ctx: RenderContext = {
    sampleRate: work.sampleRate,
    tempo: work.tempo,
    rng: createRng(work.seed),
    getKey: (name) => (Object.hasOwn(work.under, name) ? work.under[name] : undefined),
    played: () => (work.kind === 'track' ? work.played : undefined),
    warn: (message) => {
      if (!warnings.includes(message)) warnings.push(message);
    },
  };
  return { audio: work.kind === 'track' ? makeTrack(work, ctx) : makeBus(work, ctx), warnings };
}

/** A track as it goes into the mix: its sound, and how loud it is played. */
export interface HeardTrack {
  name: string;
  key: string;
  audio: TrackAudio;
  gain: number;
  steps?: LevelSteps;
}

export interface MusicMix {
  mix: Stereo;
  tracks: HeardTrack[];
  /** The tracks `options.sum` picks, added up without panning, buses or master. */
  sum: Stereo | null;
}

/** Renders a song: yields the work to do, takes what was made of it (in the same order), returns the mix. */
export function* musicSteps(spec: MusicSpec, ctx: RenderContext, options: { sum?: (track: string) => boolean } = {}): Generator<MusicWork[], MusicMix, Made[]> {
  const sr = ctx.sampleRate;
  const plan = planMusic(spec, ctx);
  const { tempo, songSamples, loop } = plan;
  const loopSamples = loop ? songSamples : undefined;
  const { seed } = ctx.rng;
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
  /** Everything a track's sound depends on: its notes, instrument and effects, and the tracks that duck it. */
  const keys = new Map<string, string>();
  const trackKey = (name: string): string => {
    const known = keys.get(name);
    if (known !== undefined) return known;
    keys.set(name, name);
    const tp = byName.get(name);
    if (!tp) return name;
    const under = (deps.get(name) ?? []).map((d) => [byName.get(d)?.track.gain, byName.get(d)?.track.steps, trackKey(d)]);
    const key = longHash(JSON.stringify([SONG_RENDER_VERSION, name, seed, tp.notes, spec.instruments[tp.track.instrument], ctx.played?.(name)?.key, tp.track.effects, tempo, sr, songSamples, loop, under]));
    keys.set(name, key);
    return key;
  };

  const finished = new Map<string, HeardTrack>();
  const keyBufs = new Map<string, Stereo>();
  const pick = (names: string[]): Record<string, Stereo> => Object.fromEntries(names.flatMap((n) => (keyBufs.has(n) ? [[n, keyBufs.get(n)!]] : [])));
  let waiting = order.filter((name) => spec.instruments[byName.get(name)!.track.instrument]);
  while (waiting.length) {
    const ready = waiting.filter((name) => !(deps.get(name) ?? []).some((d) => d !== name && waiting.includes(d)));
    // Of tracks that duck each other the first goes without.
    const round = ready.length ? ready : waiting.slice(0, 1);
    waiting = waiting.filter((name) => !round.includes(name));
    const sounds = new Map<string, TrackAudio>();
    const work = round.flatMap((name): TrackWork[] => {
      const { track, notes } = byName.get(name)!;
      const instrument = spec.instruments[track.instrument];
      const played = instrument.type === 'code' ? ctx.played?.(name) : undefined;
      // What code played and nothing is done to is finished as it is.
      if (played && !track.effects?.length && !instrument.effects?.length && instrument.gain === undefined && (loopSamples ? played.L.length === loopSamples : played.L.length >= songSamples)) {
        sounds.set(name, played);
        return [];
      }
      return [{ kind: 'track', key: trackKey(name), name, instrument, effects: track.effects, notes, tempo, seed, sampleRate: sr, songSamples, loopSamples, under: pick(deps.get(name) ?? []), played }];
    });
    const made = work.length ? yield work : [];
    work.forEach(({ name }, i) => {
      made[i].warnings.forEach(ctx.warn);
      sounds.set(name, made[i].audio);
    });
    for (const [name, audio] of sounds) {
      const { track } = byName.get(name)!;
      const gain = dbToGain(num(resolveRandom(track.gain, ctx.rng.fork(`track:${name}`).fork('gain')), 0));
      finished.set(name, { name, key: trackKey(name), audio, gain, steps: track.steps });
      if (keyNames.has(name)) keyBufs.set(name, new Leveled(audio, gain, track.steps, loop).whole());
    }
  }

  // ── mix ──
  const room = songSamples + Math.round(4 * sr);
  const master = new Accum(sr, room);
  const sum = options.sum ? new Accum(sr, room) : undefined;
  const busIn = new Map<string, Accum>();
  const busAcc = (bus: string, from: string): Accum | undefined => {
    if (!(bus in buses)) {
      ctx.warn(`${from}: send to unknown bus "${bus}" (buses: ${busNames.join(', ') || 'none'})`);
      return undefined;
    }
    let acc = busIn.get(bus);
    if (!acc) {
      acc = new Accum(sr, room);
      busIn.set(bus, acc);
    }
    return acc;
  };
  const tracks: HeardTrack[] = [];
  for (const name of order) {
    const heard = finished.get(name);
    const { track } = byName.get(name)!;
    if (!heard || !inMix(track)) continue;
    tracks.push(heard);
    const pan = track.pan !== undefined ? resolveRandom(track.pan, ctx.rng.fork(`track:${name}`).fork('pan')) : undefined;
    const through = track.out ? busAcc(track.out, `track "${name}"`) : undefined;
    const dsts: { acc: Accum; gain: number }[] = [{ acc: through ?? master, gain: 1 }];
    for (const [bus, db] of Object.entries(track.sends ?? {})) {
      const acc = busAcc(bus, `track "${name}"`);
      if (acc) dsts.push({ acc, gain: dbToGain(db) });
    }
    mixPanned(dsts, new Leveled(heard.audio, heard.gain, heard.steps, loop), pan, tempo, options.sum?.(name) ? sum : undefined);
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
  const busOut = new Map<string, Stereo>();
  let left = busOrder;
  while (left.length) {
    const ready = left.filter((b) => !busDeps.get(b)!.some((d) => left.includes(d)));
    left = left.filter((b) => !ready.includes(b));
    const work = ready.flatMap((b): BusWork[] => {
      for (const from of busOrder) {
        if (!busOut.has(from) || !accepted.has(`${from}>${b}`)) continue;
        const [gl, gr] = panGains(0);
        const gain = dbToGain(buses[from].sends[b]);
        busAcc(b, `bus "${from}"`)!.add(busOut.get(from)!, 0, gl * gain, gr * gain);
      }
      const input = busIn.get(b);
      busIn.delete(b);
      if (!input || input.length === 0) return [];
      return [{ kind: 'bus', name: b, bus: buses[b], input: { sampleRate: sr, L: input.L, R: input.R }, length: input.length, tempo, seed, sampleRate: sr, loopSamples, under: pick(duckKeys(buses[b].effects)) }];
    });
    const made = work.length ? yield work : [];
    work.forEach(({ name }, i) => {
      made[i].warnings.forEach(ctx.warn);
      busOut.set(name, widen(made[i].audio));
    });
  }
  for (const b of busOrder) if (busOut.has(b)) master.add(busOut.get(b)!, 0);

  // ── output ──
  const filled = (acc: Accum): Stereo => ({ sampleRate: sr, L: acc.L.subarray(0, acc.length), R: acc.R.subarray(0, acc.length) });
  const result = (mix: Stereo): MusicMix => ({ mix, tracks, sum: sum ? filled(sum) : null });
  if (loopSamples) return result(wrapLoop(filled(master), loopSamples, 0));
  const full = master.toStereo(Math.max(songSamples, master.length));
  let end = full.L.length;
  while (end > songSamples && Math.abs(full.L[end - 1]) < 1e-5 && Math.abs(full.R[end - 1]) < 1e-5) end--;
  return result(end === full.L.length ? full : { sampleRate: sr, L: full.L.slice(0, end), R: full.R.slice(0, end) });
}
