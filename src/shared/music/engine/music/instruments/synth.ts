// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Synth instrument: per-note layer rendering with polyphony + voice stealing, mono legato
 * with glide, velocity → loudness/brightness and per-note random variation.
 */
import type { Layer, Points, SynthInstrument } from '../../spec/schema';
import { resolveRandom } from '../../render/params';
import { midiToFreq } from '../../spec/notes';
import type { RenderContext, Stereo } from '../../types';
import { Accum, VoicePool, audibleLength, velocityGain, type Voice } from '../buffer';
import type { TimedNote } from '../groove';
import { applyBrightness, hasRandom, sumParams } from '../transform';
import { renderVoiceLayers } from './oneshot';

interface Phrase {
  notes: TimedNote[];
  start: number;
  end: number;
}

/** Group notes into legato phrases for mono playback (a note overlapping/touching the previous one continues the phrase). */
export function legatoPhrases(notes: TimedNote[]): Phrase[] {
  const out: Phrase[] = [];
  let cur: Phrase | undefined;
  for (const n of notes) {
    if (cur && n.time <= cur.end + 0.002 && n.time > cur.start) {
      cur.notes.push(n);
      cur.end = Math.max(n.time + n.dur, n.time + 0.01);
    } else {
      cur = { notes: [n], start: n.time, end: n.time + n.dur };
      out.push(cur);
    }
  }
  return out;
}

/** Pitch automation (semitones relative to the phrase's first note) for a legato phrase. */
export function glidePoints(ph: Phrase, glide: number): Points {
  const base = ph.notes[0].midi;
  const g = Math.max(0.003, glide);
  const pts: [number, number][] = [[0, 0]];
  let prev = 0;
  for (let k = 1; k < ph.notes.length; k++) {
    const t = ph.notes[k].time - ph.start;
    const d = ph.notes[k].midi - base;
    pts.push([t, prev], [t + g, d]);
    prev = d;
  }
  return { points: pts, curve: 'linear' };
}

const VARIANTS = 2;
/** ~96 MB of float audio per instrument render. */
const CACHE_FLOATS = 24_000_000;

interface CacheEntry {
  buf: Stereo;
  len: number;
}

/** Small LRU of rendered notes; each key keeps up to VARIANTS renders used round-robin. */
class NoteCache {
  private map = new Map<string, { items: CacheEntry[]; next: number }>();
  private floats = 0;
  constructor(private readonly budget: number) {}
  /** A cached render, or undefined when a new variant should be rendered. */
  get(key: string): CacheEntry | undefined {
    const e = this.map.get(key);
    if (!e || e.items.length < VARIANTS) return undefined;
    this.map.delete(key);
    this.map.set(key, e); // LRU touch
    const item = e.items[e.next % e.items.length];
    e.next++;
    return item;
  }
  put(key: string, item: CacheEntry): void {
    let e = this.map.get(key);
    if (!e) {
      e = { items: [], next: 0 };
      this.map.set(key, e);
    }
    e.items.push(item);
    this.floats += item.buf.L.length * 2;
    for (const [k, v] of this.map) {
      if (this.floats <= this.budget) break;
      if (k === key) continue;
      for (const it of v.items) this.floats -= it.buf.L.length * 2;
      this.map.delete(k);
    }
  }
}

function followsNote(l: Layer): boolean {
  const s = l.source;
  return (s.type === 'osc' || s.type === 'fm' || s.type === 'pluck') && s.freq === undefined;
}

export function renderSynth(inst: SynthInstrument, notes: TimedNote[], ctx: RenderContext, label: string, capacity: number): Accum {
  const sr = ctx.sampleRate;
  const out = new Accum(sr, capacity);
  const pool = new VoicePool(out);
  const poly = Math.max(1, Math.floor(inst.polyphony ?? 16));
  const ampSens = inst.velocity?.amp ?? 0.7;
  const bright = inst.velocity?.brightness ?? 0.3;
  const glide = Math.max(0, inst.glide ?? 0);
  const rng = ctx.rng.fork(`synth:${label}`);
  const phrases: Phrase[] = poly === 1 ? legatoPhrases(notes) : notes.map((n) => ({ notes: [n], start: n.time, end: n.time + n.dur }));
  const fade = Math.round((poly === 1 ? 0.006 : 0.004) * sr);
  // Repeated identical notes (same pitch, velocity bucket, length) reuse up to VARIANTS renders
  // when nothing in the instrument is randomised: big savings on looping pads/keys, still varied.
  const cache = hasRandom(inst.layers) ? undefined : new NoteCache(CACHE_FLOATS);

  phrases.forEach((ph, i) => {
    const first = ph.notes[0];
    const start = Math.round(ph.start * sr);
    pool.flushBefore(start);
    while (pool.active.length >= poly) {
      // Steal: prefer voices already releasing, then the oldest.
      const act = pool.active;
      let victim: Voice | undefined;
      for (const v of act) if (v.gateEnd <= start && (!victim || v.start < victim.start)) victim = v;
      if (!victim) for (const v of act) if (!victim || v.start < victim.start) victim = v;
      pool.cut(victim!, start, fade);
    }
    const gate = Math.max(0.005, ph.end - ph.start);
    // Brightness uses a quantised velocity (inaudible steps) so cached renders can be shared;
    // loudness uses the exact velocity at mix time.
    const vb = bright > 0 ? Math.round(first.velocity * 20) / 20 : 0.75;
    const key = cache && ph.notes.length === 1 ? `${first.midi.toFixed(3)}|${vb}|${Math.round(gate * 1000)}` : undefined;
    let entry = key ? cache!.get(key) : undefined;
    if (!entry) {
      const nrng = rng.fork(i);
      let layers = resolveRandom(inst.layers, nrng.fork('rand')).filter((l) => !l.mute);
      layers = layers.map((l) => applyBrightness(l, vb, bright));
      if (ph.notes.length > 1) {
        const pts = glidePoints(ph, glide);
        layers = layers.map((l) => {
          if (!followsNote(l)) return l;
          const src = l.source as Extract<Layer['source'], { type: 'osc' | 'fm' | 'pluck' }>;
          return { ...l, source: { ...src, pitch: sumParams(src.pitch, pts) } };
        });
      }
      const noteCtx: RenderContext = {
        ...ctx,
        rng: nrng,
        note: { freq: midiToFreq(first.midi), midi: first.midi, velocity: first.velocity, gate },
      };
      const buf = renderVoiceLayers(layers, gate, noteCtx);
      entry = { buf, len: audibleLength(buf) };
      if (key) cache!.put(key, entry);
    }
    if (entry.len === 0) return;
    const g = velocityGain(first.velocity, ampSens);
    pool.add({ buf: entry.buf, start, end: start + entry.len, gateEnd: start + Math.round(gate * sr), gainL: g, gainR: g, midi: first.midi, shared: !!key });
  });
  pool.finish();
  return out;
}
