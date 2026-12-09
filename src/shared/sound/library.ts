/**
 * The built-in sounds: recipes in the `*.sound.json` format (./format),
 * rendered by the engine's synthesizer (./synth). No recorded audio: every
 * sound is made of noise, tones, struck resonators, crackles, bubbles and
 * bird calls. "Make my own from this…" copies one into the project as a file.
 *
 * Also here: which sound each built-in effect carries, which footstep goes
 * with which surface, and how surfaces are recognized from names.
 */
import { SoundDocSchema, type SoundCategory, type SoundDoc, type SoundDocInput, type SoundLayerInput } from './format'

type Entry = { id: string } & Omit<SoundDocInput, 'format' | 'version'>
type Layer = SoundLayerInput

// --- small helpers that keep recipes readable --------------------------------------

const noise = (color: 'white' | 'pink' | 'brown' | 'blue' = 'white') => ({ type: 'noise' as const, color })
const lp = (cutoff: number | [number, number], q = 0.707, extra: object = {}) => ({ type: 'lowpass' as const, cutoff, q, ...extra })
const hp = (cutoff: number | [number, number], q = 0.707, extra: object = {}) => ({ type: 'highpass' as const, cutoff, q, ...extra })
const bp = (cutoff: number | [number, number], q = 1, extra: object = {}) => ({ type: 'bandpass' as const, cutoff, q, ...extra })
const env = (attack: number | [number, number], decay: number | [number, number], hold: number | [number, number] = 0) => ({ attack, decay, hold })
const wander = (rate: number, depth: number) => ({ rate, depth })

/** A footstep heel thud. */
const thud = (cutoff: number, decay: number, gain: number): Layer => ({ source: noise('brown'), filter: lp(cutoff), envelope: env(0.002, decay), gain })

const FOOTSTEP = { category: 'footsteps', group: 'effects', volume: 0.45, radius: 16, priority: 'low', maxInstances: 4, variation: { pitch: 1.2, volume: 2, variants: 6 } } as const
const UI = { category: 'interface', group: 'interface', volume: 0.45, priority: 'high', maxInstances: 3, variation: { pitch: 0, volume: 0, variants: 1 } } as const
const BED = { group: 'ambience', loop: true, stereo: true, priority: 'low', maxInstances: 2, variation: { pitch: 0, volume: 0, variants: 1 } } as const

