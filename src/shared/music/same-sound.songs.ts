/**
 * Songs that between them use every part of the music engine, for same-sound.test.ts: old plain
 * instruments, kits, guitars through amps, instruments written as code, buses that feed each other,
 * ducking, levels, moving pan, layers, an intro, a song that ends, and effects on the whole mix.
 */
import type { SongDocInput } from './format'

const CODE = `export function haze(audio, params) {
  const room = audio.room(1.4, { darken: 0.5 })
  const filter = new BiquadFilterNode(audio, { type: 'lowpass', frequency: 1800, Q: 3 })
  const drive = audio.createWaveShaper()
  drive.oversample = '4x'
  drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * params.drive))
  const echo = audio.createDelay(1)
  echo.delayTime.value = 0.31
  const again = audio.createGain()
  again.gain.value = 0.35
  filter.connect(drive).connect(audio.out)
  drive.connect(room).connect(audio.out)
  drive.connect(echo).connect(again).connect(echo)
  echo.connect(audio.createStereoPanner()).connect(audio.out)
  return (note) => {
    const osc = new OscillatorNode(audio, { type: 'sawtooth', frequency: note.hz })
    const wobble = new OscillatorNode(audio, { frequency: 5 })
    const depth = new GainNode(audio, { gain: 9 })
    wobble.connect(depth).connect(osc.detune)
    const env = new GainNode(audio, { gain: 0 })
    env.gain.setValueAtTime(0, note.time)
    env.gain.linearRampToValueAtTime(0.2 * note.velocity, note.time + 0.02)
    env.gain.setTargetAtTime(0, note.time + note.duration, 0.08)
    osc.connect(env).connect(filter)
    for (const node of [osc, wobble]) { node.start(note.time); node.stop(note.time + note.duration + 0.6) }
  }
}
export function ticks(audio) {
  const amp = audio.amp({ model: 'crunch', drive: 6 })
  const squeeze = new DynamicsCompressorNode(audio, { threshold: -30, ratio: 6 })
  amp.connect(squeeze).connect(audio.out)
  return (note) => {
    const source = audio.createBufferSource()
    source.buffer = audio.noise(note.piece === 'low' ? 'brown' : 'pink', 1, 2)
    source.playbackRate.value = 0.7
    const env = new GainNode(audio, { gain: 0.3 * note.velocity })
    env.gain.setTargetAtTime(0, note.time, 0.03)
    source.connect(env).connect(amp)
    source.start(note.time)
    source.stop(note.time + 0.3)
  }
}`

const code: NonNullable<SongDocInput['instruments']> = {
  haze: { type: 'code', code: CODE, play: 'haze', params: { drive: 3 } },
  ticks: { type: 'code', code: CODE, play: 'ticks', pieces: ['low', 'high'] },
}
const melody = (notes: string, more = {}) => ({ kind: 'melody' as const, notes, repeat: 'fill' as const, ...more })
const chords = (progression: string, more = {}) => ({ kind: 'chords' as const, progression, repeat: 'fill' as const, ...more })
const steps = (rows: Record<string, string>, more = {}) => ({ kind: 'steps' as const, rows, repeat: 'fill' as const, ...more })
const base = { format: 'foliage.song' as const, version: 1 as const, tempo: 132, key: 'A minor' }

