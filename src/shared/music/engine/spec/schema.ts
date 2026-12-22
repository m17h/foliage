// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * The Sound Spec: a declarative JSON document describing a sound effect, a piece of
 * music or an ambience. This file is THE contract between models, the UI and the
 * renderer. Descriptions here are exported as JSON Schema and shown to models, so
 * keep them short, concrete and unit-explicit.
 *
 * Units everywhere: time = seconds (music note positions = beats), frequency = Hz,
 * gain = dB, pan = -1 (left) .. 1 (right), mix/amounts = 0..1 unless stated.
 */
import { z } from 'zod';
import { recordingNames } from '../../recorded';
import { AMP_MODELS, CABINETS } from '../dsp/amp';

// ───────────────────────── primitives ─────────────────────────

export const Rand = z
  .object({ rand: z.tuple([z.number(), z.number()]) })
  .describe('Random value drawn uniformly from [min, max]; re-drawn for every variation/seed. Use it to make game variations.');
export const Num = z.union([z.number(), Rand]);

export const Curve = z
  .enum(['linear', 'exp', 'log', 'smooth', 'step'])
  .describe('Interpolation shape. exp = fast start/slow end (natural for pitch & decays), log = slow start, smooth = S-curve.');

export const Ramp = z
  .object({
    from: Num,
    to: Num,
    time: Num.describe('Seconds to go from `from` to `to`.'),
    delay: Num.optional().describe('Seconds to hold `from` before ramping. Default 0.'),
    curve: Curve.optional().describe('Default exp for frequencies, linear otherwise.'),
  })
  .describe('A single sweep. Times are relative to the layer/note start.');

export const Points = z
  .object({
    points: z.array(z.tuple([Num, Num])).min(1).describe('[[timeSeconds, value], ...] breakpoints, ascending time.'),
    curve: Curve.optional(),
  })
  .describe('Breakpoint automation; holds the last value afterwards.');

/** Tempo-synced time such as "1/8", "1/8d" (dotted), "1/4t" (triplet), "2" (bars as string). */
export const SyncTime = z.string().regex(/^(\d+\/\d+[dt]?|\d+(\.\d+)?b)$/).describe('Tempo-synced length: "1/4", "1/8d", "1/16t", or beats like "1.5b".');
export const TimeVal = z.union([Num, SyncTime]);

export const LfoShape = z.enum(['sine', 'triangle', 'square', 'saw', 'ramp', 'random', 'smooth-random']);
export const Lfo = z.object({
  rate: TimeVal.describe('Hz, or a tempo-synced period like "1/8".'),
  depth: Num.describe('Peak deviation in the parameter\'s own unit (Hz, dB, semitones, ...).'),
  shape: LfoShape.optional().describe('Default sine.'),
  phase: Num.optional().describe('0..1 start phase. Default 0.'),
  delay: Num.optional().describe('Seconds before the LFO starts. Default 0.'),
  fadeIn: Num.optional().describe('Seconds for the LFO depth to fade in after delay. Default 0.'),
});
export const Modulated = z
  .object({ base: z.union([Num, Ramp, Points]), lfo: Lfo })
  .describe('Base value (static or automated) plus an LFO (vibrato, tremolo, wobble).');

export const Param = z
  .union([Num, Ramp, Points, Modulated])
  .describe('A number, {rand:[a,b]}, a {from,to,time} ramp, {points:[[t,v],...]}, or {base, lfo}.');

/** Pitch: a Param in Hz, or a note name like "A4", "C#3", "Eb5". */
export const Pitch = z.union([Param, z.string().describe('Note name, e.g. "A4" = 440 Hz, "C#3", "Eb5".')]);

// ───────────────────────── envelopes ─────────────────────────

export const Adsr = z
  .object({
    attack: Num.optional().describe('Seconds. Default 0.002. Never 0: use ≥0.001 to avoid clicks.'),
    hold: Num.optional().describe('Seconds at peak before decay. Default 0.'),
    decay: Num.optional().describe('Seconds from peak to sustain. Default 0.1.'),
    sustain: Num.optional().describe('Level 0..1 held while the gate is open. Default 1. Use 0 for one-shots that decay naturally.'),
    release: Num.optional().describe('Seconds to fade after the gate closes. Default 0.05.'),
    curve: z.enum(['linear', 'exp']).optional().describe('Default exp (natural). linear sounds mechanical.'),
  })
  .describe('Amplitude envelope. Gate length = layer `length` (SFX) or note duration (music).');
// Points must come first: every Adsr field is optional, so Adsr would match any object and strip `points`.
export const AmpEnv = z.union([Points.describe('Gain breakpoints 0..1 over time (seconds).'), Adsr]);