export const BUILTIN_SOUNDS: Entry[] = [
  // --- footsteps --------------------------------------------------------------------
  {
    id: 'footstep-grass', name: 'Footstep on grass', description: 'A soft step through grass: a light thud and a leafy swish.', ...FOOTSTEP, length: 0.24,
    layers: [
      thud(260, 0.05, 0.45),
      { source: noise('pink'), filter: [bp([1200, 2200], 0.9), lp(5000)], envelope: env(0.008, 0.09, 0.01), gain: 0.6 },
      { source: { type: 'crackle', rate: [160, 260], pitch: [1800, 4500], decay: [0.0008, 0.0025], size: [0.1, 0.5] }, filter: [hp(1200), lp(6000)], envelope: env(0.005, 0.12), gain: 0.25 },
      { start: [0.05, 0.075], source: noise('pink'), filter: [bp([1500, 2800], 1), lp(5000)], envelope: env(0.006, 0.07), gain: 0.35 },
    ],
  },
  {
    id: 'footstep-dirt', name: 'Footstep on dirt', description: 'A dull step on packed earth with a little grit.', ...FOOTSTEP, length: 0.22,
    layers: [
      { source: { type: 'modal', material: 'earth', pitch: [85, 120], hardness: 0.25 }, gain: 0.45 },
      thud(300, 0.05, 0.3),
      { source: { type: 'crackle', rate: [300, 500], pitch: [1200, 4000], decay: [0.0008, 0.002], size: [0.2, 0.8] }, envelope: env(0.003, 0.08), gain: 0.5 },
      { source: noise('pink'), filter: bp([700, 1300], 0.7), envelope: env(0.004, 0.06), gain: 0.55 },
    ],
  },
  {
    id: 'footstep-stone', name: 'Footstep on stone', description: 'A hard heel click on stone, then the toe.', ...FOOTSTEP, length: 0.2,
    layers: [
      { source: { type: 'modal', material: 'stone', pitch: [650, 950], hardness: 0.75, strike: 0.0015 }, gain: 0.75 },
      { source: { type: 'modal', material: 'earth', pitch: [110, 145], hardness: 0.25 }, gain: 0.5 },
      { source: noise(), filter: hp(3000), envelope: env(0.001, 0.03), gain: 0.22 },
      { start: [0.045, 0.07], source: { type: 'modal', material: 'stone', pitch: [900, 1300], hardness: 0.6 }, gain: 0.35 },
    ],
  },
  {
    id: 'footstep-wood', name: 'Footstep on wood', description: 'A hollow knock on floorboards.', ...FOOTSTEP, length: 0.28,
    layers: [
      { source: { type: 'modal', material: 'hollow-wood', pitch: [140, 190], hardness: 0.5, ring: 0.6 }, gain: 0.8 },
      { source: { type: 'modal', material: 'wood', pitch: [380, 520], hardness: 0.65, ring: 0.7 }, gain: 0.6 },
      { start: [0.05, 0.075], source: { type: 'modal', material: 'hollow-wood', pitch: [170, 230], hardness: 0.45, ring: 0.6 }, gain: 0.4 },
    ],
  },
  {
    id: 'footstep-sand', name: 'Footstep on sand', description: 'Dry sand shifting: a soft, fine-grained hiss with a dull push.', ...FOOTSTEP, length: 0.3,
    layers: [
      // Countless tiny grains rubbing: very short, very many, soft.
      { source: { type: 'grains', rate: [4500, 6500], length: [0.0004, 0.0015], size: [0.1, 0.8], cluster: 0.2 }, filter: [bp([2800, 4000], 0.5), lp(9000)], envelope: [[0, 0], [0.06, 1], [0.12, 0.6], [0.28, 0]], gain: 0.9 },
      { source: noise('pink'), filter: [lp(1400), hp(200)], envelope: [[0, 0], [0.05, 1], [0.2, 0]], gain: 0.4 },
      thud(200, 0.05, 0.35),
    ],
  },
  {
    id: 'footstep-snow', name: 'Footstep in snow', description: 'Packed snow crunching under the foot, with a faint squeak.', ...FOOTSTEP, length: 0.34,
    layers: [
      // Fine crystals breaking: dense, mid-bright crunch that rises as the foot presses and fades.
      { source: { type: 'grains', rate: [2200, 3200], length: [0.0008, 0.0028], size: [0.15, 1], cluster: 0.6 }, filter: [bp([1400, 2000], 0.6), lp(6500)], envelope: [[0, 0], [0.05, 1], [0.13, 0.75], [0.3, 0]], gain: 1 },
      // The pack giving way: coarser, lower grains.
      { source: { type: 'grains', rate: [250, 400], length: [0.003, 0.008], size: [0.3, 1], cluster: 0.5 }, filter: lp(2200), envelope: [[0, 0], [0.04, 1], [0.12, 0.5], [0.24, 0]], gain: 0.55 },
      { source: { type: 'tone', wave: 'triangle', pitch: [900, 1300], to: [600, 900] }, envelope: env(0.02, 0.08), gain: 0.03 },
      thud(180, 0.06, 0.3),
    ],
  },
  {
    id: 'footstep-water', name: 'Footstep in water', description: 'A splashy step in shallow water.', ...FOOTSTEP, length: 0.42,
    layers: [
      { source: noise(), filter: bp([1200, 2200], 0.6), envelope: env(0.003, 0.15), gain: 0.5 },
      { source: { type: 'bubbles', rate: [150, 250], pitch: [500, 2500], rise: [1.2, 1.8], decay: [0.008, 0.03] }, envelope: env(0.005, 0.25), gain: 0.7 },
      { source: noise('brown'), filter: lp(400), envelope: env(0.01, 0.12), gain: 0.35 },
      { start: 0.08, source: { type: 'bubbles', rate: 40, pitch: [1200, 3500], decay: [0.008, 0.02] }, envelope: env(0.01, 0.25), gain: 0.3 },
    ],
  },
  {
    id: 'footstep-metal', name: 'Footstep on metal', description: 'A ringing step on a metal grate or deck.', ...FOOTSTEP, length: 0.45,
    layers: [
      { source: { type: 'modal', material: 'metal', pitch: [320, 420], hardness: 0.6, ring: 0.3 }, gain: 0.7 },
      { source: { type: 'modal', material: 'metal', pitch: [900, 1200], hardness: 0.8, ring: 0.18 }, gain: 0.3 },
      { source: { type: 'modal', material: 'earth', pitch: [100, 130], hardness: 0.3 }, gain: 0.4 },
      { start: [0.045, 0.07], source: { type: 'modal', material: 'metal', pitch: [450, 600], hardness: 0.5, ring: 0.22 }, gain: 0.3 },
    ],
  },

  // --- movement ---------------------------------------------------------------------
  {
    id: 'jump', name: 'Jump', description: 'A push off the ground with a cloth whoosh.', category: 'movement', volume: 0.45, radius: 18, length: 0.32, variation: { pitch: 1, volume: 1.5, variants: 4 },
    layers: [
      { source: noise('pink'), filter: bp(500, 1.2, { to: 1800 }), envelope: env(0.03, 0.2), gain: 0.6 },
      thud(260, 0.06, 0.5),
    ],
  },
  {
    id: 'land', name: 'Land', description: 'Feet hitting the ground after a jump.', category: 'movement', volume: 0.55, radius: 20, length: 0.38, variation: { pitch: 1, volume: 1.5, variants: 4 },
    layers: [
      { source: { type: 'tone', pitch: 95, to: 45, glide: 0.12 }, envelope: env(0.002, 0.15), gain: 0.6 },
      { source: noise('brown'), filter: lp(600, 0.707, { to: 200 }), envelope: env(0.002, 0.1), gain: 0.8 },
      { source: { type: 'crackle', rate: 300, pitch: [1500, 4000], decay: 0.001 }, envelope: env(0.002, 0.08), gain: 0.4 },
      { start: 0.01, source: noise('pink'), filter: bp(1000), envelope: env(0.01, 0.1), gain: 0.4 },
    ],
  },
  {
    id: 'swing', name: 'Swing', description: 'A quick swish through the air (a sword, a stick, a punch).', category: 'movement', volume: 0.55, radius: 20, length: 0.36, variation: { pitch: 1.5, volume: 1.5, variants: 4 },
    layers: [{ source: noise(), filter: bp(400, 1.8, { to: 2600, glide: 0.18 }), envelope: [[0, 0], [0.12, 1], [0.34, 0]], gain: 0.8 }],
  },
  {
    id: 'whoosh', name: 'Whoosh', description: 'Something big moving fast past you.', category: 'movement', volume: 0.6, radius: 30, length: 0.65, variation: { pitch: 1, volume: 1, variants: 3 },
    layers: [
      { source: noise('pink'), filter: bp(250, 1.2, { to: 1400 }), envelope: [[0, 0], [0.28, 1], [0.64, 0]], gain: 1 },
      { source: noise(), filter: hp(2000), envelope: [[0, 0], [0.3, 1], [0.6, 0]], gain: 0.2 },
    ],
  },

  // --- impacts ----------------------------------------------------------------------
  {
    id: 'hit', name: 'Hit', description: 'A punchy body blow.', category: 'impacts', volume: 0.7, radius: 30, length: 0.32, variation: { pitch: 1.5, volume: 1.5, variants: 4 },
    layers: [
      { source: { type: 'tone', pitch: 180, to: 70, glide: 0.08 }, envelope: env(0.001, 0.09), gain: 0.45, drive: 0.3 },
      { source: noise('pink'), filter: bp(800, 0.8), envelope: env(0.001, 0.07), gain: 0.6 },
      { source: noise(), filter: bp(1800, 0.8), envelope: env(0.0005, 0.04), gain: 1 },
      { source: noise('brown'), filter: lp(500), envelope: env(0.001, 0.1), gain: 0.6 },
      { source: { type: 'crackle', rate: 400, pitch: [800, 3000], decay: 0.002 }, envelope: env(0.001, 0.06), gain: 0.3 },
    ],
  },
  {
    id: 'hit-metal', name: 'Metal hit', description: 'Steel on steel: a clang with sparks.', category: 'impacts', volume: 0.65, radius: 40, length: 0.7, variation: { pitch: 1.5, volume: 1.5, variants: 4 },
    layers: [
      { source: { type: 'modal', material: 'metal', pitch: [600, 800], hardness: 0.9, ring: 0.5 }, gain: 0.8 },
      { source: { type: 'modal', material: 'metal', pitch: [1500, 1900], hardness: 0.9, ring: 0.3 }, gain: 0.35 },
      { source: { type: 'crackle', rate: 200, pitch: [4000, 9000], decay: 0.001 }, envelope: env(0.001, 0.1), gain: 0.25 },
    ],
  },
  {
    id: 'thud', name: 'Thud', description: 'Something heavy hitting the ground.', category: 'impacts', volume: 0.7, radius: 35, length: 0.45, variation: { pitch: 1.5, volume: 1.5, variants: 4 },
    layers: [
      { source: { type: 'modal', material: 'earth', pitch: [60, 80], hardness: 0.2, ring: 1.5 }, gain: 1 },
      { source: noise('brown'), filter: lp(300), envelope: env(0.002, 0.15), gain: 0.6 },
    ],
  },
  {
    id: 'explosion', name: 'Explosion', description: 'A big boom with a crack, a rolling body and falling debris.', category: 'impacts', volume: 0.9, radius: 220, length: 3.2, priority: 'high', duck: true, maxInstances: 4, variation: { pitch: 1.5, volume: 1, variants: 3 },
    layers: [
      { source: noise(), filter: lp(8000), envelope: env(0.0005, 0.08), gain: 0.9, drive: 0.4 },
      { source: { type: 'tone', pitch: 70, to: 30, glide: 0.6 }, envelope: env(0.003, 1), gain: 1, drive: 0.5 },
      { source: noise('brown'), filter: lp(2500, 0.707, { to: 120, glide: 1.8 }), envelope: env(0.002, 2.2, 0.05), gain: 1, drive: 0.3 },
      { source: noise('brown'), filter: lp(200), envelope: env(0.05, 2.6), gain: 0.6, wander: wander(4, 0.3) },
      { start: 0.15, source: { type: 'crackle', rate: [30, 60], pitch: [600, 3500], decay: [0.003, 0.02], size: [0.1, 0.8] }, envelope: env(0.05, 1.5), gain: 0.4 },
    ],
    reverb: { size: 0.8, mix: 0.3, damp: 0.6 },
  },
  {
    id: 'shot', name: 'Shot', description: 'A sharp gunshot crack with a short echo.', category: 'impacts', volume: 0.75, radius: 150, length: 0.7, priority: 'high', variation: { pitch: 1, volume: 1, variants: 3 },
    layers: [
      { source: noise(), filter: hp(800), envelope: env(0.0003, 0.03), gain: 1, drive: 0.6 },
      { source: noise('pink'), filter: lp(3000, 0.707, { to: 400 }), envelope: env(0.0005, 0.2), gain: 0.7 },
      { source: noise('brown'), filter: lp(800), envelope: env(0.001, 0.4), gain: 0.4 },
    ],
    reverb: { size: 0.5, mix: 0.25, damp: 0.5 },
  },
  {
    id: 'pop', name: 'Pop', description: 'A small round pop (confetti, bubbles bursting).', category: 'impacts', volume: 0.5, radius: 20, length: 0.16, variation: { pitch: 2, volume: 1.5, variants: 4 },
    layers: [
      { source: { type: 'tone', pitch: 600, to: 200, glide: 0.03 }, envelope: env(0.0005, 0.05), gain: 0.8 },
      { source: noise(), filter: bp(2000), envelope: env(0.0003, 0.01), gain: 0.5 },
    ],
  },

  // --- pickups ----------------------------------------------------------------------
  {
    id: 'pickup', name: 'Pickup', description: 'A bright rising blip for picking something up.', category: 'pickups', volume: 0.55, radius: 25, length: 0.32, variation: { pitch: 0.3, volume: 0.5, variants: 1 },
    layers: [
      { source: { type: 'tone', wave: 'triangle', pitch: 660, to: 1320, glide: 0.08 }, envelope: env(0.002, 0.2), gain: 0.6 },
      { start: 0.05, source: { type: 'tone', pitch: 2640, fm: { ratio: 3.5, index: 1.5, to: 0 } }, envelope: env(0.002, 0.2), gain: 0.2 },
    ],
  },
  {
    id: 'coin', name: 'Coin', description: 'The classic two-note coin.', category: 'pickups', volume: 0.45, radius: 25, length: 0.5, variation: { pitch: 0.2, volume: 0.5, variants: 1 },
    layers: [
      { length: 0.1, source: { type: 'tone', wave: 'square', pitch: 988 }, filter: lp(7000), envelope: env(0.002, 0.04, 0.06), gain: 0.35 },
      { start: 0.075, source: { type: 'tone', wave: 'square', pitch: 1319 }, filter: lp(7000), envelope: env(0.002, 0.4), gain: 0.35 },
    ],
  },
  {
    id: 'gem', name: 'Gem', description: 'A crystalline three-note chime.', category: 'pickups', volume: 0.5, radius: 30, length: 1, variation: { pitch: 0.3, volume: 0.5, variants: 1 },
    layers: [
      { source: { type: 'tone', pitch: 1568, fm: { ratio: 3.01, index: 1.2, to: 0.2 } }, envelope: env(0.001, 0.7), gain: 0.5 },
      { start: 0.07, source: { type: 'tone', pitch: 2093, fm: { ratio: 3.01, index: 1.5, to: 0.2 } }, envelope: env(0.001, 0.7), gain: 0.4 },
      { start: 0.14, source: { type: 'tone', pitch: 2637, fm: { ratio: 3.01, index: 1.2, to: 0.2 } }, envelope: env(0.001, 0.7), gain: 0.35 },
      { start: 0.14, source: { type: 'modal', material: 'glass', pitch: 3136, ring: 0.6, hardness: 0.9 }, gain: 0.25 },
    ],
    reverb: { size: 0.4, mix: 0.2, damp: 0.4 },
  },
  {
    id: 'power-up', name: 'Power up', description: 'A rising arpeggio with a sweep.', category: 'pickups', volume: 0.5, radius: 30, length: 1, variation: { pitch: 0, volume: 0.5, variants: 1 },
    layers: [
      { length: 0.14, source: { type: 'tone', wave: 'triangle', pitch: 523 }, envelope: env(0.002, 0.12), gain: 0.5, repeat: { count: 6, every: 0.07, gain: 0.95, pitch: 1.2599 } },
      { source: { type: 'tone', pitch: 400, to: 1600, glide: 0.8, vibrato: { rate: 8, depth: 0.3 } }, envelope: env(0.05, 0.8), gain: 0.2 },
    ],
  },

  // --- world ------------------------------------------------------------------------
  {
    id: 'door', name: 'Door', description: 'A wooden door: the latch, a creak as it swings, and the body knocking shut with the latch catching.', category: 'world', volume: 0.6, radius: 25, length: 1.6, variation: { pitch: 1, volume: 1, variants: 3 },
    layers: [
      // The latch lifting: a small metal click and its tick back.
      { source: { type: 'modal', material: 'metal', pitch: [1900, 2400], hardness: 0.9, ring: 0.06, strike: 0.0008 }, gain: 0.55 },
      { start: 0.035, source: { type: 'modal', material: 'plastic', pitch: [1300, 1600], hardness: 0.8 }, gain: 0.35 },
      // The hinge: stick-slip that speeds up as the door swings.
      { start: 0.1, length: 0.85, source: { type: 'friction', material: 'hollow-wood', pitch: [170, 230], rate: [28, 40], to: [55, 75], jitter: 0.4, ring: 0.8 }, filter: hp(150), envelope: [[0, 0], [0.1, 1], [0.6, 0.7], [0.85, 0]], gain: 0.8 },
      // Shut: the heavy body thud, then the latch catching.
      { start: 1.05, source: { type: 'modal', material: 'hollow-wood', pitch: [80, 100], hardness: 0.35, ring: 1.3 }, gain: 1 },
      { start: 1.05, source: noise('brown'), filter: lp(320), envelope: env(0.002, 0.12), gain: 0.6 },
      { start: 1.05, source: { type: 'modal', material: 'wood', pitch: [240, 300], hardness: 0.6 }, gain: 0.45 },
      { start: 1.085, source: { type: 'modal', material: 'metal', pitch: [2100, 2600], hardness: 0.95, ring: 0.05, strike: 0.0006 }, gain: 0.5 },
    ],
    reverb: { size: 0.35, mix: 0.15, damp: 0.5 },
  },
  {
    id: 'switch', name: 'Switch', description: 'A lever or button: click-clack.', category: 'world', volume: 0.5, radius: 15, length: 0.16, variation: { pitch: 1, volume: 1, variants: 3 },
    layers: [
      { source: { type: 'modal', material: 'plastic', pitch: 2200, hardness: 0.9, strike: 0.0008 }, gain: 0.8 },
      { start: 0.045, source: { type: 'modal', material: 'plastic', pitch: 1600, hardness: 0.8 }, gain: 0.6 },
      thud(400, 0.02, 0.3),
    ],
  },
  {
    id: 'splash', name: 'Splash', description: 'Something falling into water.', category: 'world', volume: 0.7, radius: 35, length: 1.3, variation: { pitch: 1.5, volume: 1.5, variants: 3 },
    layers: [
      { source: noise(), filter: bp(1500, 0.5), envelope: env(0.002, 0.35), gain: 0.7 },
      { source: { type: 'bubbles', rate: 400, pitch: [300, 2000], rise: [1.2, 2], decay: [0.01, 0.05] }, envelope: env(0.01, 0.7), gain: 0.8 },
      { source: noise('brown'), filter: lp(500), envelope: env(0.005, 0.3), gain: 0.5 },
      { start: 0.2, source: { type: 'bubbles', rate: [30, 60], pitch: [1500, 4000], rise: 1.4, decay: [0.01, 0.03] }, envelope: env(0.01, 0.8), gain: 0.35 },
    ],
  },
  {
    id: 'creak', name: 'Creak', description: 'Old wood settling: a slow, uneven stick-slip groan.', category: 'world', volume: 0.45, radius: 15, length: 1.2, variation: { pitch: 2, volume: 2, variants: 4 },
    layers: [
      { source: { type: 'friction', material: 'wood', pitch: [260, 380], rate: [22, 35], to: [50, 80], jitter: 0.45, ring: 0.9 }, filter: hp(180), envelope: [[0, 0], [0.12, 1], [0.7, 0.8], [1.15, 0]], gain: 1 },
      { source: { type: 'friction', material: 'hollow-wood', pitch: [120, 160], rate: [18, 26], jitter: 0.5, ring: 0.7 }, envelope: [[0, 0], [0.2, 1], [0.9, 0.5], [1.15, 0]], gain: 0.45 },
    ],
    reverb: { size: 0.45, mix: 0.18, damp: 0.5 },
  },

  // --- fire -------------------------------------------------------------------------
  {
    id: 'fire', name: 'Fire', description: 'A crackling campfire: a soft roar with pops and snaps.', category: 'fire', group: 'effects', volume: 0.7, radius: 14, loop: true, stereo: true, length: 5, priority: 'normal', maxInstances: 6, variation: { pitch: 0.5, volume: 1, variants: 2 },
    layers: [
      { source: noise('brown'), filter: lp(400), wander: wander(0.8, 0.5), gain: 0.5 },
      { source: noise('pink'), filter: bp(2500, 0.5), wander: wander(1.5, 0.6), gain: 0.15 },
      { source: { type: 'crackle', rate: [10, 16], pitch: [1200, 5000], decay: [0.002, 0.01], size: [0.15, 1], cluster: 0.45 }, gain: 1.6 },
      { source: { type: 'crackle', rate: 2, pitch: [400, 1200], decay: [0.01, 0.03], size: [0.5, 1] }, gain: 0.9 },
      { source: noise('brown'), filter: lp(150), tremolo: { rate: 7, depth: 0.3 }, gain: 0.3 },
    ],
  },
  {
    id: 'torch', name: 'Torch', description: 'A torch flame fluttering in the air.', category: 'fire', volume: 0.55, radius: 10, loop: true, length: 3, maxInstances: 8, variation: { pitch: 1, volume: 1, variants: 2 },
    layers: [
      { source: noise('brown'), filter: lp(600), wander: wander(2, 0.5), gain: 0.7 },
      { source: noise('pink'), filter: bp(300, 1), tremolo: { rate: 11, depth: 0.5 }, gain: 0.4 },
      { source: { type: 'crackle', rate: 5, pitch: [2000, 5000], decay: [0.002, 0.008] }, gain: 1 },
    ],
  },
  {
    id: 'embers', name: 'Embers', description: 'Quiet ticking of glowing embers.', category: 'fire', volume: 0.4, radius: 8, loop: true, length: 4, variation: { pitch: 0.5, volume: 1, variants: 1 },
    layers: [
      { source: { type: 'crackle', rate: 6, pitch: [2500, 7000], decay: [0.001, 0.004], size: [0.1, 0.6] }, gain: 0.8 },
      { source: noise('pink'), filter: bp(4000, 0.7), gain: 0.06 },
    ],
  },
  {
    id: 'ignite', name: 'Ignite', description: 'A flame bursting alight: whoomp.', category: 'fire', volume: 0.65, radius: 25, length: 1, variation: { pitch: 1, volume: 1, variants: 3 },
    layers: [
      { source: noise('brown'), filter: lp(300, 0.707, { to: 1500, glide: 0.25 }), envelope: [[0, 0], [0.15, 1], [0.95, 0]], gain: 0.9 },
      { source: { type: 'tone', pitch: 60, to: 90 }, envelope: env(0.02, 0.5), gain: 0.3 },
      { start: 0.1, source: { type: 'crackle', rate: 40, pitch: [1500, 5000], decay: [0.002, 0.008] }, envelope: env(0.01, 0.6), gain: 0.4 },
    ],
  },
  {
    id: 'sparks', name: 'Sparks', description: 'Electric sparks crackling.', category: 'fire', volume: 0.5, radius: 15, loop: true, length: 2, variation: { pitch: 1, volume: 1, variants: 1 },
    layers: [
      { source: { type: 'crackle', rate: 25, pitch: [3000, 9000], decay: [0.0005, 0.002], size: [0.2, 1], cluster: 0.7 }, gain: 1 },
      { source: { type: 'tone', wave: 'saw', pitch: 100 }, filter: lp(1200), wander: wander(3, 0.9), gain: 0.06 },
    ],
  },

  // --- weather ----------------------------------------------------------------------
  {
    id: 'wind', name: 'Wind', description: 'Steady wind with slow gusts and a faint whistle.', category: 'weather', ...BED, volume: 0.6, radius: 60, length: 9,
    layers: [
      { source: noise('pink'), filter: bp(500, 0.9, { wander: wander(0.15, 1.3) }), wander: wander(0.12, 0.6), gain: 1 },
      { source: noise(), filter: bp(1400, 6, { wander: wander(0.25, 0.8) }), wander: wander(0.2, 0.8), gain: 0.25 },
      { source: noise('brown'), filter: lp(120), wander: wander(0.1, 0.5), gain: 0.3 },
    ],
  },
  {
    id: 'wind-strong', name: 'Strong wind', description: 'A gale: roaring gusts and howling.', category: 'weather', ...BED, volume: 0.65, radius: 60, length: 9,
    layers: [
      { source: noise('pink'), filter: bp(700, 0.7, { wander: wander(0.3, 1.5) }), wander: wander(0.3, 0.5), gain: 1 },
      { source: noise(), filter: bp(900, 10, { wander: wander(0.4, 1) }), wander: wander(0.25, 0.7), gain: 0.35 },
      { source: noise('brown'), filter: lp(250), wander: wander(0.2, 0.4), gain: 0.6 },
    ],
  },
  {
    id: 'wind-gust', name: 'Gust', description: 'One gust of wind rising and falling.', category: 'weather', group: 'ambience', volume: 0.5, radius: 40, length: 3, variation: { pitch: 2, volume: 2, variants: 4 },
    layers: [
      { source: noise('pink'), filter: bp(400, 1.2, { to: 1200, glide: 1.5 }), envelope: [[0, 0], [1.2, 1], [3, 0]], gain: 1 },
      { source: noise(), filter: bp(1800, 8), envelope: [[0, 0], [1.3, 1], [3, 0]], gain: 0.2 },
    ],
  },
  {
    id: 'breeze-bed', name: 'Light breeze', description: 'Soft moving air with a little rustle: the quiet outdoors.', category: 'weather', ...BED, volume: 0.5, radius: 60, length: 9,
    layers: [
      { source: noise('pink'), filter: [lp(900, 0.707, { wander: wander(0.1, 1) }), hp(150)], wander: wander(0.1, 0.6), gain: 1 },
      { source: { type: 'crackle', rate: [40, 80], pitch: [3000, 8000], decay: [0.0005, 0.002], size: [0.05, 0.4] }, wander: wander(0.2, 0.9), gain: 0.3 },
    ],
  },
  {
    id: 'rain-light', name: 'Rain', description: 'Steady rain: drops pattering on leaves and ground.', category: 'weather', ...BED, volume: 0.6, radius: 60, length: 7,
    layers: [
      { source: { type: 'crackle', rate: [60, 90], pitch: [1500, 6000], decay: [0.002, 0.008], size: [0.05, 0.8], cluster: 0.1 }, gain: 0.9 },
      { source: { type: 'bubbles', rate: 30, pitch: [1500, 4000], rise: 1.3, decay: [0.005, 0.015] }, gain: 0.4 },
      { source: noise('pink'), filter: [hp(1500), lp(9000)], gain: 0.35 },
    ],
  },
  {
    id: 'rain-heavy', name: 'Heavy rain', description: 'A downpour: dense hiss, splashes and a low roar.', category: 'weather', ...BED, volume: 0.65, radius: 60, length: 7,
    layers: [
      { source: noise(), filter: [lp(7000), hp(400)], wander: wander(0.2, 0.2), gain: 0.7 },
      { source: noise('pink'), filter: lp(1200), gain: 0.6 },
      { source: { type: 'crackle', rate: 400, pitch: [1000, 7000], decay: [0.001, 0.006], size: [0.05, 0.7], cluster: 0.1 }, gain: 0.7 },
      { source: { type: 'bubbles', rate: 120, pitch: [800, 3500], decay: [0.005, 0.02] }, gain: 0.4 },
      { source: noise('brown'), filter: lp(150), gain: 0.3 },
    ],
  },
  {
    id: 'thunder', name: 'Thunder', description: 'A thunderclap rolling away.', category: 'weather', group: 'ambience', volume: 0.85, radius: 5000, length: 6, priority: 'high', duck: true, maxInstances: 2, variation: { pitch: 2, volume: 2, variants: 3 },
    layers: [
      { source: noise(), filter: lp(5000, 0.707, { to: 1500 }), envelope: env(0.002, 0.25), gain: 0.6, drive: 0.4 },
      { source: noise('brown'), filter: lp(400, 0.707, { to: 120, glide: 5 }), envelope: [[0, 0], [0.08, 1], [0.6, 0.7], [1.5, 0.9], [3, 0.5], [6, 0]], wander: wander(3, 0.6), gain: 1, drive: 0.2 },
      { source: { type: 'tone', pitch: 40, to: 28 }, envelope: env(0.1, 3), gain: 0.5 },
    ],
    reverb: { size: 0.9, mix: 0.35, damp: 0.7 },
  },

  // --- water ------------------------------------------------------------------------
  {
    id: 'stream', name: 'Stream', description: 'A babbling brook.', category: 'water', ...BED, volume: 0.6, radius: 25, length: 7, maxInstances: 4,
    layers: [
      { source: { type: 'bubbles', rate: 220, pitch: [400, 2500], rise: [1.1, 1.6], decay: [0.01, 0.05], size: [0.1, 1] }, gain: 1 },
      { source: { type: 'bubbles', rate: 60, pitch: [200, 700], rise: 1.3, decay: [0.03, 0.08] }, gain: 0.5 },
      { source: noise('pink'), filter: bp(900, 0.5), wander: wander(0.3, 0.5), gain: 0.35 },
    ],
  },
  {
    id: 'waterfall', name: 'Waterfall', description: 'A roaring fall of water.', category: 'water', ...BED, volume: 0.75, radius: 60, length: 7, maxInstances: 3,
    layers: [
      { source: noise('pink'), filter: [lp(3500), hp(120)], wander: wander(0.3, 0.15), gain: 1 },
      { source: noise(), filter: [hp(3000), lp(10000)], gain: 0.3 },
      { source: noise('brown'), filter: lp(200), gain: 0.6 },
      { source: { type: 'bubbles', rate: 400, pitch: [300, 1800], decay: [0.005, 0.02] }, gain: 0.35 },
    ],
  },
  {
    id: 'shore', name: 'Shore', description: 'Waves washing in on a beach and drawing back.', category: 'water', ...BED, volume: 0.6, radius: 60, length: 8,
    layers: [
      { source: noise('pink'), filter: lp(700, 0.707, { wander: wander(0.14, 1.2) }), envelope: [[0, 0.2], [2.5, 1], [4, 0.6], [8, 0.2]], gain: 1 },
      { source: noise(), filter: bp(2500, 0.5), envelope: [[0, 0.05], [2.8, 1], [4.5, 0.3], [8, 0.05]], gain: 0.4 },
      { source: { type: 'bubbles', rate: 150, pitch: [1500, 5000], decay: [0.003, 0.01] }, envelope: [[0, 0.05], [3, 1], [5, 0.2], [8, 0.05]], gain: 0.3 },
    ],
  },
  {
    id: 'lapping', name: 'Lapping water', description: 'Small waves at the water’s edge.', category: 'water', ...BED, volume: 0.55, radius: 20, length: 5, maxInstances: 2,
    layers: [
      { source: { type: 'bubbles', rate: 50, pitch: [300, 1200], decay: [0.02, 0.06] }, envelope: [[0, 0.3], [1, 1], [2.2, 0.3], [3.4, 0.9], [5, 0.3]], gain: 0.8 },
      { source: noise('pink'), filter: bp(600, 0.7), envelope: [[0, 0.2], [1.1, 1], [2.3, 0.2], [3.5, 0.8], [5, 0.2]], gain: 0.5 },
    ],
  },
  {
    id: 'fountain', name: 'Fountain', description: 'Water splashing into a basin.', category: 'water', ...BED, volume: 0.6, radius: 22, length: 5, maxInstances: 4,
    layers: [
      { source: { type: 'bubbles', rate: 300, pitch: [600, 3500], decay: [0.005, 0.025] }, gain: 0.9 },
      { source: noise(), filter: bp(2500, 0.4), wander: wander(0.5, 0.3), gain: 0.4 },
      { source: { type: 'crackle', rate: 80, pitch: [1500, 5000], decay: [0.002, 0.006] }, gain: 0.35 },
    ],
  },
  {
    id: 'bubbling', name: 'Bubbling', description: 'Slow bubbles rising in water or a pot.', category: 'water', ...BED, volume: 0.5, radius: 12, length: 4, maxInstances: 4,
    layers: [{ source: { type: 'bubbles', rate: 8, pitch: [200, 600], rise: [1.3, 2], decay: [0.03, 0.08], size: [0.4, 1] }, gain: 1 }],
  },
  {
    id: 'drip', name: 'Drip', description: 'A water drop falling in a cave.', category: 'water', group: 'ambience', volume: 0.5, radius: 30, length: 1.6, variation: { pitch: 2, volume: 2, variants: 5 },
    layers: [{ source: { type: 'tone', pitch: [900, 1600], to: [1500, 2600], glide: 0.03 }, envelope: env(0.0005, 0.06), gain: 0.7 }],
    reverb: { size: 0.85, mix: 0.45, damp: 0.3 },
  },
  {
    id: 'steam', name: 'Steam', description: 'Hissing steam.', category: 'water', volume: 0.45, radius: 15, loop: true, length: 3, variation: { pitch: 1, volume: 1, variants: 1 },
    layers: [{ source: noise(), filter: [hp(2000), bp(5000, 0.5)], wander: wander(1, 0.2), gain: 1 }],
  },

  // --- nature -----------------------------------------------------------------------
  {
    id: 'birds', name: 'Birds', description: 'Several birds singing near and far (a looping bed).', category: 'nature', ...BED, volume: 0.45, radius: 40, length: 10,
    layers: [
      { source: { type: 'birds', rate: 0.9, pitch: [2400, 5200] }, filter: hp(1500), gain: 1, pan: 0.3 },
      // Farther birds: lower, duller, quieter.
      { source: { type: 'birds', rate: 0.6, pitch: [1800, 3600] }, filter: [hp(1200), lp(4500)], gain: 0.35, pan: -0.4 },
    ],
    reverb: { size: 0.6, mix: 0.2, damp: 0.6 },
  },
  {
    id: 'bird-call', name: 'Bird call', description: 'One bird singing a short phrase.', category: 'nature', group: 'ambience', volume: 0.45, radius: 50, length: 0.85, variation: { pitch: 2, volume: 1.5, variants: 6 },
    layers: [{ source: { type: 'birds', calls: 1, pitch: [2600, 5000], notes: [3, 6], note: [0.05, 0.11] }, filter: hp(1500), gain: 1 }],
  },
  {
    id: 'bird-trill', name: 'Bird trill', description: 'A fast run of repeated notes.', category: 'nature', group: 'ambience', volume: 0.4, radius: 50, length: 1.4, variation: { pitch: 2, volume: 1.5, variants: 5 },
    layers: [{ source: { type: 'birds', calls: 1, shapes: ['trill'], pitch: [3200, 4600], notes: [4, 7], note: [0.05, 0.08] }, filter: hp(1800), gain: 1 }],
  },
  {
    id: 'owl', name: 'Owl', description: 'A distant owl: two soft, breathy hoots.', category: 'nature', group: 'ambience', volume: 0.4, radius: 80, length: 2, variation: { pitch: 1, volume: 2, variants: 3 },
    layers: [
      // A hollow "hoo": a near-pure tone that swells up into pitch, with a little breath.
      { length: 0.5, source: { type: 'tone', pitch: [340, 380], to: [385, 425], glide: 0.12, harmonics: [0.18, 0.05], vibrato: { rate: 6, depth: 0.12 } }, filter: { type: 'formant', vowel: 'u', cutoff: 1250 }, envelope: [[0, 0], [0.08, 1], [0.3, 0.85], [0.5, 0]], gain: 1, repeat: { count: 2, every: 0.6, gain: 0.85, pitch: 0.97 } },
      { length: 0.5, source: noise('pink'), filter: [bp(420, 3), lp(1200)], envelope: [[0, 0], [0.06, 1], [0.5, 0]], gain: 0.22, repeat: { count: 2, every: 0.6, gain: 0.85, pitch: 1 } },
    ],
    reverb: { size: 0.7, mix: 0.3, damp: 0.6 },
  },
  {
    id: 'gull', name: 'Gull', description: 'A seagull crying: a harsh, nasal "kee-ow" again and again.', category: 'nature', group: 'ambience', volume: 0.35, radius: 80, length: 1.5, variation: { pitch: 2, volume: 2, variants: 3 },
    layers: [
      // A raspy voice: rich in harmonics, shaped by a small creature's "e" to "a" resonances, rising then falling.
      // Two slightly detuned voices beating against each other (a bird's two-sided syrinx), driven hard: the rasp.
      { length: 0.36, source: { type: 'tone', wave: 'saw', pitch: [1050, 1250], to: [700, 820], glide: 0.32, vibrato: { rate: 11, depth: 0.8 }, detune: 45 }, filter: { type: 'formant', vowel: 'e', toVowel: 'a', cutoff: 2800 }, tremolo: { rate: 47, depth: 0.6, shape: 'square' }, envelope: [[0, 0], [0.03, 1], [0.12, 0.9], [0.36, 0]], drive: 0.6, gain: 1, repeat: { count: 3, every: 0.36, gain: 0.85, pitch: 0.98 } },
      { length: 0.36, source: noise(), filter: { type: 'formant', vowel: 'e', toVowel: 'a', cutoff: 2800 }, tremolo: { rate: 47, depth: 0.6, shape: 'square' }, envelope: [[0, 0], [0.03, 1], [0.36, 0]], gain: 0.4, repeat: { count: 3, every: 0.36, gain: 0.85, pitch: 1 } },
    ],
  },
  {
    id: 'crickets', name: 'Crickets', description: 'Crickets chirping on a warm night.', category: 'nature', ...BED, volume: 0.4, radius: 30, length: 7,
    layers: [
      { source: { type: 'tone', pitch: [4300, 4700] }, tremolo: { rate: 30, depth: 1, shape: 'square' }, wander: wander(0.6, 0.95), pan: 0.5, gain: 0.4 },
      { source: { type: 'tone', pitch: [3800, 4200] }, tremolo: { rate: 24, depth: 1, shape: 'square' }, wander: wander(0.8, 1), pan: -0.5, gain: 0.3 },
      { source: { type: 'tone', pitch: [5000, 5400] }, tremolo: { rate: 36, depth: 1, shape: 'square' }, wander: wander(0.5, 1), gain: 0.15 },
    ],
  },
  {
    id: 'cricket-chirp', name: 'Cricket', description: 'One cricket nearby.', category: 'nature', group: 'ambience', volume: 0.3, radius: 20, length: 0.7, variation: { pitch: 1, volume: 2, variants: 3 },
    layers: [{ length: 0.15, source: { type: 'tone', pitch: [4300, 4800] }, tremolo: { rate: 30, depth: 1, shape: 'square' }, envelope: env(0.005, 0.05, 0.1), gain: 0.7, repeat: { count: 2, every: 0.25, gain: 1, pitch: 1 } }],
  },
  {
    id: 'insects-bed', name: 'Insects', description: 'A faint summer hum of insects.', category: 'nature', ...BED, volume: 0.3, radius: 30, length: 7,
    layers: [
      { source: { type: 'tone', pitch: 4800 }, tremolo: { rate: 45, depth: 0.6 }, wander: wander(0.3, 0.8), gain: 0.2 },
      { source: noise(), filter: bp(5500, 4, { wander: wander(0.2, 0.5) }), wander: wander(0.2, 0.8), gain: 0.3 },
    ],
  },
  {
    id: 'leaves-bed', name: 'Leaves', description: 'Leaves rustling in the treetops.', category: 'nature', ...BED, volume: 0.45, radius: 40, length: 9,
    layers: [
      { source: noise(), filter: bp(3500, 0.7, { wander: wander(0.3, 1) }), wander: wander(0.25, 0.8), gain: 0.5 },
      { source: { type: 'crackle', rate: 120, pitch: [2500, 8000], decay: [0.0005, 0.0015], size: [0.05, 0.5], cluster: 0.6 }, wander: wander(0.3, 0.9), gain: 0.5 },
      { source: noise('pink'), filter: lp(600), wander: wander(0.1, 0.5), gain: 0.4 },
    ],
  },
  {
    id: 'twig', name: 'Twig', description: 'A twig snapping underfoot somewhere.', category: 'nature', group: 'ambience', volume: 0.4, radius: 25, length: 0.3, variation: { pitch: 2, volume: 2, variants: 4 },
    layers: [
      { length: 0.12, source: { type: 'crackle', rate: 60, pitch: [1500, 4000], decay: [0.002, 0.006], cluster: 0.8 }, envelope: env(0.001, 0.08), gain: 0.8 },
      { source: { type: 'modal', material: 'wood', pitch: [700, 900], hardness: 0.8, ring: 0.3 }, gain: 0.4 },
    ],
  },
  {
    id: 'cave-tone', name: 'Cave air', description: 'The deep hush of a cave, with far-off water.', category: 'nature', ...BED, volume: 0.55, radius: 60, length: 9,
    layers: [
      { source: noise('brown'), filter: lp(180), wander: wander(0.1, 0.3), gain: 1 },
      { source: noise('pink'), filter: bp(400, 2, { wander: wander(0.08, 1) }), gain: 0.25 },
      { source: { type: 'bubbles', rate: 3, pitch: [400, 1200], decay: [0.02, 0.06] }, gain: 0.2 },
    ],
    reverb: { size: 0.95, mix: 0.5, damp: 0.4 },
  },
  {
    id: 'rock-settle', name: 'Rocks settling', description: 'Pebbles trickling down somewhere in a cave.', category: 'nature', group: 'ambience', volume: 0.4, radius: 40, length: 1.4, variation: { pitch: 2, volume: 2, variants: 3 },
    layers: [
      { source: { type: 'crackle', rate: 30, pitch: [600, 2500], decay: [0.005, 0.02] }, envelope: env(0.05, 0.8), gain: 0.7 },
      { start: 0.3, source: { type: 'modal', material: 'stone', pitch: 200, hardness: 0.5 }, gain: 0.4 },
    ],
    reverb: { size: 0.9, mix: 0.5, damp: 0.4 },
  },
  {
    id: 'room-tone', name: 'Room tone', description: 'The near-silence of an indoor room.', category: 'nature', ...BED, volume: 0.35, radius: 30, length: 6,
    layers: [
      { source: noise('brown'), filter: lp(250), gain: 0.7 },
      { source: noise('pink'), filter: bp(120, 2), gain: 0.3 },
    ],
  },

  // --- magic ------------------------------------------------------------------------
  {
    id: 'sparkle', name: 'Sparkle', description: 'Twinkling magic.', category: 'magic', volume: 0.5, radius: 25, length: 1.3, variation: { pitch: 1, volume: 1, variants: 4 },
    layers: [
      { length: 0.4, source: { type: 'tone', pitch: [2000, 3600], fm: { ratio: 3.5, index: 0.8, to: 0 } }, envelope: env(0.001, 0.3), gain: 0.85, repeat: { count: 6, every: [0.06, 0.12], gain: 0.85, pitch: 1.06 } },
      { source: noise(), filter: hp(6000), envelope: env(0.2, 0.6), gain: 0.06 },
    ],
    reverb: { size: 0.6, mix: 0.35, damp: 0.3 },
  },
  {
    id: 'heal', name: 'Heal', description: 'A warm rising chord with shimmer.', category: 'magic', volume: 0.5, radius: 25, length: 1.8, variation: { pitch: 0.5, volume: 1, variants: 1 },
    layers: [
      { source: { type: 'tone', pitch: 523, harmonics: [0.3, 0.1], detune: 10 }, envelope: env(0.25, 0.9, 0.3), gain: 0.4 },
      { start: 0.08, source: { type: 'tone', pitch: 659, harmonics: [0.3, 0.1], detune: 10 }, envelope: env(0.25, 0.9, 0.3), gain: 0.35 },
      { start: 0.16, source: { type: 'tone', pitch: 784, harmonics: [0.3, 0.1], detune: 10 }, envelope: env(0.25, 0.9, 0.3), gain: 0.3 },
      { source: { type: 'tone', pitch: 2093, fm: { ratio: 2, index: 1 }, vibrato: { rate: 6, depth: 0.2 } }, envelope: env(0.4, 0.8), gain: 0.12 },
      { source: noise(), filter: bp(1500, 3, { to: 6000 }), envelope: env(0.5, 0.6), gain: 0.15 },
    ],
    reverb: { size: 0.7, mix: 0.35, damp: 0.4 },
  },
  {
    id: 'portal', name: 'Portal', description: 'A deep, swirling magical hum.', category: 'magic', volume: 0.55, radius: 25, loop: true, stereo: true, length: 6, maxInstances: 3, variation: { pitch: 0, volume: 0, variants: 1 },
    layers: [
      { source: { type: 'tone', wave: 'saw', pitch: 55, detune: 15 }, filter: lp(400, 4, { wander: wander(0.3, 1.5) }), gain: 0.6 },
      { source: { type: 'tone', pitch: 110, vibrato: { rate: 0.5, depth: 0.3 } }, gain: 0.4 },
      { source: noise('pink'), filter: bp(800, 6, { wander: wander(0.6, 2) }), gain: 0.5 },
      { source: { type: 'crackle', rate: 6, pitch: [3000, 8000], decay: [0.005, 0.02] }, gain: 0.25 },
    ],
    reverb: { size: 0.7, mix: 0.3, damp: 0.4 },
  },
  {
    id: 'cast', name: 'Cast', description: 'A spell leaving the hand: a rising whoosh with a ring.', category: 'magic', volume: 0.55, radius: 30, length: 0.9, variation: { pitch: 1, volume: 1, variants: 3 },
    layers: [
      { source: noise('pink'), filter: bp(600, 2, { to: 3000 }), envelope: [[0, 0], [0.25, 1], [0.85, 0]], gain: 0.7 },
      { source: { type: 'tone', pitch: 880, to: 1760, glide: 0.3, fm: { ratio: 1.5, index: 3, to: 0 } }, envelope: env(0.02, 0.5), gain: 0.35 },
    ],
    reverb: { size: 0.5, mix: 0.3, damp: 0.4 },
  },
  {
    id: 'firework', name: 'Firework', description: 'A whistling rocket bursting with crackles.', category: 'magic', volume: 0.7, radius: 200, length: 3.4, priority: 'high', variation: { pitch: 2, volume: 1, variants: 3 },
    layers: [
      { length: 1, source: { type: 'tone', pitch: 900, to: 2600, glide: 0.95 }, envelope: [[0, 0], [0.2, 0.6], [0.95, 0.4], [1, 0]], gain: 0.25 },
      { length: 1, source: noise(), filter: bp(2000, 2), envelope: [[0, 0], [0.9, 0.5], [1, 0]], gain: 0.2 },
      { start: 1, source: noise('brown'), filter: lp(1500, 0.707, { to: 150 }), envelope: env(0.001, 1), gain: 1, drive: 0.4 },
      { start: 1.05, source: { type: 'crackle', rate: [60, 120], pitch: [2000, 7000], decay: [0.001, 0.004], cluster: 0.4 }, envelope: env(0.1, 1.8), gain: 0.6 },
    ],
    reverb: { size: 0.8, mix: 0.3, damp: 0.5 },
  },

  // --- interface --------------------------------------------------------------------
  {
    id: 'ui-click', name: 'Click', description: 'A crisp interface click.', ...UI, length: 0.07,
    layers: [
      { source: { type: 'tone', pitch: 1800, to: 1200, glide: 0.02 }, envelope: env(0.0005, 0.03), gain: 0.6 },
      { source: noise(), filter: bp(4000), envelope: env(0.0003, 0.008), gain: 0.3 },
    ],
  },
  {
    id: 'ui-hover', name: 'Hover', description: 'A faint tick when pointing at a button.', ...UI, volume: 0.25, length: 0.05,
    layers: [{ source: { type: 'tone', pitch: 2400 }, envelope: env(0.002, 0.025), gain: 0.4 }],
  },
  {
    id: 'ui-confirm', name: 'Confirm', description: 'Two rising notes: yes.', ...UI, length: 0.32,
    layers: [
      { length: 0.09, source: { type: 'tone', wave: 'triangle', pitch: 880 }, envelope: env(0.002, 0.08), gain: 0.5 },
      { start: 0.08, source: { type: 'tone', wave: 'triangle', pitch: 1318 }, envelope: env(0.002, 0.2), gain: 0.5 },
    ],
  },
  {
    id: 'ui-cancel', name: 'Cancel', description: 'Two falling notes: back.', ...UI, length: 0.26,
    layers: [
      { length: 0.08, source: { type: 'tone', wave: 'triangle', pitch: 660 }, envelope: env(0.002, 0.07), gain: 0.5 },
      { start: 0.08, source: { type: 'tone', wave: 'triangle', pitch: 494 }, envelope: env(0.002, 0.15), gain: 0.5 },
    ],
  },
  {
    id: 'ui-error', name: 'Error', description: 'A low double buzz: not allowed.', ...UI, length: 0.38,
    layers: [
      { length: 0.16, source: { type: 'tone', wave: 'square', pitch: 220 }, filter: lp(1800), envelope: env(0.002, 0.1, 0.06), gain: 0.3, repeat: { count: 2, every: 0.17, gain: 1, pitch: 1 } },
      { length: 0.16, source: { type: 'tone', wave: 'square', pitch: 233 }, filter: lp(1800), envelope: env(0.002, 0.1, 0.06), gain: 0.3, repeat: { count: 2, every: 0.17, gain: 1, pitch: 1 } },
    ],
  },

  // --- character --------------------------------------------------------------------
  {
    id: 'hurt', name: 'Hurt', description: 'Taking damage: a blow and a short pained grunt.', category: 'character', volume: 0.6, radius: 25, length: 0.45, priority: 'high', variation: { pitch: 1.5, volume: 1, variants: 4 },
    layers: [
      // The blow.
      { source: noise('pink'), filter: bp(1200, 0.8), envelope: env(0.0008, 0.045), gain: 0.6 },
      { source: { type: 'tone', pitch: 130, to: 60, glide: 0.1 }, envelope: env(0.001, 0.1), gain: 0.5 },
      // The grunt: a voice through "ah" to "oh" resonances, falling in pitch.
      { start: 0.015, source: { type: 'tone', wave: 'saw', pitch: [180, 230], to: [120, 150], glide: 0.25, vibrato: { rate: 18, depth: 0.4 } }, filter: { type: 'formant', vowel: 'a', toVowel: 'o', cutoff: [1000, 1150] }, envelope: env(0.012, 0.22, 0.04), gain: 0.85, drive: 0.25 },
      { start: 0.015, source: noise(), filter: { type: 'formant', vowel: 'a', cutoff: 1100 }, envelope: env(0.01, 0.15), gain: 0.25 },
    ],
  },
  {
    id: 'defeat', name: 'Defeat', description: 'A sad falling phrase: game over.', category: 'character', volume: 0.6, radius: 5000, length: 2.4, priority: 'high', duck: true, variation: { pitch: 0, volume: 0, variants: 1 },
    layers: [
      { length: 0.3, source: { type: 'tone', wave: 'triangle', pitch: 784 }, envelope: env(0.004, 0.35), gain: 0.5, repeat: { count: 4, every: 0.28, gain: 0.95, pitch: 0.8409 } },
      { start: 1.12, source: { type: 'tone', pitch: 196, to: 147, vibrato: { rate: 5, depth: 0.3 } }, envelope: env(0.05, 1), gain: 0.5 },
    ],
    reverb: { size: 0.6, mix: 0.3, damp: 0.5 },
  },
  {
    id: 'level-complete', name: 'Level complete', description: 'A bright little fanfare.', category: 'character', volume: 0.6, radius: 5000, length: 2.4, priority: 'high', duck: true, variation: { pitch: 0, volume: 0, variants: 1 },
    layers: [
      { length: 0.14, source: { type: 'tone', wave: 'square', pitch: 523 }, filter: lp(5000), envelope: env(0.003, 0.12), gain: 0.5 },
      { start: 0.14, length: 0.14, source: { type: 'tone', wave: 'square', pitch: 659 }, filter: lp(5000), envelope: env(0.003, 0.12), gain: 0.5 },
      { start: 0.28, length: 0.14, source: { type: 'tone', wave: 'square', pitch: 784 }, filter: lp(5000), envelope: env(0.003, 0.12), gain: 0.5 },
      { start: 0.42, source: { type: 'tone', wave: 'square', pitch: 1047, vibrato: { rate: 6, depth: 0.2 } }, filter: lp(5000), envelope: env(0.005, 1, 0.3), gain: 0.3 },
      { start: 0.42, source: { type: 'tone', wave: 'triangle', pitch: 659 }, envelope: env(0.005, 1, 0.3), gain: 0.3 },
      { start: 0.42, source: { type: 'tone', wave: 'triangle', pitch: 784 }, envelope: env(0.005, 1, 0.3), gain: 0.25 },
      { start: 0.42, source: { type: 'modal', material: 'bell', pitch: 1047, ring: 0.6, hardness: 0.7 }, gain: 0.3 },
    ],
    reverb: { size: 0.6, mix: 0.25, damp: 0.4 },
  },
]

