// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Part expansion: every Part kind becomes absolute note events measured in beats
 * (quarter note = 1) from the song start. Groove (swing/humanize) is applied later.
 */
import type { Part } from '../spec/schema';
import { parseNoteName } from '../spec/notes';
import type { Rng } from '../rng';
import { timeValToSeconds } from '../render/params';
import { bassNote, parseChord, voiceChord, type Chord, type Key, keyPitchClasses } from './theory';

export interface SeqEvent {
  /** Absolute start in beats from the song start. */
  beat: number;
  /** Duration in beats. */
  dur: number;
  /** MIDI note (may be fractional after transposition). Kit hits keyed by name use NaN. */
  midi: number;
  /** Velocity 0..1 (before humanize/metric accent). */
  vel: number;
  /** Kit piece name, when the event targets a named piece. */
  piece?: string;
  /** How it is played, for an instrument that knows the word. */
  how?: string;
  /** Extra offset in seconds applied after swing (strum/stagger). */
  delaySec?: number;
  /** Apply the metric accent (stronger downbeats, softer off-beats). */
  accent?: boolean;
  /** Swing pair length in beats (0.5 = 16th swing, 1 = 8th swing, 0 = no swing). */
  swingPair?: number;
  /** Row/piece looks like a kick (protect its downbeat timing from humanize). */
  kickLike?: boolean;
}

export interface PartContext {
  beatsPerBar: number;
  tempo: number;
  key?: Key;
  rng: Rng;
  /** Kit piece names (for steps rows and note names that aren't pitches). */
  pieces?: Set<string>;
  /** Label for error messages, e.g. 'track "bass" part 2'. */
  label: string;
}

export interface ExpandedPart {
  events: SeqEvent[];
  /** Absolute start beat of the part. */
  startBeat: number;
  /** Absolute end beat (start + repeat × length). */
  endBeat: number;
}

const KICK_RE = /(^|[^a-z])(kick|bd|bassdrum|bass-drum|kik)/i;

function partError(ctx: PartContext, msg: string): Error {
  return new Error(`${ctx.label}: ${msg}`);
}

/** MIDI number or piece name from a NoteName. */
function resolveNote(n: number | string, ctx: PartContext): { midi: number; piece?: string } {
  if (typeof n === 'number') return { midi: n };
  if (ctx.pieces?.has(n)) return { midi: NaN, piece: n };
  const m = parseNoteName(n);
  if (m === undefined) {
    const hint = ctx.pieces ? ` or a kit piece (${[...ctx.pieces].join(', ')})` : '';
    throw partError(ctx, `invalid note "${n}" (expected a note name like "C4", "F#2", "Bb3", a MIDI number${hint})`);
  }
  return { midi: m };
}

function parseBeats(s: string, ctx: PartContext, token: string): number {
  let v: number;
  const frac = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(s);
  if (frac) v = parseFloat(frac[1]) / parseFloat(frac[2]);
  else v = Number(s);
  if (!Number.isFinite(v) || v <= 0) throw partError(ctx, `token "${token}": duration "${s}" must be a positive number of beats (e.g. 1, 0.5, 1/3)`);
  return v;
}

// ───────────────────────── notes / melody ─────────────────────────

function expandNotes(part: Extract<Part, { kind: 'notes' }>, ctx: PartContext): { events: SeqEvent[]; length: number } {
  const events: SeqEvent[] = [];
  let end = 0;
  for (const n of part.notes) {
    const r = resolveNote(n.n, ctx);
    const dur = n.d ?? 1;
    events.push({ beat: n.t, dur, midi: r.midi, piece: r.piece, vel: n.v ?? 0.8, swingPair: 0.5, accent: n.v === undefined, how: n.how });
    end = Math.max(end, n.t + dur);
  }
  return { events, length: end };
}