// ───────────────────────── sources ─────────────────────────

const pitchFields = {
  freq: Pitch.optional().describe('Base frequency (Hz or note name). In music instruments, omit to follow the played note.'),
  pitch: Param.optional().describe('Pitch offset in semitones (e.g. a {from:12,to:0,time:0.05} drop gives a punchy attack). Default 0.'),
  fine: Num.optional().describe('Fine tune in cents. Default 0.'),
};

export const OscSource = z
  .object({
    type: z.literal('osc'),
    wave: z.enum(['sine', 'triangle', 'saw', 'square', 'pulse', 'supersaw']).describe('Band-limited (anti-aliased) waveforms.'),
    ...pitchFields,
    pulseWidth: Param.optional().describe('Pulse wave duty 0.05..0.95. Default 0.5. Modulate it for movement.'),
    unison: z
      .object({
        voices: z.number().int().min(1).max(16).describe('Stacked detuned copies.'),
        detune: Num.optional().describe('Total spread in cents. Default 15.'),
        spread: Num.optional().describe('Stereo spread 0..1. Default 0.8.'),
      })
      .optional(),
    phase: z.union([z.number(), z.literal('random')]).optional().describe('Start phase 0..1 or "random". Default random (more natural).'),
    drift: Num.optional().describe('Analog pitch drift amount in cents. Default 0. 2-6 adds warmth.'),
  })
  .describe('Classic oscillator.');

export const FmOperator = z.object({
  ratio: Num.optional().describe('Frequency ratio to the carrier. Integer ratios = harmonic, non-integer = bell/metallic. Default 1.'),
  fixed: Num.optional().describe('Fixed frequency in Hz instead of ratio.'),
  index: Param.describe('Classic FM modulation index in radians (peak phase deviation, brightness). 0 = none, 1-3 = warm, 5+ = harsh/metallic. Automate it for evolving timbre.'),
  feedback: Num.optional().describe('Self-feedback 0..1 (adds noise-like harmonics). Default 0.'),
  wave: z.enum(['sine', 'triangle', 'saw', 'square']).optional(),
});
export const FmSource = z
  .object({
    type: z.literal('fm'),
    ...pitchFields,
    operators: z.array(FmOperator).min(1).max(6),
    algorithm: z.enum(['stack', 'parallel']).optional().describe('stack: op[n] -> ... -> op[0] -> carrier. parallel: each op modulates the carrier. Default stack.'),
    wave: z.enum(['sine', 'triangle', 'saw', 'square']).optional().describe('Carrier wave. Default sine.'),
  })
  .describe('FM synthesis: bells, electric pianos, metallic hits, growls, sci-fi tones.');

export const NoiseSource = z
  .object({
    type: z.literal('noise'),
    color: z.enum(['white', 'pink', 'brown', 'blue', 'violet', 'velvet', 'crackle']).describe('pink/brown = natural (wind, rumble, whoosh), white = hiss/air, velvet/crackle = sparse clicks (fire, static, rain).'),
    density: Num.optional().describe('For velvet/crackle: impulses per second. Default 2000 / 40.'),
    stereo: z.boolean().optional().describe('Independent L/R noise (wide). Default true.'),
  })
  .describe('Noise. Almost always shape it with filters and envelopes.');

export const PluckSource = z
  .object({
    type: z.literal('pluck'),
    ...pitchFields,
    decay: Num.optional().describe('Seconds to decay ~60 dB. Default 1.5.'),
    brightness: Num.optional().describe('0..1 pluck brightness. Default 0.6.'),
    pick: Num.optional().describe('Pick position 0..1 (0.1 = near bridge, twangy). Default 0.25.'),
    body: z.enum(['none', 'guitar', 'harp', 'koto']).optional().describe('Body resonance. Default none.'),
  })
  .describe('Physically modelled plucked string (Karplus-Strong).');

export const ModalSource = z
  .object({
    type: z.literal('modal'),
    material: z.enum(['metal', 'wood', 'glass', 'plastic', 'stone', 'ceramic', 'membrane', 'bell', 'bar']).optional().describe('Preset mode set and damping. Default wood.'),
    freq: Pitch.optional().describe('Fundamental mode frequency. Default 400 Hz. Bigger/heavier objects = lower.'),
    pitch: Param.optional().describe('Pitch offset in semitones; a short downward ramp adds impact weight. Default 0.'),
    fine: Num.optional().describe('Fine tune in cents. Default 0.'),
    modes: z
      .array(z.object({ ratio: Num, gain: Num.optional(), decay: Num.optional().describe('Seconds.') }))
      .optional()
      .describe('Custom modes; overrides the material table.'),
    decay: Num.optional().describe('Decay time scale in seconds for the fundamental. Default per material.'),
    brightness: Num.optional().describe('0..1 how strongly high modes ring. Default 0.5.'),
    exciter: z.enum(['impulse', 'mallet', 'noise', 'scrape']).optional().describe('How the object is struck. Default mallet.'),
    hardness: Num.optional().describe('0..1 striker hardness: soft felt (0) to steel (1). Default 0.5.'),
    inharmonicity: Num.optional().describe('Random detuning of modes 0..1 for realism. Default 0.1.'),
  })
  .describe('Modal (resonant body) synthesis: impacts, clinks, knocks, bells, UI clicks with real physicality.');

