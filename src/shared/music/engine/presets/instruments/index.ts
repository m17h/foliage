// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Built-in instrument presets (kind "instrument") plus the drum pieces they use (kind
 * "sfx", category "drums"). Use them from a music spec as
 * `{"type": "preset", "name": "warm-analog-pad"}` and add `effects`/`gain`/`transpose`.
 */
import type { Instrument } from '../../spec/schema';
import type { Preset } from '../index';
import { drumPresets } from './drums';
import { expandedInstruments } from './expanded';
import { expandedKits } from './kits';
import { recordedInstruments, replaced } from './recorded';

const inst = (name: string, category: string, description: string, spec: Instrument, tags: string[] = []): Preset => ({ name, kind: 'instrument', category, description, tags, spec });

const melodic: Preset[] = [
  inst(
    'warm-analog-pad',
    'pad',
    'Warm polysynth pad: detuned saw stack + sub-octave triangle through a slowly drifting 24 dB lowpass, soft attack, long release, chorus. Great under chords (style "pad"). Lower the filter freq for darker, raise attack for swells.',
    {
      type: 'synth',
      polyphony: 10,
      velocity: { amp: 0.4, brightness: 0.35 },
      layers: [
        {
          name: 'saws',
          source: { type: 'osc', wave: 'saw', unison: { voices: 3, detune: 16, spread: 0.9 }, drift: 3 },
          amp: { attack: 0.55, decay: 1.2, sustain: 0.82, release: 1.6 },
          // Static per-voice tone (cheap); the slow drifting sweep lives on the instrument chain.
          effects: [{ type: 'filter', mode: 'lowpass', freq: 2600, q: 0.8, slope: 12, keytrack: 0.35 }],
        },
        {
          name: 'glow',
          source: { type: 'osc', wave: 'triangle', pitch: 12, drift: 2 },
          amp: { attack: 0.9, decay: 1, sustain: 0.9, release: 1.5 },
          gain: -17,
        },
      ],
      effects: [
        { type: 'filter', mode: 'lowpass', freq: { base: 2000, lfo: { rate: 0.09, depth: 650, shape: 'smooth-random' } }, q: 0.9, slope: 12 },
        { type: 'eq', bands: [{ type: 'highpass', freq: 150 }, { type: 'peak', freq: 380, gain: -2.5, q: 0.8 }] },
        { type: 'chorus', rate: 0.45, depth: 0.45, mix: 0.45 },
        { type: 'widener', width: 1.3, bassMono: 200 },
      ],
      gain: -12,
    },
    ['pad', 'analog', 'warm', 'synthwave', 'chords'],
  ),
  inst(
    'soft-pluck',
    'pluck',
    'Soft synth pluck: two slightly detuned saws with a snappy filter envelope (3 octaves) over a sine body. Ideal for arpeggios (style "arp") and with a dotted-8th delay send. Raise `envAmount` for more snap.',
    {
      type: 'synth',
      polyphony: 12,
      velocity: { amp: 0.65, brightness: 0.55 },
      layers: [
        {
          name: 'saw',
          source: { type: 'osc', wave: 'saw', unison: { voices: 2, detune: 9, spread: 0.6 } },
          amp: { attack: 0.002, decay: 0.55, sustain: 0, release: 0.25 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 520, q: 1.1, slope: 24, keytrack: 0.5, envAmount: 34, envDecay: 0.16 }],
        },
        {
          name: 'body',
          source: { type: 'osc', wave: 'sine' },
          amp: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.2 },
          gain: -9,
        },
      ],
      effects: [{ type: 'eq', bands: [{ type: 'highpass', freq: 160 }] }],
      gain: -7,
    },
    ['pluck', 'arp', 'synth'],
  ),
  inst(
    'deep-sub-bass',
    'bass',
    'Deep sub bass: mono sine with a touch of triangle and tape saturation so it still reads on small speakers; short glide on legato notes. Play it an octave low (octave 1-2).',
    {
      type: 'synth',
      polyphony: 1,
      glide: 0.04,
      velocity: { amp: 0.35, brightness: 0.2 },
      layers: [
        {
          name: 'sine',
          source: { type: 'osc', wave: 'sine', phase: 0 },
          amp: { attack: 0.006, decay: 0.3, sustain: 0.88, release: 0.12 },
        },
        {
          name: 'grit',
          source: { type: 'osc', wave: 'triangle', phase: 0 },
          amp: { attack: 0.006, decay: 0.2, sustain: 0.7, release: 0.1 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 700 }],
          gain: -14,
        },
      ],
      effects: [
        { type: 'drive', mode: 'tape', amount: 5, tone: 3000, oversample: false }, // input is band-limited: no aliasing risk, 4x cheaper
        { type: 'filter', mode: 'lowpass', freq: 1200, slope: 24 },
      ],
      gain: -8,
    },
    ['bass', 'sub', '808', 'mono'],
  ),
  inst(
    'round-synth-bass',
    'bass',
    'Round analog synth bass: saw + square body through a resonant 24 dB lowpass with a short filter envelope, gentle tube drive, mono with a quick glide. Velocity opens the filter — accent notes bark.',
    {
      type: 'synth',
      polyphony: 1,
      glide: 0.025,
      velocity: { amp: 0.55, brightness: 0.6 },
      layers: [
        {
          name: 'saw',
          source: { type: 'osc', wave: 'saw', drift: 2 },
          amp: { attack: 0.003, decay: 0.35, sustain: 0.65, release: 0.09 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 380, q: 1.6, slope: 24, keytrack: 0.4, envAmount: 26, envDecay: 0.22 }],
        },
        {
          // Fundamental reinforcement at the played pitch (play the bass at octave 2-3).
          name: 'body',
          source: { type: 'osc', wave: 'square' },
          amp: { attack: 0.003, decay: 0.3, sustain: 0.8, release: 0.08 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 260, slope: 24, keytrack: 0.5 }],
          gain: -9,
        },
      ],
      effects: [
        { type: 'drive', mode: 'tube', amount: 6, tone: 5000, oversample: false }, // pre-filtered saw: aliasing negligible, 4x cheaper
        { type: 'eq', bands: [{ type: 'highpass', freq: 32 }, { type: 'peak', freq: 220, gain: -1.5, q: 1 }] },
      ],
      gain: -7,
    },
    ['bass', 'analog', 'synthwave', 'mono'],
  ),
  inst(
    'fm-electric-piano',
    'keys',
    'Classic 2-operator FM "tine" electric piano: a 1:1 modulator whose index decays (the bark), a 14:1 high-ratio tine ping on the attack, long decaying body, gentle tremolo and chorus. Strong velocity → brightness: play dynamics!',
    {
      type: 'synth',
      polyphony: 16,
      velocity: { amp: 0.75, brightness: 0.85 },
      layers: [
        {
          name: 'tine',
          source: { type: 'fm', operators: [{ ratio: 1, index: { from: 2.6, to: 0.45, time: 1.4, curve: 'exp' } }] },
          amp: { attack: 0.0015, decay: 3.2, sustain: 0.12, release: 0.45 },
        },
        {
          name: 'ping',
          source: { type: 'fm', operators: [{ ratio: 14, index: { from: 1.2, to: 0, time: 0.09 } }] },
          amp: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.1 },
          gain: -15,
        },
        {
          name: 'body',
          source: { type: 'osc', wave: 'sine', pitch: -12 },
          amp: { attack: 0.002, decay: 1.6, sustain: 0.1, release: 0.4 },
          gain: -14,
        },
      ],
      effects: [
        { type: 'gain', gain: { base: 0, lfo: { rate: 4.2, depth: 1.2, shape: 'sine' } } },
        { type: 'chorus', rate: 0.6, depth: 0.3, mix: 0.3 },
        { type: 'eq', bands: [{ type: 'highpass', freq: 70 }, { type: 'highshelf', freq: 7000, gain: -2 }] },
      ],
      gain: -9,
    },
    ['keys', 'rhodes', 'ep', 'fm', 'lofi', 'jazz'],
  ),
  inst(
    'fm-bell',
    'keys',
    'Glassy FM bell: inharmonic 3.5:1 modulator with a slowly decaying index plus a softer 1.41:1 shimmer layer; long natural decay. Use sparingly for melodies and sparkle, with reverb.',
    {
      type: 'synth',
      polyphony: 12,
      velocity: { amp: 0.7, brightness: 0.6 },
      layers: [
        {
          name: 'strike',
          source: { type: 'fm', operators: [{ ratio: 3.5, index: { from: 3.6, to: 0.6, time: 2.2, curve: 'exp' } }] },
          amp: { attack: 0.001, decay: 3.8, sustain: 0, release: 1.2 },
        },
        {
          name: 'shimmer',
          source: { type: 'fm', operators: [{ ratio: 1.4142, index: { from: 1.4, to: 0.2, time: 3 } }], pitch: 12, fine: 4 },
          amp: { attack: 0.002, decay: 2.5, sustain: 0, release: 1 },
          gain: -12,
          pan: 0.2,
        },
      ],
      effects: [{ type: 'eq', bands: [{ type: 'highpass', freq: 200 }] }],
      gain: -19,
    },
    ['bell', 'fm', 'chime', 'magic'],
  ),
  inst(
    'glass-marimba',
    'mallet',
    'Glass marimba: modal bar struck with a mallet (velocity → hardness) plus a soft sine resonator tube. Bright, wooden-glassy and percussive — lovely for arps and puzzle-game melodies.',
    {
      type: 'synth',
      polyphony: 16,
      velocity: { amp: 0.7, brightness: 0.6 },
      layers: [
        {
          name: 'bar',
          source: { type: 'modal', material: 'bar', exciter: 'mallet', hardness: 0.55, brightness: 0.6, decay: 1.1, inharmonicity: 0.05 },
        },
        {
          name: 'tube',
          source: { type: 'osc', wave: 'sine' },
          amp: { attack: 0.003, decay: 0.55, sustain: 0, release: 0.2 },
          gain: -11,
        },
      ],
      effects: [{ type: 'eq', bands: [{ type: 'highpass', freq: 140 }, { type: 'peak', freq: 2500, gain: 1.5, q: 1 }] }],
      gain: -9,
    },
    ['marimba', 'mallet', 'modal', 'glass', 'puzzle'],
  ),
  inst(
    'nylon-pluck',
    'guitar',
    'Nylon-string pluck: Karplus-Strong string with a guitar body, plucked off-centre, plus a soft fingertip noise. Use chords style "strum" for strummed guitar or "broken" for fingerpicking.',
    {
      type: 'synth',
      polyphony: 12,
      velocity: { amp: 0.7, brightness: 0.5 },
      layers: [
        {
          name: 'string',
          source: { type: 'pluck', decay: 2.6, brightness: 0.45, pick: 0.18, body: 'guitar' },
        },
        {
          name: 'finger',
          source: { type: 'noise', color: 'pink', stereo: false },
          amp: { attack: 0.0005, decay: 0.012, sustain: 0, release: 0.008 },
          effects: [{ type: 'filter', mode: 'bandpass', freq: 2800, q: 1 }],
          gain: -24,
        },
      ],
      effects: [{ type: 'eq', bands: [{ type: 'highpass', freq: 80 }, { type: 'peak', freq: 250, gain: -2, q: 1 }, { type: 'highshelf', freq: 6000, gain: 1.5 }] }],
      gain: 1,
    },
    ['guitar', 'nylon', 'acoustic', 'pluck', 'physical'],
  ),
  inst(
    'supersaw-lead',
    'lead',
    'Big supersaw lead: 7-voice detuned stack, filter that opens with velocity, delayed vibrato, mono with a smooth glide. Send it to reverb + delay buses; pan centre.',
    {
      type: 'synth',
      polyphony: 1,
      glide: 0.05,
      velocity: { amp: 0.5, brightness: 0.45 },
      layers: [
        {
          name: 'stack',
          source: {
            type: 'osc',
            wave: 'supersaw',
            unison: { voices: 7, detune: 24, spread: 0.75 },
            pitch: { base: 0, lfo: { rate: 5.4, depth: 0.14, delay: 0.3, fadeIn: 0.4 } },
          },
          amp: { attack: 0.008, decay: 0.4, sustain: 0.85, release: 0.25 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 3800, q: 0.8, slope: 24, keytrack: 0.4, envAmount: 10, envDecay: 0.35 }],
        },
        {
          name: 'core',
          source: { type: 'osc', wave: 'square', pulseWidth: 0.42, pitch: { base: 0, lfo: { rate: 5.4, depth: 0.14, delay: 0.3, fadeIn: 0.4 } } },
          amp: { attack: 0.008, decay: 0.3, sustain: 0.8, release: 0.2 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 2500, slope: 12 }],
          gain: -10,
        },
      ],
      effects: [
        { type: 'eq', bands: [{ type: 'highpass', freq: 180 }, { type: 'peak', freq: 3000, gain: 1.5, q: 0.9 }] },
      ],
      gain: -12,
    },
    ['lead', 'supersaw', 'trance', 'synthwave', 'mono'],
  ),
  inst(
    'string-ensemble-pad',
    'pad',
    'String-ensemble pad: bowed-feel saw ensemble (6 voices, wide) with slow attack, gentle delayed vibrato, a pulse layer an octave up and ensemble chorus. Use for lush sustained chords and swells.',
    {
      type: 'synth',
      polyphony: 12,
      velocity: { amp: 0.5, brightness: 0.4 },
      layers: [
        {
          name: 'ensemble',
          source: {
            type: 'osc',
            wave: 'saw',
            unison: { voices: 6, detune: 22, spread: 1 },
            drift: 5,
            pitch: { base: 0, lfo: { rate: 5.2, depth: 0.08, delay: 0.5, fadeIn: 1 } },
          },
          amp: { attack: 0.42, decay: 0.6, sustain: 0.9, release: 1.1 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 3000, q: 0.6, slope: 24, keytrack: 0.6 }],
        },
        {
          name: 'octave',
          source: { type: 'osc', wave: 'pulse', pitch: 12, pulseWidth: { base: 0.35, lfo: { rate: 0.3, depth: 0.12 } } },
          amp: { attack: 0.6, decay: 0.6, sustain: 0.85, release: 1 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 4500, slope: 12 }],
          gain: -15,
        },
      ],
      effects: [
        { type: 'eq', bands: [{ type: 'highpass', freq: 170 }, { type: 'highshelf', freq: 8000, gain: -3 }] },
        { type: 'chorus', rate: 0.7, depth: 0.55, mix: 0.5 },
      ],
      gain: -13,
    },
    ['strings', 'pad', 'ensemble', 'orchestral', 'lush'],
  ),
];