/** Parse a compact melody string into events relative to the part start. */
export function parseMelody(src: string, ctx: PartContext): { events: SeqEvent[]; length: number } {
  const events: SeqEvent[] = [];
  let t = 0;
  const tokens = src.split(/\s+/).filter((x) => x && x !== '|');
  tokens.forEach((tok, i) => {
    const fields = tok.split(':');
    if (fields.length < 1 || fields.length > 4 || !fields[0]) throw partError(ctx, `melody token ${i + 1} "${tok}": expected "pitch:beats[:velocity[:how]]" (e.g. "D5:1", "r:0.5", "C4+E4+G4:2:0.7")`);
    const [pitch, durStr, velStr, how] = fields;
    const dur = durStr === undefined || durStr === '' ? 1 : parseBeats(durStr, ctx, tok);
    let vel = 0.8;
    let explicit = false;
    if (velStr !== undefined && velStr !== '') {
      vel = Number(velStr);
      explicit = true;
      if (!Number.isFinite(vel) || vel < 0 || vel > 1) throw partError(ctx, `melody token ${i + 1} "${tok}": velocity "${velStr}" must be 0..1`);
    }
    if (/^(r|rest|-|_|\.)$/i.test(pitch)) {
      t += dur;
      return;
    }
    for (const p of pitch.split('+')) {
      let r: { midi: number; piece?: string };
      if (/^-?\d+(\.\d+)?$/.test(p)) r = { midi: Number(p) };
      else {
        try {
          r = resolveNote(p, ctx);
        } catch {
          const hint = ctx.pieces ? `, or a kit piece (${[...ctx.pieces].join(', ')})` : '';
          throw partError(ctx, `melody token ${i + 1} "${tok}": invalid pitch "${p}" (expected e.g. C4, F#3, Bb5, a MIDI number, "r" for a rest${hint})`);
        }
      }
      events.push({ beat: t, dur, midi: r.midi, piece: r.piece, vel, swingPair: 0.5, accent: !explicit, how: how || undefined });
    }
    t += dur;
  });
  return { events, length: t };
}

// ───────────────────────── steps ─────────────────────────

/** Velocity for a step character, or undefined for a rest. Throws on unknown characters. */
function stepVelocity(ch: string, ctx: PartContext, row: string): number | undefined {
  switch (ch) {
    case 'x':
      return 0.8;
    case 'X':
      return 1;
    case 'o':
      return 0.38;
    case 'O':
      return 0.55;
    case '.':
    case '-':
    case '_':
      return undefined;
    default:
      if (/[1-9]/.test(ch)) return parseInt(ch, 10) / 9;
      throw partError(ctx, `steps row "${row}": unknown step character "${ch}" (use x = hit, X = accent, o = ghost, . or - = rest, | to separate beats)`);
  }
}

function cleanSteps(s: string): string {
  return s.replace(/[|\s]/g, '');
}

function expandSteps(part: Extract<Part, { kind: 'steps' }>, ctx: PartContext, barsBeats?: number): { events: SeqEvent[]; length: number } {
  const spb = part.stepsPerBeat ?? 4;
  if (spb <= 0) throw partError(ctx, 'stepsPerBeat must be ≥ 1');
  const rows = Object.entries(part.rows).map(([k, v]) => [k, cleanSteps(v)] as [string, string]);
  const longest = Math.max(1, ...rows.map(([, s]) => s.length));
  const patternBeats = longest / spb;
  const lengthBeats = barsBeats ?? Math.max(ctx.beatsPerBar, Math.ceil(patternBeats / ctx.beatsPerBar - 1e-9) * ctx.beatsPerBar);
  const totalSteps = Math.round(lengthBeats * spb);
  const swingPair = spb % 3 === 0 ? 0 : spb === 2 ? 1 : 0.5;
  const events: SeqEvent[] = [];
  for (const [key, s] of rows) {
    if (!s.length) continue;
    const r = resolveNote(key, ctx);
    const kickLike = !!r.piece && KICK_RE.test(key);
    // Shorter rows tile to the longest row; the whole pattern tiles to fill `bars`.
    const rowLen = longest % s.length === 0 ? s.length : longest;
    for (let i = 0; i < totalSteps; i++) {
      const j = i % rowLen;
      const ch = j < s.length ? s[j] : '.';
      const vel = stepVelocity(ch, ctx, key);
      if (vel === undefined) continue;
      events.push({ beat: i / spb, dur: 1 / spb, midi: r.midi, piece: r.piece, vel, accent: ch === 'x', swingPair, kickLike });
    }
  }
  return { events, length: lengthBeats };
}

