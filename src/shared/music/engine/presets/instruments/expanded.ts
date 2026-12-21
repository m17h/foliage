// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Small, dry voices: space belongs on shared song buses, not on every note. */
import type { Adsr, Effect, Layer, Source, SynthInstrument } from '../../spec/schema';
import type { Preset } from '../index';

const env = (attack: number, decay: number, sustain: number, release: number): Adsr => ({ attack, decay, sustain, release });
const voice = (source: Source, amp: Adsr, gain = 0, effects?: Effect[]): Layer => ({ source, amp, gain, effects });
const lp = (freq: number): Effect => ({ type: 'filter', mode: 'lowpass', freq });
const hp = (freq: number): Effect => ({ type: 'filter', mode: 'highpass', freq });
const fm = (ratio: number, from: number, to: number, time: number): Source => ({ type: 'fm', operators: [{ ratio, index: { from, to, time } }] });
const osc = (wave: 'sine' | 'triangle' | 'saw' | 'square', pitch = 0): Source => ({ type: 'osc', wave, pitch });
// Dry 8-bar reference at 120 BPM, velocity-shaped C/Am/F/G chords or role-appropriate
// monophonic phrase (see presets-music-library.test). No master normalization hides gain errors.
const gains: Record<string, number> = {
  'felt-hybrid-piano': -9, 'velvet-tine-rhodes': -8.5, 'reed-wurli': -11,
  'drawbar-organ': -17, 'bronze-brass-section': -11, 'breathy-pan-flute': -10,
  'vowel-choir-pad': -6, 'silken-harp': 4.5, 'thumb-kalimba': -9.6,
  'celesta-music-box': -11, 'motor-vibraphone': -11.5, 'upright-plucked-bass': 7.5,
  'gliding-808-bass': -5.3, 'restrained-reese-bass': -10, 'prism-arp-pluck': -9.5,
  'mellow-saw-lead': -10, 'tidal-evolving-pad': -11, 'umbra-cinematic-drone': -11.5,
  'chamber-pizzicato': 1.6, 'copper-timpani': -1.5, 'pixel-square-triangle': -13.2,
};
function instrument(name: string, category: string, description: string, layers: Layer[], options: Partial<SynthInstrument> = {}): Preset {
  return { name, kind: 'instrument', category, description, tags: [category, 'synthesized'], spec: {
    type: 'synth', polyphony: 8, velocity: { amp: 0.65, brightness: 0.45 }, layers, gain: gains[name], ...options,
  } };
}

