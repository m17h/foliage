/** The recorded guitar and the amp it plays through, and the sliders of ready instruments. */
import { beforeAll, describe, expect, it } from 'vitest'
import { AMP_MODELS, CABINETS, cabinetResponse, GuitarAmp, type AmpSettings } from './engine/dsp/amp'
import { compileSong } from './compile'
import { touchOf } from './engine/music/instruments/fretted'
import { getPreset, turnKnobs } from './engine/presets/index'
import { instrumentList, validateSong, type SongDoc } from './format'
import { provideRecording, recordedZones } from './recorded'
import { renderSong } from './render'

const RATE = 48000
const settings = (model: AmpSettings['model'], drive = 5): AmpSettings => ({ model, drive, bass: 5, mid: 5, treble: 5, presence: 5 })
const sine = (hz: number, level: number, seconds = 0.5): Float32Array => Float32Array.from({ length: RATE * seconds }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE))
const level = (x: Float32Array, hz: number): number => {
  let [a, b] = [0, 0]
  const from = x.length >> 1
  for (let i = from; i < x.length; i++) {
    a += x[i]! * Math.sin((2 * Math.PI * hz * i) / RATE)
    b += x[i]! * Math.cos((2 * Math.PI * hz * i) / RATE)
  }
  return (2 * Math.hypot(a, b)) / (x.length - from)
}
const rms = (x: Float32Array, from = 0, to = x.length): number => Math.sqrt(x.subarray(Math.round(from), Math.round(to)).reduce((sum, v) => sum + v * v, 0) / (to - from))
const db = (x: number): number => 20 * Math.log10(x)
const harmonics = (x: Float32Array, hz: number): number => Math.hypot(...[2, 3, 4, 5, 6, 7].map((h) => level(x, hz * h))) / level(x, hz)

describe('the amp', () => {
  it('goes from clean to a wall: more harmonics with every model and with Drive', () => {
    const tone = sine(220, 0.1)
    const dirt = (model: AmpSettings['model'], drive?: number): number => harmonics(new GuitarAmp(settings(model, drive), RATE).runAll(tone), 220)
    expect(dirt('clean', 2)).toBeLessThan(0.12)
    expect(dirt('crunch')).toBeGreaterThan(dirt('clean', 2) * 2)
    expect(dirt('high-gain')).toBeGreaterThan(0.2)
    expect(dirt('crunch', 9)).toBeGreaterThan(dirt('crunch', 1))
  })

  it('keeps silence silent, stays finite and even in loudness when it is driven hard', () => {
    for (const model of AMP_MODELS) {
      expect(rms(new GuitarAmp(settings(model), RATE).runAll(new Float32Array(9600)))).toBeLessThan(1e-4)
      const [soft, hard] = [1, 10].map((drive) => rms(new GuitarAmp(settings(model, drive), RATE).runAll(sine(110, 0.2)), 12000))
      expect(Math.abs(db(hard! / soft!)), model).toBeLessThan(9)
      const wild = new GuitarAmp(settings(model, 10), RATE).runAll(Float32Array.from({ length: 9600 }, (_, i) => (i % 96 < 48 ? 4 : -4)))
      expect(wild.every((v) => Math.abs(v) < 20), model).toBe(true)
    }
  })

  it('does not fold high notes down: what is under them stays far below', () => {
    const hz = 5000
    const out = new GuitarAmp(settings('crunch', 7), RATE).runAll(sine(hz, 0.02, 2))
    // 5 kHz at 48 kHz: louder than a string is up there; folded harmonics land on 2 and 3 kHz.
    for (const alias of [2000, 3000]) expect(db(level(out, alias) / level(out, hz))).toBeLessThan(-65)
  })

  it('has cabinets that take the fizz away', () => {
    for (const kind of CABINETS) {
      if (kind === 'none') continue
      const h = cabinetResponse(kind, 5, RATE)
      const at = (hz: number): number => {
        let [a, b] = [0, 0]
        h.forEach((v, i) => {
          a += v * Math.cos((2 * Math.PI * hz * i) / RATE)
          b += v * Math.sin((2 * Math.PI * hz * i) / RATE)
        })
        return db(Math.hypot(a, b))
      }
      expect(at(2800) - at(9500), kind).toBeGreaterThan(15)
      expect(at(120) - at(40), kind).toBeGreaterThan(10)
    }
  })
})