// ───────────────────────── chords ─────────────────────────

interface ChordSlot {
  chord: Chord | null; // null = rest
  start: number; // beats rel. part
  dur: number;
}

/** Parse a progression string ("Dm7 Bbmaj7 F C/E", "Am:2 G:2 F:4", "%" = repeat, "r"/"N.C." = rest). */
export function parseProgression(src: string, beatsPerBar: number, label = 'chords'): ChordSlot[] {
  const out: ChordSlot[] = [];
  let t = 0;
  let prev: Chord | null = null;
  const tokens = src.split(/\s+/).filter((x) => x && x !== '|');
  for (const tok of tokens) {
    const ci = tok.lastIndexOf(':');
    const sym = ci > 0 ? tok.slice(0, ci) : tok;
    let dur = beatsPerBar;
    if (ci > 0) {
      dur = Number(tok.slice(ci + 1));
      if (!Number.isFinite(dur) || dur <= 0) throw new Error(`${label}: chord token "${tok}": beats must be a positive number`);
    }
    let chord: Chord | null;
    if (/^(r|rest|n\.?c\.?)$/i.test(sym)) chord = null;
    else if (sym === '%' || sym === '-') chord = prev;
    else {
      try {
        chord = parseChord(sym);
      } catch (e) {
        throw new Error(`${label}: ${(e as Error).message}`);
      }
    }
    out.push({ chord, start: t, dur });
    if (chord) prev = chord;
    t += dur;
  }
  return out;
}

/** Hits of a rhythm string aligned to the bar grid: [startBeat, durBeats, velocity, accented]. Ties: "_" or "=" extend the previous hit. */
function rhythmHits(rhythm: string, beatsPerBar: number, totalBeats: number, ctx: PartContext): [number, number, number, boolean][] {
  const s = cleanSteps(rhythm);
  if (!s.length) return [];
  const step = beatsPerBar / s.length;
  const hits: [number, number, number, boolean][] = [];
  const bars = Math.ceil(totalBeats / beatsPerBar - 1e-9);
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < s.length; i++) {
      const t = b * beatsPerBar + i * step;
      if (t >= totalBeats - 1e-9) break;
      const ch = s[i];
      if (ch === '=' || (ch === '_' && hits.length)) {
        if (hits.length) hits[hits.length - 1][1] += step;
        continue;
      }
      const v = stepVelocity(ch, ctx, 'rhythm');
      if (v === undefined) continue;
      hits.push([t, step, v, ch === 'x']);
    }
  }
  return hits;
}

function slotAt(slots: ChordSlot[], t: number): ChordSlot | undefined {
  for (const s of slots) if (t >= s.start - 1e-9 && t < s.start + s.dur - 1e-9) return s;
  return undefined;
}

function arpOrder(notes: number[], pattern: string, count: number, rng: Rng): number[] {
  const n = notes.length;
  if (!n) return [];
  const idx: number[] = [];
  switch (pattern) {
    case 'down':
      for (let i = 0; i < count; i++) idx.push(n - 1 - (i % n));
      break;
    case 'updown': {
      const cycle = n > 1 ? [...Array(n).keys(), ...[...Array(n - 2).keys()].map((k) => n - 2 - k)] : [0];
      for (let i = 0; i < count; i++) idx.push(cycle[i % cycle.length]);
      break;
    }
    case 'converge': {
      const cycle: number[] = [];
      let lo = 0;
      let hi = n - 1;
      while (lo <= hi) {
        cycle.push(lo++);
        if (lo <= hi) cycle.push(hi--);
      }
      for (let i = 0; i < count; i++) idx.push(cycle[i % cycle.length]);
      break;
    }
    case 'random': {
      let last = -1;
      for (let i = 0; i < count; i++) {
        let k = rng.int(0, n - 1);
        if (n > 1 && k === last) k = (k + 1 + rng.int(0, n - 2)) % n;
        idx.push(k);
        last = k;
      }
      break;
    }
    default: // up, played (played order handled by caller)
      for (let i = 0; i < count; i++) idx.push(i % n);
  }
  return idx.map((i) => notes[i]);
}