const kits: Preset[] = [
  inst(
    'standard-kit',
    'drums',
    'Punchy electronic drum kit. Pieces: kick, snare, clap, closed-hat / open-hat (choke group "hat"), tom-low, tom-mid, tom-high, rim, shaker. Use steps rows keyed by piece name; GM note numbers also work in notes parts.',
    {
      type: 'kit',
      pieces: {
        kick: { preset: 'drum-kick', gain: -2.5, note: 36 },
        snare: { preset: 'drum-snare', gain: -2.5, note: 38 },
        clap: { preset: 'drum-clap', gain: -2, note: 39 },
        'closed-hat': { preset: 'drum-closed-hat', gain: -10, pan: 0.25, choke: 'hat', note: 42 },
        'open-hat': { preset: 'drum-open-hat', gain: -10, pan: 0.25, choke: 'hat', note: 46 },
        'tom-low': { preset: 'drum-tom-low', gain: -4, pan: -0.25, note: 45 },
        'tom-mid': { preset: 'drum-tom-mid', gain: -4, pan: 0, note: 47 },
        'tom-high': { preset: 'drum-tom-high', gain: -5, pan: 0.25, note: 50 },
        rim: { preset: 'drum-rim', gain: -8.5, pan: -0.1, note: 37 },
        shaker: { preset: 'drum-shaker', gain: -14, pan: -0.3, note: 70 },
      },
      effects: [{ type: 'compressor', threshold: -14, ratio: 2.5, attack: 0.02, release: 0.12, knee: 6, makeup: 0 }],
    },
    ['drums', 'kit', 'electronic', 'pop', 'synthwave'],
  ),
  inst(
    'lofi-kit',
    'drums',
    'Dusty lo-fi hip-hop kit: round kick, soft dark snare, dull hats (choke group "hat"), rim and shaker, glued with tape drive, a gentle lowpass and slow compression. Pair with swing 0.5-0.6.',
    {
      type: 'kit',
      pieces: {
        kick: { preset: 'lofi-kick', gain: 1.5, note: 36 },
        snare: { preset: 'lofi-snare', gain: 1, note: 38 },
        'closed-hat': { preset: 'lofi-hat', gain: -9, pan: 0.2, choke: 'hat', note: 42 },
        'open-hat': { preset: 'lofi-open-hat', gain: -9, pan: 0.2, choke: 'hat', note: 46 },
        rim: { preset: 'drum-rim', gain: -9, pan: -0.15, note: 37 },
        clap: { preset: 'drum-clap', gain: -2, note: 39 },
        shaker: { preset: 'drum-shaker', gain: -15, pan: -0.3, note: 70 },
      },
      effects: [
        { type: 'drive', mode: 'tape', amount: 6, tone: 7000 },
        { type: 'filter', mode: 'lowpass', freq: 8500, slope: 12 },
        { type: 'compressor', threshold: -16, ratio: 3, attack: 0.025, release: 0.15, makeup: 0 },
      ],
    },
    ['drums', 'kit', 'lofi', 'hiphop', 'chill'],
  ),
];

export const instrumentPresets: Preset[] = [...recordedInstruments, ...[...melodic, ...kits, ...drumPresets, ...expandedInstruments, ...expandedKits].map((p) => (replaced.has(p.name) ? { ...p, hidden: true } : p))];