export const Source = z.discriminatedUnion('type', [
  OscSource,
  FmSource,
  NoiseSource,
  PluckSource,
  ModalSource,
]);

// ───────────────────────── effects ─────────────────────────

const fxCommon = {
  mix: Num.optional().describe('Dry/wet 0..1. Default 1 (reverb/delay default lower).'),
  bypass: z.boolean().optional(),
};

export const FilterFx = z.object({
  type: z.literal('filter'),
  mode: z.enum(['lowpass', 'highpass', 'bandpass', 'notch', 'peak', 'lowshelf', 'highshelf', 'allpass']),
  freq: Pitch.describe('Cutoff/centre Hz (automate for sweeps). Note names allowed.'),
  q: Param.optional().describe('Resonance/Q. 0.707 = flat, 2-8 = resonant, >10 = whistling. Default 0.707.'),
  gain: Param.optional().describe('dB, for peak/shelf modes.'),
  slope: z.union([z.literal(12), z.literal(24), z.literal(48)]).optional().describe('dB/octave for low/high/bandpass. Default 12.'),
  keytrack: Num.optional().describe('Music only: 0..1 how much cutoff follows the note pitch. Default 0.'),
  envAmount: Num.optional().describe('Music only: semitones the cutoff opens at note start, decaying over envDecay. Default 0.'),
  envDecay: Num.optional().describe('Seconds. Default 0.3.'),
  ...fxCommon,
});

export const EqBand = z.object({
  type: z.enum(['peak', 'lowshelf', 'highshelf', 'lowpass', 'highpass', 'notch']),
  freq: Num,
  gain: Num.optional().describe('dB. Default 0.'),
  q: Num.optional().describe('Default 1.'),
});
export const EqFx = z.object({ type: z.literal('eq'), bands: z.array(EqBand).min(1), ...fxCommon });

export const DriveFx = z.object({
  type: z.literal('drive'),
  mode: z.enum(['tape', 'tube', 'soft', 'hard', 'fold', 'fuzz', 'bitcrush', 'downsample']).describe('tape/tube = warm glue, soft/hard = clip, fold = aggressive synthy, bitcrush/downsample = deliberate lo-fi only.'),
  amount: Param.describe('Drive in dB (0-30). 3-8 dB = subtle warmth.'),
  tone: Num.optional().describe('Post-drive lowpass Hz to tame fizz. Default 12000.'),
  bits: Num.optional().describe('bitcrush: bit depth. Default 8.'),
  rate: Num.optional().describe('downsample: target Hz. Default 8000.'),
  oversample: z.boolean().optional().describe('Default true (avoids aliasing).'),
  ...fxCommon,
});

export const CompressorFx = z.object({
  type: z.literal('compressor'),
  threshold: Num.optional().describe('dBFS. Default -18.'),
  ratio: Num.optional().describe('Default 3.'),
  attack: Num.optional().describe('Seconds. Default 0.01. Slower (0.02-0.04) lets transients punch through.'),
  release: Num.optional().describe('Seconds. Default 0.12.'),
  knee: Num.optional().describe('dB. Default 6.'),
  makeup: Num.optional().describe('dB, or omit for auto.'),
  ...fxCommon,
});

export const TransientFx = z.object({
  type: z.literal('transient'),
  attack: Num.describe('dB boost (+) or cut (-) of attacks.'),
  sustain: Num.optional().describe('dB boost/cut of the body/tail. Default 0.'),
  ...fxCommon,
});

export const DelayFx = z.object({
  type: z.literal('delay'),
  time: TimeVal.describe('Seconds or synced "1/8d".'),
  feedback: Num.optional().describe('0..0.95. Default 0.35.'),
  pingpong: z.boolean().optional(),
  lowCut: Num.optional().describe('Hz highpass in the feedback loop. Default 150.'),
  highCut: Num.optional().describe('Hz lowpass in the feedback loop (darker repeats). Default 6000.'),
  ...fxCommon,
});