/** Next chord's bass after `slot` (for approach notes). */
function approachNote(cur: number, next: number, key: Key | undefined): number {
  const diff = next - cur;
  if (Math.abs(diff) <= 2) return cur;
  const dir = diff > 0 ? -1 : 1; // approach from the side we're coming from
  if (key) {
    const pcs = keyPitchClasses(key);
    for (let d = 1; d <= 2; d++) {
      const cand = next + dir * d;
      if (pcs.includes(((cand % 12) + 12) % 12)) return cand;
    }
  }
  return next + dir;
}

function expandChords(part: Extract<Part, { kind: 'chords' }>, ctx: PartContext, barsBeats?: number): { events: SeqEvent[]; length: number } {
  const bpb = ctx.beatsPerBar;
  const style = part.style ?? 'block';
  const isBass = style === 'bass' || style === 'root';
  const octave = part.octave ?? (isBass ? 3 : 4);
  const base = parseProgression(part.progression, bpb, ctx.label);
  const progBeats = base.reduce((a, s) => Math.max(a, s.start + s.dur), 0);
  const inferred = Math.max(bpb, Math.ceil(progBeats / bpb - 1e-9) * bpb);
  const length = barsBeats ?? inferred;
  // Tile the progression to fill `bars`.
  const slots: ChordSlot[] = [];
  if (progBeats > 0) {
    for (let off = 0; off < length - 1e-9; off += Math.max(progBeats, 1e-3)) {
      for (const s of base) {
        if (off + s.start >= length - 1e-9) break;
        slots.push({ chord: s.chord, start: off + s.start, dur: Math.min(s.dur, length - off - s.start) });
      }
      if (!barsBeats) break;
    }
  }
  // Voice-led voicings per slot.
  const voicings = new Map<ChordSlot, number[]>();
  const basses = new Map<ChordSlot, number>();
  let prevV: number[] | undefined;
  let prevB: number | undefined;
  for (const s of slots) {
    if (!s.chord) continue;
    const v = voiceChord(s.chord, { octave, voicing: part.voicing, prev: prevV, includeBass: true });
    voicings.set(s, v);
    prevV = s.chord.bass !== undefined && v.length > 1 ? v.slice(1) : v;
    const b = bassNote(s.chord, octave, prevB);
    basses.set(s, b);
    prevB = b;
  }
  const events: SeqEvent[] = [];
  const push = (beat: number, dur: number, midi: number, vel: number, accent: boolean, delaySec = 0) =>
    events.push({ beat, dur, midi, vel, accent, delaySec, swingPair: 0.5 });
  const defaultRhythm: Record<string, string> = {
    stab: bpb === 4 ? 'x..x..x...x..x..' : 'x.'.repeat(Math.max(1, Math.round(bpb))),
    bass: 'x.'.repeat(Math.max(1, Math.round(bpb * 2))),
  };

  switch (style) {
    case 'block':
    case 'pad':
    case 'root': {
      for (const s of slots) {
        if (!s.chord) continue;
        const notes = style === 'root' ? [basses.get(s)!] : voicings.get(s)!;
        if (style === 'pad') {
          // Long, overlapping, softly staggered attacks; top voice slightly louder.
          notes.forEach((_, i) => {
            const stagger = 0.004 + ctx.rng.range(0, 0.035);
            const vel = 0.62 + (i === notes.length - 1 ? 0.06 : 0) + ctx.rng.range(-0.03, 0.03);
            push(s.start, s.dur + 0.08, notes[i], vel, false, stagger);
          });
        } else {
          for (let i = 0; i < notes.length; i++) push(s.start, s.dur * (style === 'root' ? 0.98 : 0.97), notes[i], style === 'root' ? 0.8 : 0.72 - (i === 0 ? 0 : 0.02), true);
        }
      }
      break;
    }
    case 'stab':
    case 'strum':
    case 'bass': {
      const rhythm = part.rhythm ?? defaultRhythm[style];
      const rhythmStep = rhythm ? bpb / Math.max(1, cleanSteps(rhythm).length) : bpb;
      const hits = rhythm ? rhythmHits(rhythm, bpb, length, ctx) : slots.filter((s) => s.chord).map((s) => [s.start, s.dur, 0.8, true] as [number, number, number, boolean]);
      hits.forEach(([t, d, v, acc], hi) => {
        const s = slotAt(slots, t);
        if (!s || !s.chord) return;
        // Hits never ring past the chord they belong to (except ties within the chord).
        const until = Math.min(t + d, s.start + s.dur);
        const nextHit = hits[hi + 1];
        if (style === 'stab') {
          const dur = Math.min(until - t, Math.max(0.12, (until - t) * 0.6));
          for (const n of voicings.get(s)!) push(t, dur, n, v * 0.95, acc);
        } else if (style === 'strum') {
          const notes = voicings.get(s)!;
          // Down-strokes on the beat (8th rhythms) or on 8ths (16th rhythms); up-strokes in between.
          const unit = rhythmStep >= 0.5 - 1e-9 ? 1 : 0.5;
          const down = Math.abs(t / unit - Math.round(t / unit)) < 1e-6;
          const ordered = down ? notes : [...notes].reverse();
          const spread = 0.01 + ctx.rng.range(0, 0.015); // 10-25 ms per string
          const dur = nextHit ? Math.min(nextHit[0], s.start + s.dur) - t : s.start + s.dur - t;
          ordered.forEach((n, k) => {
            const vk = v * (down ? 1 - k * 0.04 : 0.85 - k * 0.03);
            push(t, Math.max(0.05, dur), n, Math.max(0.1, vk), acc, k * spread * (down ? 1 : 0.7));
          });
        } else {
          // bass: root on the rhythm; the last hit before a chord change approaches the next root.
          let n = basses.get(s)!;
          const isLastInChord = !nextHit || nextHit[0] >= s.start + s.dur - 1e-9;
          const ns = slotAt(slots, s.start + s.dur + 1e-6);
          if (isLastInChord && part.rhythm === undefined && ns && ns.chord && ns !== s && t > s.start + 1e-9) {
            n = approachNote(n, basses.get(ns)!, ctx.key);
          }
          const gap = nextHit ? Math.min(nextHit[0], until) - t : until - t;
          push(t, Math.max(0.05, Math.min(until - t, gap) * 0.92), n, v, acc);
        }
      });
      break;
    }
    case 'arp': {
      const a = part.arp ?? {};
      const stepBeats = timeValToSeconds(a.rate ?? '1/16', 60, 0.25); // at 60 BPM seconds = beats
      const octs = Math.max(1, a.octaves ?? 1);
      const gate = Math.min(1.5, Math.max(0.05, a.gate ?? 0.8));
      const pattern = a.pattern ?? 'up';
      for (const s of slots) {
        if (!s.chord) continue;
        let base = voicings.get(s)!;
        if (s.chord.bass !== undefined && base.length > 1) base = base.slice(1);
        let notes: number[] = [];
        for (let o = 0; o < octs; o++) notes.push(...base.map((n) => n + 12 * o));
        if (pattern !== 'played') notes = [...notes].sort((x, y) => x - y);
        else {
          // Chord-symbol order: root, 3rd, 5th, ... placed in the voicing's register.
          const order = s.chord.intervals.map((iv) => (s.chord!.root + iv) % 12);
          notes = [...notes].sort((x, y) => order.indexOf(x % 12) - order.indexOf(y % 12) || x - y);
        }
        const count = Math.max(1, Math.round(s.dur / stepBeats));
        const seq = arpOrder(notes, pattern, count, ctx.rng);
        seq.forEach((n, i) => {
          const t = s.start + i * stepBeats;
          if (t >= s.start + s.dur - 1e-9) return;
          push(t, stepBeats * gate, n, 0.72, true);
        });
      }
      break;
    }
    case 'broken': {
      const rate = part.arp?.rate ?? '1/8';
      const stepBeats = timeValToSeconds(rate, 60, 0.5);
      for (const s of slots) {
        if (!s.chord) continue;
        const v = voicings.get(s)!;
        const low = basses.get(s)! + 12 <= v[0] ? basses.get(s)! + 12 : basses.get(s)!;
        const upper = v.filter((n) => n > low);
        // Alberti-style: bass, top, middle, top...
        const top = upper.length - 1;
        const cycle = upper.length >= 3 ? [-1, top, 0, top - 1, -1, top, 1, top - 1] : upper.length === 2 ? [-1, 1, 0, 1] : [-1, 0];
        const count = Math.max(1, Math.round(s.dur / stepBeats));
        for (let i = 0; i < count; i++) {
          const k = cycle[i % cycle.length];
          const n = k < 0 ? low : upper[Math.max(0, Math.min(upper.length - 1, k))];
          const t = s.start + i * stepBeats;
          const dur = k < 0 ? Math.min(s.start + s.dur - t, stepBeats * 4) : Math.min(s.start + s.dur - t, stepBeats * 1.8);
          push(t, dur, n, k < 0 ? 0.74 : 0.6, true);
        }
      }
      break;
    }
  }
  return { events, length };
}

