// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Music theory: chord symbols, scales/modes, keys and voice-led chord voicings.
 * Pure functions, no audio. Pitch classes are 0..11 with C = 0; pitches are MIDI numbers.
 */

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parse a pitch-class name such as "C", "F#", "Bb", "Ebb". Returns undefined if invalid. */
export function parsePitchClass(name: string): number | undefined {
  const m = /^([A-Ga-g])([#b♯♭]*)$/.exec(name.trim());
  if (!m) return undefined;
  let pc = LETTER_PC[m[1].toUpperCase()];
  for (const ch of m[2]) pc += ch === '#' || ch === '♯' ? 1 : -1;
  return ((pc % 12) + 12) % 12;
}

// ───────────────────────── chords ─────────────────────────

export interface Chord {
  /** The original symbol. */
  symbol: string;
  /** Root pitch class 0..11. */
  root: number;
  /** Semitone intervals above the root, ascending, starting with 0. Extensions keep their compound size (9 = 14). */
  intervals: number[];
  /** Bass pitch class for slash chords ("C/E" → 4). */
  bass?: number;
  /** Normalised quality suffix, e.g. "m7". */
  quality: string;
}

/** Base qualities, longest-match first. Values are intervals above the root. */
const QUALITIES: [string[], number[]][] = [
  [['maj13', 'M13', 'Δ13'], [0, 4, 7, 11, 14, 21]],
  [['m13', 'min13', '-13'], [0, 3, 7, 10, 14, 21]],
  [['13'], [0, 4, 7, 10, 14, 21]],
  [['maj11', 'M11', 'Δ11'], [0, 4, 7, 11, 14, 17]],
  [['m11', 'min11', '-11'], [0, 3, 7, 10, 14, 17]],
  [['11'], [0, 7, 10, 14, 17]],
  [['maj9', 'M9', 'Δ9'], [0, 4, 7, 11, 14]],
  [['mMaj9', 'mM9', 'minMaj9'], [0, 3, 7, 11, 14]],
  [['m9', 'min9', '-9'], [0, 3, 7, 10, 14]],
  [['69', '6/9', '6add9'], [0, 4, 7, 9, 14]],
  [['m69', 'm6/9'], [0, 3, 7, 9, 14]],
  [['9sus4', '9sus'], [0, 5, 7, 10, 14]],
  [['9'], [0, 4, 7, 10, 14]],
  [['mMaj7', 'mM7', 'minMaj7', 'm(maj7)', '-Δ7'], [0, 3, 7, 11]],
  [['maj7', 'M7', 'Δ7', 'Δ', 'ma7', 'major7'], [0, 4, 7, 11]],
  [['m7b5', 'min7b5', '-7b5', 'ø7', 'ø', 'h7'], [0, 3, 6, 10]],
  [['dim7', '°7', 'o7'], [0, 3, 6, 9]],
  [['m7', 'min7', '-7', 'mi7'], [0, 3, 7, 10]],
  [['7sus4', '7sus'], [0, 5, 7, 10]],
  [['7sus2'], [0, 2, 7, 10]],
  [['aug7', '+7', '7#5', '7+5'], [0, 4, 8, 10]],
  [['7b5'], [0, 4, 6, 10]],
  [['7'], [0, 4, 7, 10]],
  [['madd9', 'm(add9)', 'minadd9', '-add9'], [0, 3, 7, 14]],
  [['add9', '(add9)', 'add2'], [0, 4, 7, 14]],
  [['add11', '(add11)', 'add4'], [0, 4, 7, 17]],
  [['m6', 'min6', '-6'], [0, 3, 7, 9]],
  [['6'], [0, 4, 7, 9]],
  [['sus2'], [0, 2, 7]],
  [['sus4', 'sus'], [0, 5, 7]],
  [['dim', '°', 'o', 'mb5'], [0, 3, 6]],
  [['aug', '+', '#5'], [0, 4, 8]],
  [['5', 'power'], [0, 7]],
  [['m', 'min', '-', 'mi', 'minor'], [0, 3, 7]],
  [['maj', 'M', 'major', ''], [0, 4, 7]],
];
const QUALITY_LOOKUP: [string, number[]][] = QUALITIES.flatMap(([names, iv]) => names.map((n) => [n, iv] as [string, number[]]));
QUALITY_LOOKUP.sort((a, b) => b[0].length - a[0].length);

/** Alterations appended after the base quality, e.g. "7b9", "m7(#11)", "maj7#11". */
function applyAlterations(base: number[], rest: string, symbol: string): number[] {
  const iv = new Set(base);
  let s = rest.replace(/[()\s,]/g, '');
  while (s.length) {
    const m = /^(add|no|omit)?([#b+-]?)(\d+)/.exec(s);
    if (!m) throw new Error(`Unknown chord "${symbol}": can't read "${s}" (supported: maj, m, 7, maj7, m7, dim, dim7, aug, sus2, sus4, add9, 6, m6, 9, m9, maj9, 11, 13, m7b5, 7b9, 7#9, 7#11, slash bass like C/E)`);
    const [all, mode, acc, degStr] = m;
    const deg = parseInt(degStr, 10);
    const natural: Record<number, number> = { 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 10, 9: 14, 11: 17, 13: 21 };
    if (!(deg in natural)) throw new Error(`Unknown chord "${symbol}": degree ${deg} is not a chord tone`);
    let semis = natural[deg];
    if (acc === '#' || acc === '+') semis += 1;
    if (acc === 'b' || acc === '-') semis -= 1;
    if (mode === 'no' || mode === 'omit') {
      for (const x of [...iv]) if (x % 12 === natural[deg] % 12) iv.delete(x);
    } else {
      // An altered 5th replaces the natural 5th; altered 9/11/13 replace their natural versions.
      if (deg === 5) iv.delete(7);
      if (deg === 9) iv.delete(14);
      if (deg === 11) iv.delete(17);
      if (deg === 13) iv.delete(21);
      iv.add(semis);
    }
    s = s.slice(all.length);
  }
  return [...iv].sort((a, b) => a - b);
}

/** Parse a chord symbol: "Dm7", "Bbmaj7", "F#m7b5", "C/E", "G7b9", "Asus4", "Ebadd9". Throws with a clear message on invalid input. */
export function parseChord(symbol: string): Chord {
  const raw = symbol.trim();
  const m = /^([A-Ga-g])([#b♯♭]?)(.*)$/.exec(raw);
  if (!m) throw new Error(`Invalid chord "${symbol}": must start with a root note A-G (e.g. "Dm7", "Bbmaj7", "C/E")`);
  const root = parsePitchClass(m[1].toUpperCase() + m[2])!;
  let rest = m[3];
  let bass: number | undefined;
  const slash = rest.lastIndexOf('/');
  if (slash >= 0) {
    const bassName = rest.slice(slash + 1);
    const pc = parsePitchClass(bassName);
    // "6/9" is a quality, not a slash chord.
    if (pc !== undefined) {
      bass = pc;
      rest = rest.slice(0, slash);
    } else if (!/^\d+$/.test(bassName)) {
      throw new Error(`Invalid chord "${symbol}": slash bass "${bassName}" is not a note name`);
    }
  }
  let base: number[] | undefined;
  let qual = '';
  for (const [name, iv] of QUALITY_LOOKUP) {
    if (rest.startsWith(name)) {
      base = iv;
      qual = name;
      break;
    }
  }
  if (!base) base = [0, 4, 7];
  const intervals = applyAlterations(base, rest.slice(qual.length), symbol);
  return { symbol: raw, root, intervals, bass, quality: rest };
}

/** Chord tones as absolute pitch classes (root first, in interval order). */
export function chordPitchClasses(c: Chord): number[] {
  const out: number[] = [];
  for (const iv of c.intervals) {
    const pc = (c.root + iv) % 12;
    if (!out.includes(pc)) out.push(pc);
  }
  return out;
}

// ───────────────────────── scales & keys ─────────────────────────

export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'melodic minor': [0, 2, 3, 5, 7, 9, 11],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
  pentatonic: [0, 2, 4, 7, 9],
  blues: [0, 3, 5, 6, 7, 10],
  'major blues': [0, 2, 3, 4, 7, 9],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const MODE_ALIASES: Record<string, string> = {
  maj: 'major',
  m: 'minor',
  min: 'minor',
  'natural minor': 'minor',
  harmonic: 'harmonic minor',
  'harmonic-minor': 'harmonic minor',
  melodic: 'melodic minor',
  'melodic-minor': 'melodic minor',
  'minor-pentatonic': 'minor pentatonic',
  'major-pentatonic': 'major pentatonic',
  'pentatonic minor': 'minor pentatonic',
  'pentatonic major': 'major pentatonic',
};

export interface Key {
  tonic: number;
  mode: string;
  /** Scale intervals above the tonic. */
  scale: number[];
}

/** Parse "D minor", "F# dorian", "Am", "C", "Bb major", "E harmonic minor", "A minor pentatonic". */
export function parseKey(s: string): Key | undefined {
  const m = /^\s*([A-Ga-g][#b♯♭]?)\s*(.*?)\s*$/.exec(s);
  if (!m) return undefined;
  const tonic = parsePitchClass(m[1].charAt(0).toUpperCase() + m[1].slice(1));
  if (tonic === undefined) return undefined;
  let mode = m[2].toLowerCase().replace(/\s+/g, ' ');
  if (mode === '') mode = /^[a-g]/.test(m[1]) ? 'minor' : 'major';
  if (m[2] === 'm' || m[2] === 'M') mode = m[2] === 'm' ? 'minor' : 'major';
  mode = MODE_ALIASES[mode] ?? mode;
  const scale = SCALES[mode];
  if (!scale) return undefined;
  return { tonic, mode, scale };
}

/** Scale pitch classes of a key. */
export function keyPitchClasses(k: Key): number[] {
  return k.scale.map((iv) => (k.tonic + iv) % 12);
}

export function inKey(midi: number, k: Key): boolean {
  return keyPitchClasses(k).includes(((Math.round(midi) % 12) + 12) % 12);
}

/** Nearest in-key pitch (ties resolve downwards). */
export function snapToKey(midi: number, k: Key): number {
  for (let d = 0; d < 12; d++) {
    if (inKey(midi - d, k)) return midi - d;
    if (inKey(midi + d, k)) return midi + d;
  }
  return midi;
}

// ───────────────────────── voicings ─────────────────────────

export type VoicingStyle = 'close' | 'open' | 'drop2' | 'spread';

export interface VoicingOptions {
  /** Octave of the voicing centre (4 → centred around E4). */
  octave: number;
  voicing?: VoicingStyle;
  /** Previous voicing for voice leading. */
  prev?: number[];
  /** Include the slash bass below the voicing. Default true. */
  includeBass?: boolean;
}

export function voicingCentre(octave: number): number {
  return 12 * (octave + 1) + 4;
}

/** Thin out large chords so voicings stay playable: drop the perfect 5th when there are 5+ tones, then the 11th over a major 3rd. */
function voicingTones(c: Chord): number[] {
  let iv = [...c.intervals];
  if (iv.length >= 5 && iv.includes(7)) iv = iv.filter((x) => x !== 7);
  if (iv.length >= 6 && iv.includes(17) && iv.includes(4)) iv = iv.filter((x) => x !== 17);
  const pcs: number[] = [];
  for (const x of iv) {
    const pc = (c.root + x) % 12;
    if (!pcs.includes(pc)) pcs.push(pc);
  }
  return pcs;
}

/** All close-position stacks (each inversion) of the pitch classes, starting near `low`. */
function closeStacks(pcs: number[], low: number): number[][] {
  const sorted = [...pcs].sort((a, b) => a - b);
  const out: number[][] = [];
  for (let inv = 0; inv < sorted.length; inv++) {
    const order = [...sorted.slice(inv), ...sorted.slice(0, inv)];
    let p = low + ((((order[0] - low) % 12) + 12) % 12);
    const stack = [p];
    for (let i = 1; i < order.length; i++) {
      let q = p + ((((order[i] - p) % 12) + 12) % 12);
      if (q === p) q += 12;
      stack.push(q);
      p = q;
    }
    out.push(stack);
  }
  return out;
}

function shiftToward(v: number[], centre: number, range: number): number[][] {
  const out: number[][] = [];
  for (let o = -3; o <= 3; o++) {
    const s = v.map((x) => x + 12 * o);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    if (Math.abs(mean - centre) <= range) out.push(s);
  }
  return out;
}

function drop(v: number[], idxFromTop: number[]): number[] {
  const s = [...v];
  for (const k of idxFromTop) {
    const i = s.length - 1 - k;
    if (i > 0) s[i] -= 12;
  }
  return s.sort((a, b) => a - b);
}

/** Movement cost between two voicings (sum of semitone motion with optimal-ish pairing). */
export function voiceMovement(a: number[], b: number[]): number {
  if (!a.length || !b.length) return 0;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  if (x.length === y.length) {
    let s = 0;
    for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
    return s;
  }
  let s = 0;
  for (const p of y) s += Math.min(...x.map((q) => Math.abs(p - q)));
  for (const p of x) s += 0.5 * Math.min(...y.map((q) => Math.abs(p - q)));
  return s;
}

/** Penalise muddy close intervals in the low register (below ~E3). */
function mudPenalty(v: number[]): number {
  let p = 0;
  for (let i = 1; i < v.length; i++) {
    const lowest = v[i - 1];
    const gap = v[i] - lowest;
    if (lowest < 52 && gap < 5) p += (52 - lowest) * 0.3 * (5 - gap);
  }
  return p;
}

function candidates(c: Chord, style: VoicingStyle, centre: number): number[][] {
  const pcs = voicingTones(c);
  const stacks = closeStacks(pcs, centre - 12);
  const out: number[][] = [];
  for (const st of stacks) {
    let v: number[];
    switch (style) {
      case 'close':
        v = st;
        break;
      case 'drop2':
        v = st.length >= 3 ? drop(st, [1]) : st;
        break;
      case 'open':
        v = st.length >= 4 ? drop(st, [1, 3]) : st.length === 3 ? drop(st, [1]) : st;
        break;
      case 'spread': {
        // Root low, the rest as an upper structure an octave+ above.
        const upper = st.filter((p) => p % 12 !== c.root);
        const rootLow = centre - 12 - 4 + ((((c.root - (centre - 16)) % 12) + 12) % 12);
        v = [rootLow, ...upper.map((p) => (p < rootLow + 7 ? p + 12 : p))].sort((a, b) => a - b);
        break;
      }
    }
    out.push(...shiftToward(v, centre, 7));
  }
  return out;
}

/**
 * Voice a chord near `octave`, choosing the inversion/placement that moves least from
 * `prev` (smooth voice leading) while staying near the centre register.
 */
export function voiceChord(c: Chord, opts: VoicingOptions): number[] {
  const style = opts.voicing ?? 'close';
  const centre = voicingCentre(opts.octave);
  const cands = candidates(c, style, centre);
  let best: number[] = cands[0] ?? [centre];
  let bestCost = Infinity;
  for (const v of cands) {
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const reg = Math.max(0, Math.abs(mean - centre) - 3) * (opts.prev ? 0.6 : 2) + Math.abs(mean - centre) * 0.05;
    const move = opts.prev && opts.prev.length ? voiceMovement(opts.prev, v) : 0;
    // Slight preference for root position on the first chord.
    const rootPos = !opts.prev && v[0] % 12 !== c.root ? 0.5 : 0;
    const cost = move + reg + mudPenalty(v) + rootPos;
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = v;
    }
  }
  if (c.bass !== undefined && opts.includeBass !== false && best.length) {
    const low = best[0];
    let b = low - 12 + ((((c.bass - (low - 12)) % 12) + 12) % 12);
    if (b >= low) b -= 12;
    if (best.some((p) => p % 12 === c.bass && p === low)) return best;
    return [b, ...best];
  }
  return best;
}

/** Voice a whole progression with voice leading. */
export function voiceProgression(chords: Chord[], opts: Omit<VoicingOptions, 'prev'>): number[][] {
  const out: number[][] = [];
  let prev: number[] | undefined;
  for (const c of chords) {
    const v = voiceChord(c, { ...opts, prev });
    // Lead from the upper structure only so the slash bass doesn't drag the voicing down.
    prev = c.bass !== undefined && v.length > 1 ? v.slice(1) : v;
    out.push(v);
  }
  return out;
}

/** Bass pitch for a chord (slash bass or root) placed in a window around octave (3 → G2..F#3), nearest to `prev`. */
export function bassNote(c: Chord, octave: number, prev?: number): number {
  const pc = c.bass ?? c.root;
  const centre = 12 * (octave + 1);
  const lo = centre - 5;
  let p = lo + ((((pc - lo) % 12) + 12) % 12); // lo .. lo+11
  if (prev !== undefined) {
    // Allow one octave either side of the window if it leads much more smoothly.
    const alts = [p - 12, p, p + 12].filter((q) => q >= lo - 5 && q <= lo + 16);
    p = alts.reduce((a, b) => (Math.abs(b - prev) < Math.abs(a - prev) - 2 ? b : a), p);
  }
  return p;
}