export const ModFx = z.object({
  type: z.enum(['chorus', 'flanger', 'phaser']),
  rate: TimeVal.optional().describe('LFO Hz. Defaults: chorus 0.8, flanger 0.25, phaser 0.4.'),
  depth: Num.optional().describe('0..1. Default 0.5.'),
  feedback: Num.optional().describe('-0.95..0.95 (flanger/phaser).'),
  ...fxCommon,
});

export const ReverbFx = z.object({
  type: z.literal('reverb'),
  preset: z.enum(['small-room', 'room', 'studio', 'chamber', 'hall', 'cathedral', 'plate', 'spring', 'cave', 'forest', 'canyon', 'space']).optional(),
  decay: Num.optional().describe('RT60 seconds. Overrides the preset.'),
  size: Num.optional().describe('0..1 perceived room size / early reflection spacing.'),
  preDelay: Num.optional().describe('Seconds (0.01-0.04 keeps the dry sound clear).'),
  damping: Num.optional().describe('0..1 how fast highs die (higher = darker, more natural).'),
  lowCut: Num.optional().describe('Hz highpass on the wet signal. Default 200 (keeps the low end clean).'),
  highCut: Num.optional().describe('Hz lowpass on the wet signal. Default 9000.'),
  width: Num.optional().describe('0..1. Default 1.'),
  ...fxCommon,
});

export const WidenerFx = z.object({ type: z.literal('widener'), width: Num.describe('0 = mono, 1 = unchanged, 2 = extra wide.'), bassMono: Num.optional().describe('Hz below which the signal is kept mono. Default 150.'), ...fxCommon });
export const GainFx = z.object({ type: z.literal('gain'), gain: Param.describe('dB; use {base, lfo} for tremolo.'), ...fxCommon });
export const RingModFx = z.object({ type: z.literal('ringmod'), freq: Param.describe('Hz'), ...fxCommon });
export const LimiterFx = z.object({ type: z.literal('limiter'), ceiling: Num.optional().describe('dBFS. Default -1.'), release: Num.optional().describe('Seconds. Default 0.05.'), ...fxCommon });
export const DuckFx = z.object({
  type: z.literal('duck'),
  key: z.string().describe('Name of the track (music) or layer (sfx) whose signal triggers the ducking (e.g. the kick).'),
  amount: Num.optional().describe('Max gain reduction in dB. Default 6.'),
  attack: Num.optional().describe('Seconds. Default 0.005.'),
  release: Num.optional().describe('Seconds. Default 0.15.'),
  ...fxCommon,
}).describe('Sidechain ducking (pumping, making room for kicks or dialogue).');

const Knob = (what: string) => z.number().min(0).max(10).optional().describe(`${what} 0..10, default 5.`);
export const AmpFx = z.object({
  type: z.literal('amp'),
  model: z.enum(AMP_MODELS).describe('clean = American, sparkling, breaks up when hit hard; crunch = British rock; high-gain = modern, tight, saturated.'),
  drive: Knob('How far the preamp is pushed.'),
  tone: Knob('Dark to bright (where the microphone stands in front of the speaker).'),
  bass: Knob('Tone control.'),
  mid: Knob('Tone control. Under 3 is scooped; leads want 6 to 8.'),
  treble: Knob('Tone control.'),
  presence: Knob('Bite of the power amp.'),
  cabinet: z.enum(CABINETS).optional().describe('closed (4x12, the default for crunch and high-gain), open (2x12, default for clean) or none.'),
  level: Num.optional().describe('dB. The loudness stays about the same at every drive. Default 0.'),
  ...fxCommon,
}).describe('A guitar amplifier with its cabinet. It wants a dry sound in (a direct guitar, a bass, a synth): everything that comes in distorts together, so chords and tracks that share it (a bus with an amp) growl as one. Left and right are two amps.');

export const Effect = z.discriminatedUnion('type', [
  FilterFx,
  EqFx,
  DriveFx,
  AmpFx,
  CompressorFx,
  TransientFx,
  DelayFx,
  ModFx,
  ReverbFx,
  WidenerFx,
  GainFx,
  RingModFx,
  LimiterFx,
  DuckFx,
]);

// ───────────────────────── layers & master ─────────────────────────