// ───────────────────────── placement ─────────────────────────

/** Expand a part into absolute events (bar offset, repeat, transpose and velocity applied). */
export function expandPart(part: Part, ctx: PartContext): ExpandedPart {
  const bpb = ctx.beatsPerBar;
  const barsBeats = part.bars !== undefined ? part.bars * bpb : undefined;
  if (barsBeats !== undefined && !(barsBeats > 0)) throw partError(ctx, '`bars` must be > 0');
  let body: { events: SeqEvent[]; length: number };
  switch (part.kind) {
    case 'notes':
      body = expandNotes(part, ctx);
      break;
    case 'melody':
      body = parseMelody(part.notes, ctx);
      break;
    case 'steps':
      body = expandSteps(part, ctx, barsBeats);
      break;
    case 'chords':
      body = expandChords(part, ctx, barsBeats);
      break;
  }
  const length = barsBeats ?? Math.max(bpb, Math.ceil(body.length / bpb - 1e-9) * bpb);
  const startBeat = ((part.bar ?? 1) - 1) * bpb;
  const repeat = Math.max(1, part.repeat ?? 1);
  const transpose = part.transpose ?? 0;
  const [velFrom, velTo] = Array.isArray(part.velocity) ? part.velocity : [part.velocity ?? 1, part.velocity ?? 1];
  // A swell reaches its end where the part is cut (`until`), not after it.
  const swellBeats = Math.max(1, Math.min(repeat * length, part.until !== undefined ? (part.until - 1) * bpb - startBeat : Infinity) - 1);
  const events: SeqEvent[] = [];
  for (let r = 0; r < repeat; r++) {
    const off = startBeat + r * length;
    for (const e of body.events) {
      if (e.beat >= length - 1e-9) continue; // truncated by `bars`
      events.push({
        ...e,
        beat: off + e.beat,
        ...(part.how && !e.how ? { how: part.how } : {}),
        dur: Math.min(e.dur, length - e.beat + (part.kind === 'chords' && part.style === 'pad' ? 0.25 : 0)),
        midi: e.piece ? e.midi : e.midi + transpose,
        vel: Math.max(0, Math.min(1, e.vel * (velFrom + (velTo - velFrom) * Math.min(1, (r * length + e.beat) / swellBeats)))),
      });
    }
  }
  return { events, startBeat, endBeat: startBeat + repeat * length };
}
