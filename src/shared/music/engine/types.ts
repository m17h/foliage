// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Runtime types shared by every part of the renderer. Platform-agnostic: no Node or
 * browser APIs may be used anywhere in @soundengine/core.
 */
import type { Rng } from './rng';

/** Stereo audio buffer. All internal processing is stereo float32 at ctx.sampleRate. */
export interface Stereo {
  sampleRate: number;
  L: Float32Array;
  R: Float32Array;
}

/** What an instrument written as code played, in the 16 bits it came in (times `scale`): half the memory. */
export interface Narrow {
  sampleRate: number;
  scale: number;
  L: Int16Array;
  R: Int16Array;
}

/** A track's sound. `key`: the same key is the same sound. */
export type TrackAudio = (Stereo | Narrow) & { key?: string };

export const isNarrow = (audio: Stereo | Narrow): audio is Narrow => audio.L instanceof Int16Array;

export function widen(audio: Stereo | Narrow): Stereo {
  if (!isNarrow(audio)) return audio;
  const { sampleRate, scale } = audio;
  const wide = (x: Int16Array): Float32Array => {
    const out = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = x[i] * scale;
    return out;
  };
  return { sampleRate, L: wide(audio.L), R: wide(audio.R) };
}

/** Context for the note currently being rendered (music voices only). */
export interface NoteContext {
  freq: number;
  midi: number;
  velocity: number; // 0..1
  gate: number; // seconds the note is held
}

export interface RenderContext {
  sampleRate: number;
  /** BPM, for tempo-synced times. 120 when the spec has none. */
  tempo: number;
  rng: Rng;
  warn(message: string): void;
  /** Present while rendering a music voice. */
  note?: NoteContext;
  /** Sidechain key lookup for the `duck` effect (sfx: layer names, music: track names). */
  getKey?(name: string): Stereo | undefined;
  /** What an instrument written as code played for a track (../code/play.ts works it out beforehand). */
  played?(track: string): TrackAudio | undefined;
}

export function makeStereo(length: number, sampleRate: number): Stereo {
  return { sampleRate, L: new Float32Array(length), R: new Float32Array(length) };
}

export function stereoLength(b: Stereo): number {
  return b.L.length;
}

/** Mix `src` into `dst` starting at sample `offset`, with linear gain. Clips to dst length. */
export function mixInto(dst: Stereo, src: Stereo, offset = 0, gainL = 1, gainR = gainL): void {
  const start = Math.max(0, offset);
  const end = Math.min(dst.L.length, offset + src.L.length);
  for (let i = start; i < end; i++) {
    dst.L[i] += src.L[i - offset] * gainL;
    dst.R[i] += src.R[i - offset] * gainR;
  }
}

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => (g <= 1e-12 ? -240 : 20 * Math.log10(g));