export const Layer = z
  .object({
    name: z.string().optional().describe('Role of the layer, e.g. "transient", "body", "tail", "sub".'),
    source: Source,
    start: Num.optional().describe('Seconds after the sound starts. Default 0. Small offsets (0.005-0.03) between layers add realism.'),
    length: Num.optional().describe('Gate length in seconds before the release phase. Default: sample length for sample/generated sources, else spec `length`; with an amp sustain of 0 the gate extends to attack+hold+decay so one-shots decay naturally.'),
    amp: AmpEnv.optional(),
    gain: Num.optional().describe('dB. Default 0.'),
    pan: Param.optional().describe('-1..1. Default 0.'),
    effects: z.array(Effect).optional().describe('Insert chain, applied in order.'),
    mute: z.boolean().optional(),
  })
  .describe('One component of a sound. Good sounds are 2-5 layers each with a job.');

export const Master = z
  .object({
    effects: z.array(Effect).optional().describe('Master chain, before normalization.'),
    tone: z.enum(['auto', 'as-is']).optional().describe('auto (default): a dull mix gets a little air, a thick one loses some 250 Hz.'),
    normalize: z.enum(['loudness', 'peak', 'none']).optional().describe('Default loudness.'),
    loudness: z.number().optional().describe('Target LUFS. Defaults: sfx -16 (short-term max), music -16 (integrated), ambience -24.'),
    peak: z.number().optional().describe('True-peak ceiling dBTP. Default -1.'),
    highpass: z.number().optional().describe('Hz rumble filter. Default 25 (sfx) / 20 (music). 0 disables.'),
    fadeIn: z.number().optional().describe('Seconds. Default 0.001.'),
    fadeOut: z.number().optional().describe('Seconds. Default 0.01 (sfx).'),
    trim: z.boolean().optional().describe('Trim leading/trailing silence (sfx). Default true.'),
    mono: z.boolean().optional().describe('Sum to mono (positional 3D game SFX are often mono). Default false.'),
  })
  .describe('Final processing: rumble filter, chain, limiter, loudness normalization, fades.');

const common = {
  name: z.string().optional(),
  description: z.string().optional().describe('What the sound is and how it should feel; kept with the asset.'),
  tags: z.array(z.string()).optional(),
  sampleRate: z.union([z.literal(44100), z.literal(48000), z.literal(96000)]).optional().describe('Default 48000.'),
  seed: z.number().int().optional().describe('Seed for all randomness. Same seed = identical output.'),
};

export const SfxSpec = z
  .object({
    type: z.literal('sfx'),
    ...common,
    length: Num.optional().describe('Default gate length for layers in seconds. Default 0.5.'),
    duration: Num.optional().describe('Hard maximum duration in seconds (otherwise auto: layers + release + effect tails, then silence-trimmed).'),
    tempo: z.number().optional().describe('BPM for synced delays/LFOs. Default 120.'),
    layers: z.array(Layer).min(1),
    master: Master.optional(),
  })
  .describe('A one-shot sound effect built from layers.');

// ───────────────────────── music ─────────────────────────

export const NoteName = z.union([z.number().describe('MIDI note number (60 = C4).'), z.string().describe('Note name, e.g. "C4", "F#2", "Bb3".')]);
/** How a note is played: a word the instrument's code understands. */
const How = z.string().regex(/^[A-Za-z][\w-]{0,30}$/).describe('How it is played ("mute", "slide", "accent"): a word the instrument written as code acts on; other instruments ignore it.');
export const NoteEvent = z.object({
  t: z.number().describe('Start in beats from the part start (quarter note = 1).'),
  n: NoteName,
  d: z.number().optional().describe('Duration in beats. Default 1.'),
  v: z.number().optional().describe('Velocity 0..1. Default 0.8. VARY IT: flat velocities sound robotic.'),
  how: How.optional(),
});

const partCommon = {
  bar: z.number().int().min(1).optional().describe('1-based bar where the part starts. Default 1.'),
  repeat: z.number().int().min(1).optional().describe('Play the part N times back to back. Default 1.'),
  bars: z.number().optional().describe('Length of one repetition in bars (default: inferred, rounded up to whole bars).'),
  until: z.number().optional().describe('Bar (1-based) the part stops before; set when a song file is compiled.'),
  transpose: z.number().optional().describe('Semitones.'),
  how: How.optional(),
  velocity: z.union([z.number(), z.tuple([z.number(), z.number()])]).optional().describe('Velocity multiplier 0..2 for dynamics across sections, or [from, to]: grows or fades over the part. Default 1.'),
};