export const BUILTIN_SOUND_IDS = BUILTIN_SOUNDS.map((s) => s.id)

const parsed = new Map<string, SoundDoc>()

/** A built-in sound as a parsed document (id without `builtin:`). */
export function builtinSound(id: string): SoundDoc | null {
  const cached = parsed.get(id)
  if (cached) return cached
  const source = BUILTIN_SOUNDS.find((s) => s.id === id)
  if (!source) return null
  const { id: _id, ...fields } = source
  const doc = SoundDocSchema.parse(fields)
  parsed.set(id, doc)
  return doc
}

/** A built-in as file contents for copying into a project ("Make my own from this…"). */
export function builtinSoundSource(id: string): Record<string, unknown> | null {
  const source = BUILTIN_SOUNDS.find((s) => s.id === id)
  if (!source) return null
  const { id: _id, ...fields } = source
  return { format: 'foliage.sound', version: 1, ...fields }
}

export interface SoundInfo {
  id: string
  ref: string
  name: string
  category: SoundCategory
  description: string
  loop: boolean
}

export function builtinSoundInfos(): SoundInfo[] {
  return BUILTIN_SOUNDS.map((s) => ({ id: s.id, ref: `builtin:${s.id}`, name: s.name ?? s.id, category: (s.category ?? 'other') as SoundCategory, description: s.description ?? '', loop: s.loop ?? false }))
}