const doc = (instrument: string, notes: string, more: Record<string, unknown> = {}): SongDoc => {
  const parsed = validateSong({ format: 'foliage.song', version: 1, name: 'Test', tempo: 120, loop: false, bars: 1, humanize: { timing: 0, velocity: 0 }, master: { normalize: 'none' }, tracks: [{ name: 'Guitar', instrument, parts: [{ kind: 'melody', notes }], ...more }] })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

describe('the guitar', () => {
  beforeAll(() => {
    // Strings made of a few partials that die away, at every pitch and take of the real set.
    const zones = recordedZones('electric-guitar')!
    const last = zones.reduce((a, b) => (b.at > a.at ? b : a))
    const audio = new Float32Array(last.at + last.length)
    zones.forEach((z, take) => {
      const w = (2 * Math.PI * 440 * 2 ** ((z.note! - 69) / 12)) / RATE
      for (let i = 0; i < Math.min(z.length, RATE * 1.5); i++) audio[z.at + i] = ((0.2 * Math.sin(i * w + take) + 0.1 * Math.sin(2 * i * w) + 0.05 * Math.sin(5 * i * w)) * Math.exp(-i / RATE)) / z.gain
    })
    provideRecording('electric-guitar', audio, null)
  })

  const track = (instrument: string, notes: string, more?: Record<string, unknown>) => {
    let found: { L: Float32Array; R: Float32Array } | undefined
    renderSong(doc(instrument, notes, more), { onTrack: (_name, audio) => { found = { L: audio.L.slice(), R: audio.R.slice() } } })
    return found!
  }

  it('reads how a note is played', () => {
    expect(touchOf('mute')).toEqual({ touch: 'mute', stroke: null })
    expect(touchOf('dead-up')).toEqual({ touch: 'dead', stroke: 'up' })
    expect(touchOf(undefined)).toEqual({ touch: 'open', stroke: null })
  })

  it('stops a string under the palm that would ring on', () => {
    const [open, mute] = ['E2:2:0.9', 'E2:2:0.9:mute'].map((notes) => track('clean-guitar', notes).L)
    const tail = (x: Float32Array): number => db(rms(x, RATE * 0.4, RATE * 0.8) / rms(x, 0, RATE * 0.1))
    expect(tail(mute!)).toBeLessThan(tail(open!) - 12)
  })

  it('plays doubled guitars twice: two sides that are not the same', () => {
    const wide = track('heavy-guitar', 'E2+B2+E3:2:0.9')
    let [both, l, r] = [0, 0, 0]
    wide.L.forEach((v, i) => { both += v * wide.R[i]!; l += v * v; r += wide.R[i]! ** 2 })
    expect(Math.abs(both / Math.sqrt(l * r))).toBeLessThan(0.7)
    expect(Math.abs(db(Math.sqrt(l / r)))).toBeLessThan(2)
    const one = track('lead-guitar', 'E4:0.5:0.9')
    expect(rms(one.L.map((v, i) => v - one.R[i]!), 0, RATE * 0.2)).toBeLessThan(0.001)
  })

  it('turns its sliders per track, and says when there is no such slider', () => {
    const [soft, hard] = [0, 10].map((drive) => track('crunch-guitar', 'E2:2:0.9', { knobs: { drive } }).L)
    expect(soft).not.toEqual(hard)
    expect(track('crunch-guitar', 'E2:2:0.9', { knobs: { drive: 5 } }).L).toEqual(track('crunch-guitar', 'E2:2:0.9').L)
    const wrong = validateSong({ ...doc('crunch-guitar', 'E2:2'), tracks: [{ name: 'Guitar', instrument: 'crunch-guitar', knobs: { fuzz: 3 }, parts: [{ kind: 'melody', notes: 'E2:2' }] }] })
    expect(wrong.ok && wrong.warnings.join()).toMatch(/no slider "?fuzz"?.*drive/)
    expect(compileSong(doc('crunch-guitar', 'E2:2')).spec.tracks[0]!.instrument).toBe('crunch-guitar')
  })
})

describe('sliders of ready instruments', () => {
  it('start where the instrument sounds as it does without them', () => {
    for (const { id, knobs } of instrumentList()) {
      if (!Object.keys(knobs).length) continue
      const at = turnKnobs(id, Object.fromEntries(Object.entries(knobs).map(([name, k]) => [name, k.value])))
      const numbers = (value: unknown): number[] => (typeof value === 'number' ? [Math.round(value * 100) / 100] : value && typeof value === 'object' ? Object.values(value).flatMap(numbers) : [])
      expect(numbers(at), id).toEqual(numbers(getPreset(id)!.spec))
      for (const k of Object.values(knobs)) expect(k.value >= k.min && k.value <= k.max, `${id} ${k.label}`).toBe(true)
    }
  })
})
