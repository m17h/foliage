// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Drum pieces as standalone sfx presets (category "drums"). Kits reference them by name
 * ({preset: "drum-kick"}), and ambience/sfx specs can use them too. Each piece carries
 * small {rand} ranges so every hit is re-drawn (round-robin realism).
 */
import type { SfxSpec } from '../../spec/schema';
import type { Preset } from '../index';

/** Standalone loudness targets for ticks that can't reach the -16 LUFS default at a -1 dBTP peak.
 * This only affects one-shot renders; inside a kit the track gain sets the level. */
const standaloneLoudness: Record<string, number> = { 'drum-closed-hat': -24, 'drum-rim': -25, 'lofi-hat': -25 };

const sfx = (name: string, description: string, spec: Omit<SfxSpec, 'type' | 'name'>, tags: string[] = []): Preset => ({
  name,
  kind: 'sfx',
  category: 'drums',
  description,
  tags: ['drum', ...tags],
  spec: { type: 'sfx', name, ...(standaloneLoudness[name] !== undefined && !spec.master ? { master: { loudness: standaloneLoudness[name] } } : {}), ...spec },
});

export const drumPresets: Preset[] = [
  sfx(
    'drum-kick',
    'Punchy electronic kick: sine body with a fast 2-octave pitch drop, a mid "knock" and a filtered noise click. Lower `body` freq or lengthen its decay for boom; raise the click gain for more attack.',
    {
      length: 0.6,
      layers: [
        {
          name: 'body',
          source: { type: 'osc', wave: 'sine', freq: 48, pitch: { from: 26, to: 0, time: { rand: [0.045, 0.06] }, curve: 'exp' }, phase: 0.25 },
          amp: { attack: 0.0008, decay: { rand: [0.38, 0.46] }, sustain: 0, release: 0.05 },
          effects: [{ type: 'drive', mode: 'soft', amount: 4, tone: 9000, oversample: false }],
        },
        {
          name: 'knock',
          source: { type: 'osc', wave: 'triangle', freq: 120, pitch: { from: 12, to: 0, time: 0.02 } },
          amp: { attack: 0.0005, decay: 0.045, sustain: 0, release: 0.02 },
          gain: -9,
        },
        {
          name: 'click',
          source: { type: 'noise', color: 'white', stereo: false },
          amp: { attack: 0.0003, decay: 0.006, sustain: 0, release: 0.005 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 2200 },
            { type: 'filter', mode: 'lowpass', freq: 9000 },
          ],
          gain: { rand: [-15, -12] },
        },
      ],
    },
    ['kick', 'punchy', 'electronic'],
  ),
  sfx(
    'drum-snare',
    'Tight snare: pitched shell tones (180/330 Hz) with a small pitch bend, bright filtered noise for the wires and a short low-mid body. Lengthen `wires` decay for a looser snare.',
    {
      length: 0.35,
      layers: [
        {
          name: 'shell',
          source: { type: 'osc', wave: 'triangle', freq: 182, pitch: { from: 4, to: 0, time: 0.03 } },
          amp: { attack: 0.0006, decay: { rand: [0.09, 0.12] }, sustain: 0, release: 0.03 },
          gain: -5,
        },
        {
          name: 'overtone',
          source: { type: 'osc', wave: 'sine', freq: 330, pitch: { from: 3, to: 0, time: 0.02 } },
          amp: { attack: 0.0006, decay: 0.06, sustain: 0, release: 0.02 },
          gain: -11,
        },
        {
          name: 'wires',
          source: { type: 'noise', color: 'white' },
          amp: { attack: 0.0008, decay: { rand: [0.16, 0.21] }, sustain: 0, release: 0.04 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 1500, slope: 24 },
            { type: 'filter', mode: 'peak', freq: 5200, q: 1.2, gain: 4 },
            { type: 'filter', mode: 'lowpass', freq: 12000 },
          ],
          gain: -4,
        },
        {
          name: 'body',
          source: { type: 'noise', color: 'pink', stereo: false },
          amp: { attack: 0.0005, decay: 0.05, sustain: 0, release: 0.02 },
          effects: [{ type: 'filter', mode: 'bandpass', freq: 900, q: 0.9 }],
          gain: -8,
        },
      ],
    },
    ['snare'],
  ),
  sfx(
    'drum-clap',
    'Hand clap: four quick band-passed noise bursts (the "flam" of several hands) followed by a short diffuse tail.',
    {
      length: 0.3,
      layers: [
        ...[0, 0.011, 0.021, 0.032].map((start, i) => ({
          name: `burst${i + 1}`,
          source: { type: 'noise' as const, color: 'white' as const },
          start: i === 0 ? 0 : { rand: [start - 0.002, start + 0.002] as [number, number] },
          amp: { attack: 0.0005, decay: 0.009, sustain: 0, release: 0.004 },
          effects: [
            { type: 'filter' as const, mode: 'bandpass' as const, freq: { rand: [1050, 1350] as [number, number] }, q: 1.4 },
            { type: 'filter' as const, mode: 'highpass' as const, freq: 600 },
          ],
          gain: 11 - i * 0.5,
        })),
        {
          name: 'tail',
          source: { type: 'noise', color: 'white' },
          start: 0.032,
          amp: { attack: 0.001, decay: { rand: [0.14, 0.2] }, sustain: 0, release: 0.05 },
          effects: [
            { type: 'filter', mode: 'bandpass', freq: 1300, q: 0.9 },
            { type: 'filter', mode: 'highpass', freq: 700 },
          ],
          gain: 7,
        },
      ],
    },
    ['clap'],
  ),
  sfx(
    'drum-closed-hat',
    'Closed hi-hat: metallic FM cluster plus high-passed noise, very short. Choke it with the open hat.',
    {
      length: 0.08,
      layers: [
        {
          name: 'metal',
          source: { type: 'fm', freq: 410, operators: [{ ratio: 1.483, index: 4 }, { ratio: 2.31, index: 2.5 }], algorithm: 'parallel', wave: 'square' },
          amp: { attack: 0.0004, decay: { rand: [0.03, 0.045] }, sustain: 0, release: 0.015 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 7000, slope: 24 },
            { type: 'filter', mode: 'peak', freq: 10500, q: 1.5, gain: 3 },
          ],
          gain: -6,
        },
        {
          name: 'air',
          source: { type: 'noise', color: 'white' },
          amp: { attack: 0.0004, decay: { rand: [0.028, 0.04] }, sustain: 0, release: 0.012 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 8000, slope: 24 },
            { type: 'filter', mode: 'lowpass', freq: 16000 },
          ],
          gain: 0,
        },
      ],
    },
    ['hat', 'hihat', 'closed'],
  ),
  sfx(
    'drum-open-hat',
    'Open hi-hat: the closed-hat recipe with a long shimmering decay. Put it in the same choke group as the closed hat.',
    {
      length: 0.6,
      layers: [
        {
          name: 'metal',
          source: { type: 'fm', freq: 410, operators: [{ ratio: 1.483, index: 4 }, { ratio: 2.31, index: 2.5 }], algorithm: 'parallel', wave: 'square' },
          amp: { attack: 0.001, decay: { rand: [0.38, 0.48] }, sustain: 0, release: 0.1 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 6500, slope: 24 },
            { type: 'filter', mode: 'peak', freq: 9500, q: 1.2, gain: 3 },
          ],
          gain: -7,
        },
        {
          name: 'air',
          source: { type: 'noise', color: 'white' },
          amp: { attack: 0.001, decay: { rand: [0.34, 0.42] }, sustain: 0, release: 0.1 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 7000, slope: 24 },
            { type: 'filter', mode: 'lowpass', freq: 15000 },
          ],
          gain: -1,
        },
      ],
    },
    ['hat', 'hihat', 'open'],
  ),
  ...(
    [
      ['low', 92, 0.42],
      ['mid', 128, 0.36],
      ['high', 172, 0.3],
    ] as [string, number, number][]
  ).map(([which, f, dec]) =>
    sfx(
      `drum-tom-${which}`,
      `${which[0].toUpperCase() + which.slice(1)} tom: pitched membrane tone with a downward bend and a soft stick noise.`,
      {
        length: dec * 1.3,
        layers: [
          {
            name: 'skin',
            source: { type: 'osc', wave: 'sine', freq: f, pitch: { from: 7, to: 0, time: { rand: [0.07, 0.1] } } },
            amp: { attack: 0.0008, decay: { rand: [dec * 0.9, dec * 1.1] }, sustain: 0, release: 0.06 },
            gain: -4,
          },
          {
            name: 'overtone',
            source: { type: 'osc', wave: 'triangle', freq: f * 1.6, pitch: { from: 5, to: 0, time: 0.06 } },
            amp: { attack: 0.0008, decay: dec * 0.4, sustain: 0, release: 0.04 },
            gain: -16,
          },
          {
            name: 'stick',
            source: { type: 'noise', color: 'pink', stereo: false },
            amp: { attack: 0.0005, decay: 0.03, sustain: 0, release: 0.02 },
            effects: [{ type: 'filter', mode: 'bandpass', freq: 2500, q: 0.8 }],
            gain: -20,
          },
        ],
      },
      ['tom'],
    ),
  ),
  sfx(
    'drum-rim',
    'Rim shot / side stick: short woody knock (modal wood) with a bright click.',
    {
      length: 0.12,
      layers: [
        {
          name: 'knock',
          source: { type: 'modal', material: 'wood', freq: 1650, decay: 0.05, hardness: 0.9, brightness: 0.6, exciter: 'impulse' },
          gain: -4,
        },
        {
          name: 'tone',
          source: { type: 'osc', wave: 'triangle', freq: 480 },
          amp: { attack: 0.0004, decay: 0.03, sustain: 0, release: 0.01 },
          gain: -12,
        },
        {
          name: 'click',
          source: { type: 'noise', color: 'white', stereo: false },
          amp: { attack: 0.0002, decay: 0.004, sustain: 0, release: 0.003 },
          effects: [{ type: 'filter', mode: 'bandpass', freq: 4000, q: 1 }],
          gain: -12,
        },
      ],
    },
    ['rim', 'stick'],
  ),
  sfx(
    'drum-shaker',
    'Shaker: soft-attack band-passed noise grain. Alternate x and o in steps for a natural back-and-forth motion.',
    {
      length: 0.15,
      layers: [
        {
          name: 'grains',
          source: { type: 'noise', color: 'white' },
          amp: { attack: { rand: [0.008, 0.016] }, decay: { rand: [0.05, 0.08] }, sustain: 0, release: 0.02, curve: 'exp' },
          effects: [
            { type: 'filter', mode: 'bandpass', freq: { rand: [5500, 7000] }, q: 1.2 },
            { type: 'filter', mode: 'highpass', freq: 3000 },
          ],
          gain: 5,
        },
      ],
    },
    ['shaker', 'percussion'],
  ),
  // ── lo-fi pieces: rounder, darker, softer transients ──
  sfx(
    'lofi-kick',
    'Lo-fi kick: round, short-bend sine with tape saturation and no click, like a dusty sampled kick.',
    {
      length: 0.5,
      layers: [
        {
          name: 'body',
          source: { type: 'osc', wave: 'sine', freq: 52, pitch: { from: 14, to: 0, time: { rand: [0.035, 0.05] } }, phase: 0.25 },
          amp: { attack: 0.002, decay: { rand: [0.28, 0.34] }, sustain: 0, release: 0.05 },
          effects: [
            { type: 'drive', mode: 'tape', amount: 7, tone: 5000 },
            { type: 'filter', mode: 'lowpass', freq: 2500 },
          ],
        },
        {
          name: 'thump',
          source: { type: 'noise', color: 'brown', stereo: false },
          amp: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.02 },
          effects: [{ type: 'filter', mode: 'lowpass', freq: 600 }],
          gain: -10,
        },
      ],
    },
    ['kick', 'lofi'],
  ),
  sfx(
    'lofi-snare',
    'Lo-fi snare: soft, dark snare with a woody tone and band-limited noise.',
    {
      length: 0.3,
      layers: [
        {
          name: 'tone',
          source: { type: 'osc', wave: 'triangle', freq: 200, pitch: { from: 3, to: 0, time: 0.02 } },
          amp: { attack: 0.001, decay: 0.07, sustain: 0, release: 0.03 },
          gain: -8,
        },
        {
          name: 'wires',
          source: { type: 'noise', color: 'pink' },
          amp: { attack: 0.0015, decay: { rand: [0.14, 0.19] }, sustain: 0, release: 0.05 },
          effects: [
            { type: 'filter', mode: 'bandpass', freq: { rand: [2200, 2800] }, q: 0.7 },
            { type: 'filter', mode: 'lowpass', freq: 6500 },
          ],
          gain: 0,
        },
      ],
    },
    ['snare', 'lofi'],
  ),
  sfx(
    'lofi-hat',
    'Lo-fi closed hat: dull, short noise tick (no harsh top).',
    {
      length: 0.06,
      layers: [
        {
          name: 'tick',
          source: { type: 'noise', color: 'white' },
          amp: { attack: 0.0006, decay: { rand: [0.025, 0.04] }, sustain: 0, release: 0.012 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 5500, slope: 24 },
            { type: 'filter', mode: 'lowpass', freq: 9500 },
          ],
          gain: 7,
        },
      ],
    },
    ['hat', 'lofi'],
  ),
  sfx(
    'lofi-open-hat',
    'Lo-fi open hat: soft washy noise with a medium decay.',
    {
      length: 0.45,
      layers: [
        {
          name: 'wash',
          source: { type: 'noise', color: 'white' },
          amp: { attack: 0.002, decay: { rand: [0.25, 0.32] }, sustain: 0, release: 0.08 },
          effects: [
            { type: 'filter', mode: 'highpass', freq: 5000, slope: 24 },
            { type: 'filter', mode: 'lowpass', freq: 9000 },
          ],
          gain: 4,
        },
      ],
    },
    ['hat', 'lofi', 'open'],
  ),
];