/** Category names as the interface shows them, in picker order. */
export const SOUND_CATEGORY_LABELS: Record<SoundCategory, string> = {
  footsteps: 'Footsteps',
  movement: 'Movement',
  impacts: 'Hits and explosions',
  pickups: 'Pickups',
  world: 'Doors and things',
  fire: 'Fire',
  weather: 'Weather',
  water: 'Water',
  nature: 'Nature',
  magic: 'Magic',
  interface: 'Interface',
  character: 'Character',
  other: 'Other',
}

// --- sounds things carry ------------------------------------------------------------------

/**
 * The sound each built-in effect brings (scenes with automatic sound); missing: silent. A copy of a
 * built-in carries it in its own `sound` field (effects/library.ts `builtinEffectSource`), so it keeps
 * it once it is the project's own. The first 26 built-ins keep what they had (footstep-dust,
 * dust-puff, fireflies, falling-leaves, pollen, snow-puff, smoke-column and chimney-smoke stay
 * silent: games made with them sound as they did). Ambient and background effects stay silent, and
 * so do the movement puffs the character controllers play next to their own jump and land sounds.
 * A behavior that plays its own sound with an effect carrying the same one is heard once
 * (runtime/sound/system.ts `effectSpawned`).
 */
export const EFFECT_SOUNDS: Record<string, string> = {
  // fire
  campfire: 'builtin:fire',
  torch: 'builtin:torch',
  embers: 'builtin:embers',
  sparks: 'builtin:sparks',
  explosion: 'builtin:explosion',
  'explosion-small': 'builtin:explosion',
  'explosion-big': 'builtin:explosion',
  'mushroom-cloud': 'builtin:explosion',
  fireball: 'builtin:torch',
  brazier: 'builtin:fire',
  burning: 'builtin:fire',
  // smoke
  steam: 'builtin:steam',
  'smoke-bomb': 'builtin:pop',
  'poison-cloud': 'builtin:bubbling',
  // water
  'water-splash': 'builtin:splash',
  'waterfall-mist': 'builtin:waterfall',
  fountain: 'builtin:fountain',
  bubbles: 'builtin:bubbling',
  'rain-cloud': 'builtin:rain-light',
  'sea-spray': 'builtin:shore',
  // magic
  'magic-sparkle': 'builtin:sparkle',
  heal: 'builtin:heal',
  portal: 'builtin:portal',
  firework: 'builtin:firework',
  confetti: 'builtin:pop',
  lightning: 'builtin:thunder',
  laser: 'builtin:cast',
  'buff-aura': 'builtin:power-up',
  'summon-circle': 'builtin:portal',
  'teleport-out': 'builtin:cast',
  'teleport-in': 'builtin:sparkle',
  'phoenix-rebirth': 'builtin:ignite',
  // impacts
  'hit-spark': 'builtin:hit-metal',
  'muzzle-flash': 'builtin:shot',
  impact: 'builtin:thud',
  hit: 'builtin:hit',
  hurt: 'builtin:hurt',
  'defeat-puff': 'builtin:pop',
  'crit-hit': 'builtin:hit',
  slash: 'builtin:swing',
  'shield-block': 'builtin:hit-metal',
  'bullet-impact': 'builtin:hit-metal',
  'electric-hit': 'builtin:sparks',
  // movement
  dash: 'builtin:whoosh',
  'skid-sparks': 'builtin:sparks',
  // rewards
  'coin-pickup': 'builtin:coin',
  'level-up': 'builtin:level-complete',
  'power-up': 'builtin:power-up',
  'star-burst': 'builtin:sparkle',
  'heart-pickup': 'builtin:pickup',
}