export const NotesPart = z.object({ kind: z.literal('notes'), notes: z.array(NoteEvent), ...partCommon });
export const MelodyPart = z.object({
  kind: z.literal('melody'),
  notes: z.string().describe('Compact melody: space-separated "pitch:beats[:velocity[:how]]", "r:beats" is a rest, chords as "C4+E4+G4:2". On a kit instrument, pitch may be a piece name ("snare:0.5"). Example: "D5:1 F5:0.5 A5:0.5:0.9 r:1 C5:2".'),
  ...partCommon,
});
export const StepsPart = z.object({
  kind: z.literal('steps'),
  rows: z.record(z.string(), z.string()).describe('Row key = kit piece name or note name; value = step string, one char per step: x = hit, X = accent, O = medium accent, o = ghost, 1–9 = explicit velocity level (9 = loudest), _ or = ties the previous hit over this step (longer gate), . or - = rest, | ignored. Example kick "x...x...x...x...".'),
  stepsPerBeat: z.number().int().optional().describe('Default 4 (16th notes). 3 for triplet feels.'),
  ...partCommon,
});
export const ChordsPart = z.object({
  kind: z.literal('chords'),
  progression: z.string().describe('Chord symbols, one per bar, or "Sym:beats". Example: "Dm7 Bbmaj7 F C/E" or "Am:2 G:2 F:4". Supports maj, m, 7, maj7, m7, dim, aug, sus2, sus4, add9, 9, 11, 13, m7b5, slash bass. "%" repeats the previous chord; "r" or "N.C." is a rest (no chord).'),
  style: z.enum(['block', 'pad', 'stab', 'arp', 'strum', 'broken', 'bass', 'root']).optional().describe('Default block. bass/root = only roots (for bass tracks).'),
  octave: z.number().int().optional().describe('Octave of the voicing centre. Default 4 (3 for bass).'),
  voicing: z.enum(['close', 'open', 'drop2', 'spread']).optional().describe('Default close with smooth voice leading.'),
  rhythm: z.string().optional().describe('Step string per bar for stab/strum/bass styles, e.g. "x..x..x.x...x...".'),
  arp: z
    .object({ pattern: z.enum(['up', 'down', 'updown', 'random', 'converge', 'played']).optional(), rate: SyncTime.optional(), octaves: z.number().int().optional(), gate: z.number().optional() })
    .optional(),
  ...partCommon,
});
export const Part = z.discriminatedUnion('kind', [NotesPart, MelodyPart, StepsPart, ChordsPart]);

export const SynthInstrument = z
  .object({
    type: z.literal('synth'),
    layers: z.array(Layer).min(1).describe('Voice layers; sources without freq follow the note. Layer start/length are ignored (the note decides).'),
    polyphony: z.number().int().optional().describe('Max simultaneous notes. Default 16. 1 = mono.'),
    glide: z.number().optional().describe('Portamento seconds (mono). Default 0.'),
    velocity: z
      .object({ amp: z.number().optional().describe('0..1 velocity → loudness sensitivity. Default 0.7.'), brightness: z.number().optional().describe('0..1 velocity → filter/FM brightness. Default 0.3.') })
      .optional(),
    effects: z.array(Effect).optional().describe('Instrument-level insert chain.'),
    gain: Num.optional(),
  })
  .describe('Polyphonic synthesizer built from layers.');

const recordingName = z.string().refine((name) => recordingNames().includes(name), { error: (issue) => `there is no recording "${String(issue.input)}" (${recordingNames().join(', ')})` });
export const RecordedInstrument = z
  .object({
    type: z.literal('recorded'),
    recording: z.union([recordingName, z.array(z.object({ name: recordingName, from: z.number().optional(), to: z.number().optional() })).min(1)]).describe('A set of recorded notes, or several for different ranges (MIDI notes from/to).'),
    players: z.number().int().min(1).max(8).optional().describe('How many play each line: 1 is a soloist, 3-5 a section.'),
    width: z.number().min(0).max(1).optional().describe('How far apart several players sit. Default 0.5.'),
    legato: z.boolean().optional().describe('Notes of a line that touch are slurred.'),
    ring: z.boolean().optional().describe('Notes ring out instead of stopping with the note (harp, bells).'),
    release: z.number().min(0.01).max(6).optional().describe('Seconds a note takes to die when it ends.'),
    swell: z.number().min(0).max(1).optional().describe('How much long held notes grow and fade. Default 0.6.'),
    velocity: z.object({ amp: z.number().optional().describe('0..1 velocity → loudness. Default 0.75.'), brightness: z.number().optional().describe('0..1 how much darker soft notes are. Default 0.5.') }).optional(),
    fretted: z.boolean().optional().describe('Played like a guitar: chords are strummed, a string that is struck again stops ringing, and `how` is heard: mute, dead, slide, bend, hammer, pull, vibrato, up, down.'),
    doubled: z.boolean().optional().describe('With `fretted`: the part is played twice, with other takes, one left and one right.'),
    vibrato: z.number().min(0).max(1).optional().describe('With `fretted`: how much long single notes sing. Default 0.'),
    standIn: z.string().optional().describe('Built-in instrument that plays where the recordings are not available.'),
    effects: z.array(Effect).optional(),
    gain: Num.optional(),
  })
  .describe('Real recorded notes of an acoustic instrument.');

