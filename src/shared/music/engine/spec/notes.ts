// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Note names, MIDI and frequency conversion. Music theory (chords/scales) lives in music/theory.ts. */

const PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** Parse "C4", "c#3", "Eb5", "F##2", "Bb-1" to a MIDI number (C4 = 60). Returns undefined if invalid. */
export function parseNoteName(name: string): number | undefined {
  const m = /^\s*([a-gA-G])([#b♯♭x]*)(-?\d+)?\s*$/.exec(name);
  if (!m) return undefined;
  let pc = PC[m[1].toLowerCase()];
  for (const ch of m[2]) pc += ch === '#' || ch === '♯' ? 1 : ch === 'x' ? 2 : -1;
  const octave = m[3] !== undefined ? parseInt(m[3], 10) : 4;
  return (octave + 1) * 12 + pc;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

/** Accepts MIDI numbers or names. Throws on invalid names. */
export function toMidi(n: number | string): number {
  if (typeof n === 'number') return n;
  const m = parseNoteName(n);
  if (m === undefined) throw new Error(`Invalid note name "${n}" (expected e.g. "C4", "F#2", "Bb3")`);
  return m;
}

export function noteToFreq(n: number | string): number {
  return midiToFreq(toMidi(n));
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function midiToName(midi: number): string {
  const r = Math.round(midi);
  return NAMES[((r % 12) + 12) % 12] + (Math.floor(r / 12) - 1);
}