export const SURFACES = ['grass', 'dirt', 'stone', 'wood', 'sand', 'snow', 'water', 'metal'] as const
export type Surface = (typeof SURFACES)[number]

// Short words match whole words only ("builtin" is not tin, "catalog" not a log).
const SURFACE_WORDS: [RegExp, Surface][] = [
  [/water|puddle|river|lake|sea|ocean|wet-?cob/, 'water'],
  [/snow|ice|frost/, 'snow'],
  [/sand|beach|desert|dune/, 'sand'],
  [/metal|steel|iron|grate|rust|copper|brass|tin/, 'metal'],
  [/wood|plank|board|timber|logs?|bark|deck|crate|barrel/, 'wood'],
  [/stone|rock|cobble|brick|tiles?|marble|concrete|granite|slate|cliff|pebble|gravel|asphalt|paving|pavement/, 'stone'],
  [/grass|moss|meadow|lawn|leaf|leaves|fern|clover|forest|turf/, 'grass'],
  [/dirt|mud|soil|earth|path|trail|road|ground|clay|dust/, 'dirt'],
]

/** A surface from a name (terrain layer, material, tag); null when the name says nothing. */
export function surfaceFromName(name: string | null | undefined): Surface | null {
  if (!name) return null
  const text = name.toLowerCase().replace(/^builtin:/, '').replace(/[-_/.]+/g, ' ')
  for (const [pattern, surface] of SURFACE_WORDS) if (pattern.test(text)) return surface
  return null
}

export function footstepSound(surface: Surface): string {
  return `builtin:footstep-${surface}`
}