export const KitPiece = z.object({
  layers: z.array(Layer).min(1).describe('One-shot layers, like an sfx spec.'),
  length: Num.optional().describe('Gate in seconds for this piece. With sustain 0 envelopes it must cover attack+decay, or the hit is cut short. Default 0.5 s.'),
  gain: Num.optional().describe('dB.'),
  pan: Num.optional(),
  choke: z.string().optional().describe('Pieces sharing a choke group cut each other off (open/closed hi-hat).'),
  note: NoteName.optional().describe('Note number/name that triggers this piece from notes parts.'),
});
export const KitInstrument = z.object({
  type: z.literal('kit'),
  pieces: z.record(z.string(), z.union([KitPiece, z.object({ recorded: z.string().describe('A recorded drum, "drum-kit/snare".'), pitch: z.number().optional().describe('Semitones.'), standIn: z.string().optional(), gain: Num.optional(), pan: Num.optional(), choke: z.string().optional(), note: NoteName.optional() }), z.object({ preset: z.string().describe('Built-in sfx/drum preset name.'), gain: Num.optional(), pan: Num.optional(), choke: z.string().optional(), note: NoteName.optional() })])),
  effects: z.array(Effect).optional(),
  gain: Num.optional(),
}).describe('Drum/percussion kit: named one-shot pieces triggered by steps rows or notes.');