export const expandedInstruments: Preset[] = [
  instrument('felt-hybrid-piano', 'keys', 'Acoustic-ish felt piano approximation, not a sampled grand: decaying harmonic FM body and quiet harmonic modal hammer. Play C3-C6; increase FM index for harder hammers.', [
    voice(fm(1, 1.8, 0.12, 0.35), env(0.003, 2.2, 0.08, 0.28)),
    voice({ type: 'modal', modes: [{ ratio: 1, gain: 1, decay: 1.1 }, { ratio: 2.002, gain: 0.3, decay: 0.65 }, { ratio: 3.01, gain: 0.12, decay: 0.3 }], decay: 1.1, exciter: 'mallet', hardness: 0.25, inharmonicity: 0 }, env(0.002, 1.1, 0, 0.18), -14),
  ], { effects: [hp(65), lp(6200)] }),
  instrument('velvet-tine-rhodes', 'keys', 'Mellow Rhodes-like tine synthesis with rounded FM attack, quiet octave tine and slow stereo chorus. Lower the index for intimate cozy chords.', [
    voice(fm(1, 1.15, 0.2, 0.8), env(0.004, 2.5, 0.16, 0.4)),
    voice(fm(7, 0.45, 0.02, 0.12), env(0.003, 0.5, 0, 0.18), -19),
  ], { effects: [hp(90), { type: 'chorus', rate: 0.45, depth: 0.25, mix: 0.22 }] }),
  instrument('reed-wurli', 'keys', 'Wurlitzer-like reed piano approximation: odd-harmonic FM bark and band-limited triangle, gentle tremolo. Accent velocities for bite; no samples required.', [
    voice(fm(2, 1.5, 0.22, 0.3), env(0.003, 1.4, 0.22, 0.2)),
    voice(osc('triangle'), env(0.004, 1, 0.12, 0.18), -12),
  ], { effects: [hp(90), lp(4200), { type: 'gain', gain: { base: 0, lfo: { rate: 4.6, depth: 1.3 } } }] }),
  instrument('drawbar-organ', 'keys', 'Drawbar organ: additive 8/4/2-foot sine stops with a quiet 2-2/3-foot fifth and chorus, no fake piano decay. Change layer gains as drawbars.', [
    voice(osc('sine'), env(0.008, 0.05, 0.95, 0.07)),
    voice(osc('sine', 12), env(0.008, 0.05, 0.95, 0.07), -8),
    voice(osc('sine', 19.01955), env(0.008, 0.05, 0.95, 0.07), -15),
    voice(osc('sine', 24), env(0.008, 0.05, 0.95, 0.07), -19),
  ], { effects: [hp(70), { type: 'chorus', rate: 1.4, depth: 0.24, mix: 0.2 }], velocity: { amp: 0.3, brightness: 0 } }),
  instrument('bronze-brass-section', 'brass', 'Synth brass section, not an orchestral recording: two gently detuned saws with a breath-shaped filter opening. Short gates make stabs; longer gates sustain a heroic theme.', [
    voice({ type: 'osc', wave: 'saw', unison: { voices: 2, detune: 9, spread: 0.4 } }, env(0.035, 0.24, 0.64, 0.14), 0,
      [{ type: 'filter', mode: 'lowpass', freq: 1350, q: 0.75, keytrack: 0.35, envAmount: 15, envDecay: 0.22 }]),
    voice(osc('triangle'), env(0.025, 0.25, 0.65, 0.12), -12),
  ], { effects: [hp(150)] }),
  instrument('breathy-pan-flute', 'wind', 'Soft pan-pipe/flute approximation: rounded FM tube and very quiet filtered breath. Best C4-C6, phrase with rests; use gm-flute when realism matters.', [
    voice(fm(1, 0.6, 0.25, 0.15), env(0.035, 0.25, 0.75, 0.16)),
    voice({ type: 'noise', color: 'pink', stereo: false }, env(0.025, 0.2, 0.4, 0.1), -32, [{ type: 'filter', mode: 'bandpass', freq: 2200, q: 0.8 }]),
  ], { effects: [hp(180), lp(6500)] }),
  instrument('vowel-choir-pad', 'pad', 'Synthetic ah/oh vowel choir, not recorded singers. Quiet saw excitation through three parallel formants, with shared slow vowel movement. Keep chords above C4.', [
    ...[[720, 0], [1150, -5], [2600, -13]].map(([freq, gain]) => voice({ type: 'osc', wave: 'saw', fine: gain * 0.3 }, env(0.32, 0.6, 0.72, 0.65), gain,
      [{ type: 'filter', mode: 'bandpass', freq, q: 3 }])),
  ], { effects: [hp(220), { type: 'filter', mode: 'peak', freq: { base: 1050, lfo: { rate: 0.125, depth: 180 } }, gain: 3, q: 1.2 }, { type: 'chorus', rate: 0.35, depth: 0.3, mix: 0.2 }] }),
  instrument('silken-harp', 'pluck', 'Harp-like physical string with a warm body and soft pick. Use broken chords C3-C6; decay is intentionally compact for game arpeggios.', [
    voice({ type: 'pluck', body: 'harp', decay: 1.8, brightness: 0.42, pick: 0.32 }, env(0.002, 1.6, 0, 0.25)),
  ], { effects: [hp(100), lp(6800)] }),
  instrument('thumb-kalimba', 'mallet', 'Thumb piano approximation: harmonic FM tine over a dry wooden resonator. Play sparse C4-C6 figures, alternate velocities rather than quantizing every hit alike.', [
    voice(fm(3, 0.85, 0.05, 0.16), env(0.002, 0.75, 0, 0.15)),
    voice({ type: 'modal', material: 'wood', decay: 0.22, brightness: 0.3, hardness: 0.45, inharmonicity: 0 }, env(0.002, 0.25, 0, 0.08), -17),
  ], { effects: [hp(200)] }),
  instrument('celesta-music-box', 'mallet', 'Celesta/music-box hybrid: delicate FM bell plus a quiet harmonic bar strike. Play C5-C7, with a hall send for wonder; lower octave for celesta.', [
    voice(fm(3.005, 1.1, 0.1, 0.5), env(0.002, 1.7, 0, 0.3)),
    voice({ type: 'modal', material: 'bar', decay: 0.5, brightness: 0.3, inharmonicity: 0 }, env(0.002, 0.55, 0, 0.15), -18),
  ], { effects: [hp(250), lp(9500)] }),
  instrument('motor-vibraphone', 'mallet', 'Vibraphone-like FM bars with warm fundamental, restrained inharmonic ring and motor tremolo. Short gates damp bars, long gates let them ring.', [
    voice(fm(4, 0.75, 0.03, 0.45), env(0.003, 2.2, 0.06, 0.24)),
    voice(osc('sine', 24), env(0.003, 0.6, 0, 0.15), -22),
  ], { effects: [hp(120), { type: 'gain', gain: { base: 0, lfo: { rate: 5.2, depth: 2.1 } } }] }),
  instrument('upright-plucked-bass', 'bass', 'Acoustic/upright-ish bass approximation: dark physical string and soft low triangle body. Not a bowed or sampled double bass. Use separated C2-C3 notes.', [
    voice({ type: 'pluck', body: 'guitar', decay: 1.1, brightness: 0.24, pick: 0.28 }, env(0.004, 0.95, 0, 0.13)),
    voice(osc('triangle'), env(0.008, 0.65, 0, 0.12), -12, [lp(700)]),
  ], { polyphony: 2, effects: [hp(35), lp(2400)] }),
  instrument('gliding-808-bass', 'bass', 'Tuned 808-style bass: decaying sine plus triangle harmonics. Mono overlapping notes glide over 85 ms; separate notes retrigger a restrained pitch punch. Play C1-C3.', [
    voice({ type: 'osc', wave: 'sine', phase: 0, pitch: { from: 5, to: 0, time: 0.028 } }, env(0.004, 1.8, 0.45, 0.15)),
    voice(osc('triangle'), env(0.004, 1.2, 0.3, 0.12), -15, [lp(1200)]),
  ], { polyphony: 1, glide: 0.085, effects: [hp(28)] }),
  instrument('restrained-reese-bass', 'bass', 'Reese bass: two opposed saws with a slow beating detune, lowpassed to leave room for action percussion. Mono glide, no huge unison stack. Play C2-C3.', [
    voice({ type: 'osc', wave: 'saw', fine: -7 }, env(0.012, 0.3, 0.75, 0.12)),
    voice({ type: 'osc', wave: 'saw', fine: 7 }, env(0.012, 0.3, 0.75, 0.12), -3),
  ], { polyphony: 1, glide: 0.04, effects: [hp(35), lp(1400)] }),
  instrument('prism-arp-pluck', 'pluck', 'Clean bright pluck-arp voice: compact harmonic FM with a quiet octave ping. Use eighth/sixteenth notes and a shared dotted-eighth delay.', [
    voice(fm(2, 1.7, 0.08, 0.16), env(0.002, 0.4, 0, 0.12)),
    voice(osc('triangle', 12), env(0.002, 0.16, 0, 0.08), -17),
  ], { effects: [hp(160), lp(8000)] }),
  instrument('mellow-saw-lead', 'lead', 'Intimate mono saw lead with softened upper harmonics and delayed gentle vibrato. Overlap melody notes for 45 ms glide; avoid huge supersaw stacks.', [
    voice({ type: 'osc', wave: 'saw', pitch: { base: 0, lfo: { rate: 5, depth: 0.09, delay: 0.25, fadeIn: 0.2 } } }, env(0.015, 0.25, 0.75, 0.18)),
    voice(osc('triangle'), env(0.015, 0.2, 0.65, 0.15), -9),
  ], { polyphony: 1, glide: 0.045, effects: [hp(150), lp(2700)] }),
  instrument('tidal-evolving-pad', 'pad', 'Slow evolving ambient pad: two saws, a soft octave triangle, shared slow filter and chorus. Two voices of unison only. Use long C4+ chords and a reverb send.', [
    voice({ type: 'osc', wave: 'saw', unison: { voices: 2, detune: 11, spread: 0.65 } }, env(0.65, 1, 0.7, 0.85), 0, [lp(3500)]),
    voice(osc('triangle', 12), env(0.85, 0.8, 0.6, 0.9), -15),
  ], { effects: [hp(200), { type: 'filter', mode: 'lowpass', freq: { base: 2200, lfo: { rate: 0.0625, depth: 750 } } }, { type: 'chorus', rate: 0.2, depth: 0.3, mix: 0.25 }] }),
  instrument('umbra-cinematic-drone', 'texture', 'Dark cinematic drone: inharmonic FM fog and triangle anchor with slow shared filter motion. Play C3-C4; not a sub-only rumble. No horror sample or copyrighted motif.', [
    voice(fm(1.498, 1.4, 0.8, 2), env(0.5, 0.7, 0.7, 0.9)),
    voice({ type: 'osc', wave: 'triangle', fine: -6 }, env(0.6, 0.6, 0.6, 0.9), -13),
  ], { polyphony: 4, effects: [hp(100), { type: 'filter', mode: 'lowpass', freq: { base: 1600, lfo: { rate: '16b', depth: 450 } } }] }),
  instrument('chamber-pizzicato', 'strings', 'Orchestral-ish short string articulation: physical string attack plus filtered bowed saw body. Synthetic pizzicato/staccato hybrid, not a realistic string section. Use short C3-C6 ostinatos.', [
    voice({ type: 'pluck', body: 'harp', decay: 0.5, brightness: 0.45, pick: 0.22 }, env(0.003, 0.45, 0, 0.1)),
    voice({ type: 'osc', wave: 'saw', unison: { voices: 2, detune: 8, spread: 0.5 } }, env(0.012, 0.18, 0, 0.08), -9, [lp(2400)]),
  ], { effects: [hp(170)] }),
  instrument('copper-timpani', 'percussion', 'Timpani-ish tuned modal membrane, with a soft harmonic fundamental and falling strike pitch. Play C2-C3; not a sampled orchestral kettle drum.', [
    voice({ type: 'modal', material: 'membrane', decay: 0.8, brightness: 0.4, hardness: 0.22, pitch: { from: 1.5, to: 0, time: 0.08 }, inharmonicity: 0 }, env(0.003, 0.85, 0, 0.12)),
    voice(fm(1.5, 0.65, 0.08, 0.16), env(0.004, 0.65, 0, 0.12), -8),
  ], { effects: [hp(40), lp(3000)] }),
  instrument('pixel-square-triangle', 'retro', 'Deliberately retro/chiptune square + triangle lead. Band-limited, no bitcrush or fake realism. For retro-modern fusion only; mono with a tiny glide.', [
    voice(osc('square'), env(0.004, 0.15, 0.55, 0.07), -5, [lp(6500)]),
    voice(osc('triangle'), env(0.004, 0.15, 0.65, 0.07)),
  ], { polyphony: 1, glide: 0.012, effects: [hp(150)] }),
];
