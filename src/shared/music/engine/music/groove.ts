// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Groove: converts beat events to timed notes in seconds with swing, metric accents and
 * seeded humanization (timing drift + jitter, velocity variation).
 */
import { hash01, type Rng } from '../rng';
import type { SeqEvent } from './parts';

export interface TimedNote {
  /** Seconds from the song start. */
  time: number;
  /** Seconds the note is held. */
  dur: number;
  midi: number;
  velocity: number;
  piece?: string;
  how?: string;
}

export interface GrooveOptions {
  tempo: number;
  beatsPerBar: number;
  /** 0..1 swing amount (1 = full triplet feel). */
  swing: number;
  /** Max timing deviation in ms. */
  timing: number;
  /** Max velocity deviation (0..1 scale). */
  velocity: number;
  rng: Rng;
  /** Loop length in seconds: events are wrapped into [0, loop). Otherwise clamped to ≥ 0. */
  loopSeconds?: number;
}

/** Piecewise-linear time warp that delays the second half of every `pair`-beat pair. */
export function swingBeat(beat: number, pair: number, amount: number): number {
  if (!(pair > 0) || !(amount > 0)) return beat;
  const a = Math.min(1, amount);
  const split = 0.5 + a / 6; // 0.5 straight → 2/3 triplet
  const k = Math.floor(beat / pair + 1e-9);
  const base = k * pair;
  const f = (beat - base) / pair;
  const g = f <= 0.5 ? (f / 0.5) * split : split + ((f - 0.5) / 0.5) * (1 - split);
  return base + g * pair;
}

/** Small velocity accent for the metric position (downbeats stronger, off-16ths softer). */
export function metricAccent(beat: number, beatsPerBar: number): number {
  const eps = 1e-6;
  const inBar = ((beat % beatsPerBar) + beatsPerBar) % beatsPerBar;
  if (inBar < eps || beatsPerBar - inBar < eps) return 0.06;
  const frac = inBar - Math.floor(inBar + eps);
  if (Math.abs(frac) < eps || Math.abs(frac - 1) < eps) {
    // Other beats: the mid-bar beat in even meters is a secondary downbeat.
    return beatsPerBar % 2 === 0 && Math.abs(inBar - beatsPerBar / 2) < eps ? 0.035 : 0.015;
  }
  if (Math.abs(frac - 0.5) < eps) return -0.015;
  return -0.06;
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/**
 * Apply swing, accents and humanize. Deterministic for a given rng. Timing deviation
 * combines a slow drift (players push/pull over a phrase) with per-note jitter.
 */
export function applyGroove(events: SeqEvent[], o: GrooveOptions): TimedNote[] {
  const spb = 60 / o.tempo;
  const salt = Math.floor(o.rng.next() * 1e9);
  const timingS = Math.max(0, o.timing) / 1000;
  const out: TimedNote[] = [];
  // Sort first so the rng draw order does not depend on part order quirks.
  const sorted = [...events].sort((a, b) => a.beat - b.beat || a.midi - b.midi);
  for (const e of sorted) {
    const pair = e.swingPair ?? 0.5;
    const b0 = swingBeat(e.beat, pair, o.swing);
    const b1 = swingBeat(e.beat + e.dur, pair, o.swing);
    // Slow drift: smooth random over ~2-beat segments; jitter: clipped gaussian.
    const seg = e.beat / 2;
    const i = Math.floor(seg);
    const x = seg - i;
    const sx = x * x * (3 - 2 * x);
    const da = hash01(i, salt) * 2 - 1;
    const db = hash01(i + 1, salt) * 2 - 1;
    const drift = da + (db - da) * sx;
    const jitter = clamp(o.rng.gauss() * 0.5, -1, 1);
    let dt = timingS * (0.55 * drift + 0.45 * jitter);
    const onBeat = Math.abs(e.beat - Math.round(e.beat)) < 1e-6;
    if (e.kickLike && onBeat) dt *= 0.2; // kick downbeats anchor the groove
    let vel = e.vel;
    if (e.accent) vel += metricAccent(e.beat, o.beatsPerBar);
    vel += o.velocity * clamp(o.rng.gauss() * 0.5, -1, 1);
    vel = clamp(vel, 0.02, 1);
    let time = b0 * spb + dt + (e.delaySec ?? 0);
    const dur = Math.max(0.01, (b1 - b0) * spb);
    if (o.loopSeconds && o.loopSeconds > 0) {
      time = ((time % o.loopSeconds) + o.loopSeconds) % o.loopSeconds;
    } else if (time < 0) time = 0;
    out.push({ time, dur, midi: e.midi, velocity: vel, piece: e.piece, ...(e.how ? { how: e.how } : {}) });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}