export const SAME_SOUND_SONGS: Record<string, SongDocInput> = {
  /** Old presets, stock buses, levels per section, a moving pan. */
  plain: {
    ...base,
    name: 'Plain',
    swing: 0.3,
    sections: [{ name: 'calm', bars: 1 }, { name: 'storm', bars: 2 }],
    tracks: [
      { name: 'Tune', instrument: 'soft-pluck', gain: -2, pan: { base: 0, lfo: { rate: 0.7, depth: 0.8 } }, sends: { echo: -8, hall: -10 }, parts: [melody('A4:0.5:0.9 C5:0.5:0.5 E5:1:0.8 r:1 D5:1:0.7')] },
      { name: 'Keys', instrument: 'fm-electric-piano', levels: { calm: -7, storm: 1.5 }, pan: -0.35, sends: { room: -9 }, parts: [chords('Am7 Fmaj7', { style: 'strum' })] },
      { name: 'Low', instrument: 'round-synth-bass', gain: -3, effects: [{ type: 'drive', mode: 'tape', amount: 6 }], parts: [chords('Am F', { style: 'bass', octave: 2 })] },
      { name: 'Beat', instrument: 'lofi-kit', gain: -4, levels: { calm: -60 }, sends: { room: -14 }, parts: [steps({ kick: 'x..x..x.x..x..x.', snare: '....X.......X...' })] },
    ],
  },
  /** Everything ducks under a kick nobody hears; buses feed each other, one is a track's way out. */
  buses: {
    ...base,
    name: 'Buses',
    bars: 2,
    buses: {
      glue: { effects: [{ type: 'compressor', threshold: -22, ratio: 3 }, { type: 'duck', key: 'Kick', amount: 8 }], gain: -1, sends: { cave: -12 } },
      cave: { effects: [{ type: 'delay', time: '1/8d', feedback: 0.4, mix: 1 }, { type: 'reverb', preset: 'cave', decay: 1.1, mix: 0.6 }], gain: -4 },
    },
    tracks: [
      { name: 'Kick', instrument: 'standard-kit', mute: true, gain: 2, parts: [steps({ kick: 'x...x...x...x...' })] },
      { name: 'Pad', instrument: 'warm-analog-pad', out: 'glue', effects: [{ type: 'duck', key: 'Kick', amount: 14, release: 0.2 }, { type: 'chorus' }], parts: [chords('Am F', { style: 'pad' })] },
      { name: 'Stab', instrument: 'supersaw-lead', out: 'glue', gain: -6, pan: 0.4, sends: { cave: -6 }, parts: [chords('Am:2 G:2', { style: 'stab', rhythm: 'x..x..x.' })] },
      { name: 'Bass', instrument: 'round-synth-bass', effects: [{ type: 'duck', key: 'Pad', amount: 4 }], parts: [melody('A2:1 A2:0.5 G2:0.5 F2:2')] },
    ],
    master: { effects: [{ type: 'eq', bands: [{ type: 'highshelf', freq: 6000, gain: 2 }] }, { type: 'compressor', threshold: -14, ratio: 2 }, { type: 'reverb', preset: 'plate', decay: 0.6, mix: 0.1 }, { type: 'widener', width: 1.2 }, { type: 'limiter', ceiling: -3 }], loudness: -9 },
  },
  /** Instruments written as code, one with effects on top, with an intro before the loop. */
  code: {
    ...base,
    name: 'Code',
    sections: [{ name: 'intro', bars: 1 }, { name: 'loop', bars: 2 }],
    loopFrom: 'loop',
    instruments: code,
    tracks: [
      { name: 'Haze', instrument: 'haze', gain: -3, levels: { loop: -2 }, sends: { hall: -12 }, parts: [melody('A3+E4:2:0.8 F3+C4:2:0.6')] },
      { name: 'Haze through a filter', instrument: 'haze', gain: -9, effects: [{ type: 'filter', mode: 'highpass', freq: 500 }, { type: 'phaser' }], pan: 0.5, parts: [melody('E5:1 r:1 C5:2')] },
      { name: 'Ticks', instrument: 'ticks', parts: [steps({ low: 'x...x...x...x...', high: '..x...x...x.x.x.' })] },
    ],
  },
  /** Layers the game raises and lowers, mastered together. */
  layers: {
    ...base,
    name: 'Layers',
    bars: 2,
    layers: [{ name: 'fight' }, { name: 'late', on: false }],
    instruments: code,
    tracks: [
      { name: 'Bells', instrument: 'soft-pluck', sends: { hall: -6 }, parts: [melody('E5:1 C5:1 A4:2')] },
      { name: 'Drums', instrument: 'standard-kit', layer: 'fight', parts: [steps({ kick: 'x..x..x.', snare: '..x...x.', 'closed-hat': 'xxxxxxxx' })] },
      { name: 'Ticks', instrument: 'ticks', layer: 'late', effects: [{ type: 'duck', key: 'Drums' }], parts: [steps({ low: 'x.x.' })] },
    ],
  },
  /** Recorded guitars, one doubled, through amps; plays once and rings out. */
  guitars: {
    ...base,
    name: 'Guitars',
    loop: false,
    bars: 1,
    buses: { amp: { effects: [{ type: 'amp', model: 'high-gain', drive: 7 }] } },
    tracks: [
      { name: 'Wall', instrument: 'heavy-guitar', parts: [melody('A2+E3+A3:1:0.9 A2:0.5:0.7:mute A2:0.5:0.7:mute G2+D3+G3:2:0.9')] },
      { name: 'Clean', instrument: 'clean-guitar', out: 'amp', gain: -8, pan: { points: [[0, -1], [1, 1]] }, parts: [melody('E4:1:0.8 G4:1:0.6:slide A4:2:0.7:vibrato')] },
    ],
    master: { tone: 'as-is', normalize: 'peak', peak: -2 },
  },
}

/** Made-up sound in the place of a recording: strings that die away, with some noise. */
export function madeUpRecording(zones: readonly { at: number; length: number; note?: number }[]): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(zones.reduce((most, z) => Math.max(most, z.at + z.length), 0))
  const right = new Float32Array(left.length)
  let chance = 1
  for (const { at, length, note } of zones) {
    const w = (2 * Math.PI * 440 * 2 ** (((note ?? 62) - 69) / 12)) / 48000
    for (let i = 0; i < Math.min(length, 60_000); i++) {
      chance = (Math.imul(chance, 1103515245) + 12345) & 0x7fffffff
      left[at + i] = 0.5 * Math.exp(-i / 24000) * (0.6 * Math.sin(i * w) + 0.25 * Math.sin(3 * i * w) + 0.15 * (chance / 0x40000000 - 1))
      right[at + i] = 0.8 * left[at + i]!
    }
  }
  return { left, right }
}
