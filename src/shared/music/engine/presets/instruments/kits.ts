// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { Effect, KitInstrument, KitPiece, Layer } from '../../spec/schema';
import type { Preset } from '../index';

const noise = (freq: number, decay: number, gain: number, highpass = false): Layer => ({
  source: { type: 'noise', color: 'white', stereo: false }, gain,
  amp: { attack: 0.001, decay, sustain: 0, release: 0.015 },
  effects: [{ type: 'filter', mode: highpass ? 'highpass' : 'bandpass', freq, q: 0.75 }, { type: 'filter', mode: 'lowpass', freq: 12000 }],
});
const skin = (freq: number, decay: number, bend: number, gain = -5): Layer => ({
  source: { type: 'osc', wave: 'sine', freq, phase: 0, pitch: { from: bend, to: 0, time: 0.035 } }, gain,
  amp: { attack: 0.002, decay, sustain: 0, release: 0.035 },
});
const modal = (freq: number, decay: number, gain: number): Layer => ({
  source: { type: 'modal', material: 'membrane', freq, decay, hardness: 0.35, brightness: 0.4, inharmonicity: 0.02 }, gain,
  amp: { attack: 0.002, decay, sustain: 0, release: 0.06 },
});
const piece = (length: number, note: number, layers: Layer[], extra: Partial<KitPiece> = {}): KitPiece => ({ length, note, layers, ...extra });
const hat = (decay: number, note: number): KitPiece => piece(decay + 0.025, note, [noise(7000, decay, -11, true)], { choke: 'hat', pan: 0.22 });
const snare = (freq: number, decay: number): KitPiece => piece(decay + 0.03, 38, [skin(freq, 0.1, 3, -9), noise(2800, decay, -8)]);
const clap = (): KitPiece => piece(0.21, 39, [
  { ...noise(1700, 0.025, -9), start: 0 },
  { ...noise(1800, 0.03, -10), start: 0.012 },
  { ...noise(1900, 0.14, -12), start: 0.025 },
]);
function kit(name: string, description: string, tags: string[], pieces: KitInstrument['pieces'], effects: Effect[] = []): Preset {
  return { name, kind: 'instrument', category: 'drums', description, tags: ['kit', 'synthesized', ...tags], spec: {
    type: 'kit', pieces, gain: name === 'cinematic-percussion-kit' ? 4 : 2,
    effects: [...effects, { type: 'compressor', threshold: -16, ratio: 2, attack: 0.025, release: 0.12, makeup: 0 }],
  } };
}

export const expandedKits: Preset[] = [
  kit('trap-808-kit', 'Trap/808 kit: tuned long kick, flam clap, short snare, very short roll-friendly closed hat and choked open hat. Program 32nd rolls with stepsPerBeat:8; use gliding-808-bass for pitched legato bass.', ['trap', '808'], {
    kick: piece(0.8, 36, [skin(48, 0.72, 16), noise(2200, 0.012, -26)]),
    snare: snare(185, 0.12), clap: clap(),
    'closed-hat': hat(0.025, 42), 'open-hat': hat(0.2, 46),
    rim: piece(0.1, 37, [{ source: { type: 'modal', material: 'wood', freq: 1350, decay: 0.05, hardness: 0.85 }, gain: -15 }]),
  }),
  kit('studio-rock-kit', 'Synthesized acoustic-style rock kit, not recorded drums: beater kick, membrane/wire snare, toms, choked hats and a noisy metallic crash. Pan tom fills across the room.', ['rock', 'acoustic-ish'], {
    kick: piece(0.42, 36, [skin(62, 0.33, 10), noise(3200, 0.018, -18)]),
    snare: piece(0.28, 38, [modal(185, 0.2, -9), skin(330, 0.08, 2, -18), noise(3300, 0.22, -8)]),
    'closed-hat': hat(0.055, 42), 'open-hat': hat(0.32, 46),
    'tom-low': piece(0.5, 45, [modal(98, 0.4, -9), noise(2200, 0.02, -25)], { pan: -0.3 }),
    'tom-high': piece(0.4, 50, [modal(165, 0.3, -10), noise(3200, 0.018, -26)], { pan: 0.3 }),
    crash: piece(1.4, 49, [noise(5300, 1.2, -17, true), { source: { type: 'fm', freq: 420, operators: [{ ratio: 1.414, index: 4 }, { ratio: 2.718, index: 2 }], algorithm: 'parallel' }, amp: { attack: 0.002, decay: 1, sustain: 0, release: 0.12 }, effects: [{ type: 'filter', mode: 'highpass', freq: 4500 }], gain: -24 }], { pan: -0.2 }),
  }),
  kit('cinematic-percussion-kit', 'Synth orchestral percussion: taiko/bass drum, timpani, dry short snare for rolls, cymbal swell and woodblock. Swell is intentionally late-onset; place it a beat before a transition.', ['orchestral', 'cinematic'], {
    'bass-drum': piece(1.1, 36, [skin(49, 0.85, 6, -7), modal(78, 0.6, -17), noise(1000, 0.08, -23)]),
    taiko: piece(0.72, 41, [modal(110, 0.6, -8), skin(72, 0.4, 4, -13), noise(1800, 0.03, -20)]),
    timpani: piece(0.95, 47, [modal(145, 0.8, -8), skin(145, 0.6, 2, -13)]),
    snare: snare(210, 0.09),
    'cymbal-swell': piece(1.7, 49, [{ ...noise(4700, 0.65, -16, true), amp: { attack: 0.7, hold: 0.05, decay: 0.7, sustain: 0, release: 0.15 } }], { pan: 0.1 }),
    woodblock: piece(0.14, 76, [{ source: { type: 'modal', material: 'wood', freq: 880, decay: 0.09, hardness: 0.75 }, gain: -15 }], { pan: -0.25 }),
  }),
  kit('velvet-house-kit', 'Electronic house kit: compact solid kick, layered clap/snare, short hats, choked offbeat open hat and shaker. Dry by design; send the clap to a shared plate.', ['house', 'electronic'], {
    kick: piece(0.48, 36, [skin(54, 0.4, 20), noise(2700, 0.01, -21)]),
    clap: clap(), snare: snare(205, 0.16),
    'closed-hat': hat(0.04, 42), 'open-hat': hat(0.16, 46),
    shaker: piece(0.11, 70, [{ ...noise(6500, 0.07, -18), amp: { attack: 0.009, decay: 0.07, sustain: 0, release: 0.015 } }], { pan: -0.3 }),
  }),
];
