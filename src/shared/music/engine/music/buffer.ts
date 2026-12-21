// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Buffer helpers for the music renderer: growable accumulator, voice pool, loop wrapping, panning. */
import { makeStereo, type Stereo } from '../types';

/** A growable stereo mix bus. */
export class Accum {
  L: Float32Array;
  R: Float32Array;
  /** Highest written sample + 1. */
  length = 0;
  constructor(
    readonly sampleRate: number,
    capacity = 0,
  ) {
    this.L = new Float32Array(Math.max(16, capacity));
    this.R = new Float32Array(Math.max(16, capacity));
  }
  ensure(n: number): void {
    if (n <= this.L.length) return;
    let cap = this.L.length;
    while (cap < n) cap = Math.ceil(cap * 1.5) + 1024;
    const L = new Float32Array(cap);
    const R = new Float32Array(cap);
    L.set(this.L.subarray(0, this.length));
    R.set(this.R.subarray(0, this.length));
    this.L = L;
    this.R = R;
  }
  /** Add `src` at sample offset `at` (negative offsets drop the leading part). */
  add(src: Stereo, at: number, gainL = 1, gainR = gainL, srcLength = src.L.length): void {
    const start = Math.max(0, at);
    const end = at + srcLength;
    if (end <= start) return;
    this.ensure(end);
    const L = this.L;
    const R = this.R;
    const sL = src.L;
    const sR = src.R;
    for (let i = start; i < end; i++) {
      L[i] += sL[i - at] * gainL;
      R[i] += sR[i - at] * gainR;
    }
    if (end > this.length) this.length = end;
  }
  /** Copy out as a Stereo of exactly `len` samples (zero-padded / truncated). */
  toStereo(len = this.length): Stereo {
    const out = makeStereo(len, this.sampleRate);
    const n = Math.min(len, this.length);
    out.L.set(this.L.subarray(0, n));
    out.R.set(this.R.subarray(0, n));
    return out;
  }
}

/** Index after the last sample above `threshold` (so long silent effect tails can be skipped). */
export function audibleLength(b: Stereo, threshold = 1e-6): number {
  for (let i = b.L.length - 1; i >= 0; i--) {
    if (Math.abs(b.L[i]) > threshold || Math.abs(b.R[i]) > threshold) return i + 1;
  }
  return 0;
}

export interface Voice {
  buf: Stereo;
  /** Song sample where the voice starts. */
  start: number;
  /** Song sample after the last audible sample. */
  end: number;
  /** Song sample where the gate closes (release starts). */
  gateEnd: number;
  gainL: number;
  gainR: number;
  group?: string;
  midi?: number;
  /** Buffer is shared (e.g. from a render cache): copy before modifying. */
  shared?: boolean;
  id: number;
}

/**
 * Holds rendered voices until they finish so they can still be stolen or choked
 * (faded out) by later notes; memory stays bounded by the number of sounding voices.
 */
export class VoicePool {
  private voices: Voice[] = [];
  private nextId = 0;
  constructor(readonly out: Accum) {}

  get active(): readonly Voice[] {
    return this.voices;
  }

  /** Mix and drop voices that finished before sample `t`. */
  flushBefore(t: number): void {
    if (!this.voices.length) return;
    const keep: Voice[] = [];
    for (const v of this.voices) {
      if (v.end <= t) this.mix(v);
      else keep.push(v);
    }
    this.voices = keep;
  }

  add(v: Omit<Voice, 'id'>): Voice {
    const voice = { ...v, id: this.nextId++ };
    this.voices.push(voice);
    return voice;
  }

  /** Fade `v` out over `fade` samples starting at song sample `at`, then mix and drop it. */
  cut(v: Voice, at: number, fade: number): void {
    const rel = Math.max(0, at - v.start);
    const len = Math.min(v.buf.L.length, v.end - v.start);
    const f = Math.max(1, fade);
    if (rel < len) {
      if (v.shared) {
        const stop = Math.min(len, rel + f);
        v.buf = { sampleRate: v.buf.sampleRate, L: v.buf.L.slice(0, stop), R: v.buf.R.slice(0, stop) };
        v.shared = false;
      }
      for (let i = 0; i < f && rel + i < len; i++) {
        const g = 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / f);
        v.buf.L[rel + i] *= g;
        v.buf.R[rel + i] *= g;
      }
      const stop = Math.min(len, rel + f);
      v.end = v.start + stop;
    }
    this.voices = this.voices.filter((x) => x !== v);
    this.mix(v);
  }

  /** Mix everything that's left. */
  finish(): void {
    for (const v of this.voices) this.mix(v);
    this.voices = [];
  }

  private mix(v: Voice): void {
    const len = Math.max(0, Math.min(v.buf.L.length, v.end - v.start));
    this.out.add(v.buf, v.start, v.gainL, v.gainR, len);
  }
}

/**
 * Fold everything after `loopLen` back onto the start (seamless loops) and return a buffer
 * of `loopLen + tailRoom` samples with the tail region cleared for further processing.
 */
export function wrapLoop(src: Stereo, loopLen: number, tailRoom = 0): Stereo {
  const out = makeStereo(loopLen + Math.max(0, tailRoom), src.sampleRate);
  const n = src.L.length;
  const head = Math.min(n, loopLen);
  out.L.set(src.L.subarray(0, head));
  out.R.set(src.R.subarray(0, head));
  for (let i = loopLen; i < n; i++) {
    const j = i % loopLen;
    out.L[j] += src.L[i];
    out.R[j] += src.R[i];
  }
  return out;
}

/** Copy into a buffer at least `len` samples long (zero padded). */
export function padTo(src: Stereo, len: number): Stereo {
  if (src.L.length >= len) return src;
  const out = makeStereo(len, src.sampleRate);
  out.L.set(src.L);
  out.R.set(src.R);
  return out;
}

/** Balance-style constant-power pan gains with no boost at the extremes. */
export function panGains(p: number): [number, number] {
  const x = Math.max(-1, Math.min(1, p));
  const th = ((x + 1) * Math.PI) / 4;
  return [Math.min(1, Math.cos(th) * Math.SQRT2), Math.min(1, Math.sin(th) * Math.SQRT2)];
}

/** Perceptual velocity → gain curve. sens 0 = flat, 1 ≈ 40 dB range. */
export function velocityGain(v: number, sens: number): number {
  const s = Math.max(0, Math.min(1, sens));
  const x = 1 - s + s * Math.max(0, Math.min(1, v));
  return x * x;
}

export function scaleInPlace(b: Stereo, g: number): void {
  if (g === 1) return;
  for (let i = 0; i < b.L.length; i++) {
    b.L[i] *= g;
    b.R[i] *= g;
  }
}