/** A named value of an instrument written as code: a number, or a number with its slider. */
export const CodeParam = z.union([
  z.number(),
  z.object({
    value: z.number(),
    min: z.number(),
    max: z.number(),
    step: z.number().positive().optional(),
    label: z.string().max(60).optional().describe('What it does, in plain words: "Drive".'),
    unit: z.string().max(12).optional(),
  }),
]);
export const CodeInstrument = z
  .object({
    type: z.literal('code'),
    file: z.string().regex(/^(?!.*\.\.)[^\\:*?"<>|]+\.js$/i, 'a .js file of the project, like "music/rig.js"').optional().describe('The project file its function is in: "music/rig.js".'),
    code: z.string().max(200_000).optional().describe('The code itself, for something short. With `file` it is filled in from the file.'),
    sounds: z.record(z.string(), z.string()).optional().describe('Filled in by Foliage: the project files its code plays with audio.sample, so the song is rendered again when one changes.'),
    play: z.string().regex(/^[A-Za-z_$][\w$]*$/, 'a function name').describe('The function that plays: export function <play>(audio, params) { ... return (note) => { ... } }.'),
    params: z.record(z.string().regex(/^[A-Za-z_$][\w$]*$/, 'a name like "drive"'), CodeParam).optional().describe('Named values the code reads and the person gets sliders for.'),
    pieces: z.array(z.string().min(1).max(40)).min(1).max(40).optional().describe('Makes it a kit: the names `steps` rows may use. A note then has `piece`.'),
    effects: z.array(Effect).optional(),
    gain: Num.optional(),
  })
  .refine((i) => i.file || i.code, { error: 'needs "file" (a .js file of the project) or "code"' })
  .describe('An instrument written as code: any graph of audio nodes, any DSP.');

export const PresetInstrument = z.object({
  type: z.literal('preset'),
  name: z.string().describe('Built-in instrument preset name (see list_presets).'),
  effects: z.array(Effect).optional().describe('Extra effects appended to the preset chain.'),
  gain: Num.optional(),
  transpose: z.number().optional(),
});

export const Instrument = z.discriminatedUnion('type', [SynthInstrument, RecordedInstrument, KitInstrument, CodeInstrument, PresetInstrument]);

export const Track = z.object({
  name: z.string(),
  instrument: z.string().describe('Key into `instruments`.'),
  parts: z.array(Part),
  gain: Num.optional().describe('dB. Default 0. Mix with gain, not by making everything loud.'),
  pan: Param.optional(),
  effects: z.array(Effect).optional(),
  sends: z.record(z.string(), z.number()).optional().describe('Bus name → send level in dB (e.g. {"verb": -12}).'),
  out: z.string().optional().describe('Bus the track plays through instead of going straight into the mix.'),
  steps: z.array(z.object({ time: z.number(), db: z.number() })).optional().describe('Level changes in time; set when a song file is compiled.'),
  humanize: z.object({ timing: z.number().optional().describe('ms of random timing offset. Default 0 (song default applies).'), velocity: z.number().optional().describe('0..1 random velocity variation.') }).optional(),
  mute: z.boolean().optional(),
  solo: z.boolean().optional(),
});

export const Bus = z.object({ effects: z.array(Effect), gain: Num.optional(), sends: z.record(z.string(), z.number()).optional() });

export const MusicSpec = z
  .object({
    type: z.literal('music'),
    ...common,
    tempo: z.number().describe('BPM.'),
    timeSignature: z.tuple([z.number().int(), z.number().int()]).optional().describe('Default [4,4].'),
    key: z.string().optional().describe('e.g. "D minor", "F# dorian". Informational; helps validation hints.'),
    swing: z.number().optional().describe('0..1 swing of off-beat 16ths (0.5-0.6 = groove). Default 0.'),
    bars: z.number().int().optional().describe('Total length in bars (default: end of the last part).'),
    loop: z.boolean().optional().describe('Render a seamless loop: tails past the end are wrapped to the start. Use for game music.'),
    intro: z.object({ bars: z.number(), again: z.number() }).optional().describe('A loop whose first bars play once; the rest is followed by its own first seconds (`again`). Set when a song file is compiled.'),
    humanize: z.object({ timing: z.number().optional(), velocity: z.number().optional() }).optional().describe('Default {timing: 6 ms, velocity: 0.08}.'),
    instruments: z.record(z.string(), Instrument),
    tracks: z.array(Track).min(1),
    buses: z.record(z.string(), Bus).optional().describe('Shared effect buses (reverb, delay) fed by track sends.'),
    master: Master.optional(),
  })
  .describe('A multitrack piece of music.');

// ───────────────────────── ambience ─────────────────────────

export const SoundSpec = z.discriminatedUnion('type', [SfxSpec, MusicSpec]);

// ───────────────────────── inferred types ─────────────────────────

export type Rand = z.infer<typeof Rand>;
export type Num = z.infer<typeof Num>;
export type Curve = z.infer<typeof Curve>;
export type Ramp = z.infer<typeof Ramp>;
export type Points = z.infer<typeof Points>;
export type Lfo = z.infer<typeof Lfo>;
export type Modulated = z.infer<typeof Modulated>;
export type Param = z.infer<typeof Param>;
export type Pitch = z.infer<typeof Pitch>;
export type TimeVal = z.infer<typeof TimeVal>;
export type Adsr = z.infer<typeof Adsr>;
export type AmpEnv = z.infer<typeof AmpEnv>;
export type OscSource = z.infer<typeof OscSource>;
export type FmSource = z.infer<typeof FmSource>;
export type NoiseSource = z.infer<typeof NoiseSource>;
export type PluckSource = z.infer<typeof PluckSource>;
export type ModalSource = z.infer<typeof ModalSource>;
export type Source = z.infer<typeof Source>;
export type FilterFx = z.infer<typeof FilterFx>;
export type EqFx = z.infer<typeof EqFx>;
export type DriveFx = z.infer<typeof DriveFx>;
export type AmpFx = z.infer<typeof AmpFx>;
export type CompressorFx = z.infer<typeof CompressorFx>;
export type TransientFx = z.infer<typeof TransientFx>;
export type DelayFx = z.infer<typeof DelayFx>;
export type ModFx = z.infer<typeof ModFx>;
export type ReverbFx = z.infer<typeof ReverbFx>;
export type WidenerFx = z.infer<typeof WidenerFx>;
export type GainFx = z.infer<typeof GainFx>;
export type RingModFx = z.infer<typeof RingModFx>;
export type LimiterFx = z.infer<typeof LimiterFx>;
export type DuckFx = z.infer<typeof DuckFx>;
export type Effect = z.infer<typeof Effect>;
export type Layer = z.infer<typeof Layer>;
export type Master = z.infer<typeof Master>;
export type SfxSpec = z.infer<typeof SfxSpec>;
export type NoteEvent = z.infer<typeof NoteEvent>;
export type Part = z.infer<typeof Part>;
export type SynthInstrument = z.infer<typeof SynthInstrument>;
export type RecordedInstrument = z.infer<typeof RecordedInstrument>;
export type KitPiece = z.infer<typeof KitPiece>;
export type KitInstrument = z.infer<typeof KitInstrument>;
export type CodeInstrument = z.infer<typeof CodeInstrument>;
export type PresetInstrument = z.infer<typeof PresetInstrument>;
export type Instrument = z.infer<typeof Instrument>;
export type Track = z.infer<typeof Track>;
export type Bus = z.infer<typeof Bus>;
export type MusicSpec = z.infer<typeof MusicSpec>;
export type SoundSpec = z.infer<typeof SoundSpec>;
