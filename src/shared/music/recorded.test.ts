/**
 * Recorded instruments: the audio in the app matches the list, notes sound at their pitch and go on
 * for as long as they are held, loops join without a click, and nothing breaks where the audio is
 * not loaded.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import list from './recorded.json'
import { compileSong } from './compile'
import { instrumentList, songRecordings, validateSong, type SongDoc, type SongDocInput } from './format'
import { readOggOpus } from './ogg'
import { provideRecording, recordingNames } from './recorded'
import { renderSong } from './render'

const FOLDER = join(__dirname, '../../renderer/src/music/recorded')
const sets = list as unknown as Record<string, { zones: { at: number; length: number; note?: number }[] }>

const doc = (change: Partial<SongDocInput>): SongDoc => {
  const r = validateSong({ format: 'foliage.song', version: 1, name: 'One long note', tempo: 120, tracks: [], ...change })
  if (!r.ok) throw new Error(r.error)
  return r.doc
}
/** A strip where every note is a sine at its own pitch. */
function sines(name: string): void {
  const { zones } = sets[name]!
  const audio = new Float32Array(Math.max(...zones.map((z) => z.at + z.length)) + 100)
  for (const z of zones) for (let i = 0; i < z.length; i++) audio[z.at + i] = 0.3 * Math.sin((2 * Math.PI * 440 * 2 ** ((z.note! - 69) / 12) * i) / 48000)
  provideRecording(name, audio, null)
}
/** How often the audio crosses zero upwards, per second. */
const pitchOf = (x: Float32Array): number => {
  let count = 0
  for (let i = 1; i < x.length; i++) if (x[i - 1]! < 0 && x[i]! >= 0) count++
  return (count * 48000) / x.length
}

describe('the recordings in the app', () => {
  it('are all there, nothing more, and as long as the list says', () => {
    expect(readdirSync(FOLDER).sort()).toEqual(recordingNames().map((n) => `${n}.ogg`).sort())
    for (const name of recordingNames()) {
      const { samples } = readOggOpus(new Uint8Array(readFileSync(join(FOLDER, `${name}.ogg`))))
      expect(samples, name).toBeGreaterThanOrEqual(Math.max(...sets[name]!.zones.map((z) => z.at + z.length)))
    }
    expect(existsSync(join(FOLDER, 'flute.ogg'))).toBe(true)
  })

  it('are only loaded for the instruments a song uses', () => {
    const names = songRecordings(doc({ tracks: [{ name: 'A', instrument: 'flute', parts: [] }, { name: 'B', instrument: 'round-synth-bass', parts: [] }] }))
    expect(names).toEqual(['flute'])
  })
})

describe('a recorded instrument', () => {
  const held = (instrument: string) => doc({ loop: false, tracks: [{ name: 'Tune', instrument, parts: [{ kind: 'melody', notes: 'A4:12' }] }] })

  it('plays a synthesized stand-in, and says so, where the audio is not loaded', () => {
    const { warnings, mix } = renderSong(held('oboe'))
    expect(warnings.join()).toContain('not loaded')
    expect(mix.L.some((v) => Math.abs(v) > 0.05)).toBe(true)
  })

  it('sounds at the written pitch and holds longer than the recording', () => {
    sines('flute')
    const { warnings, mix } = renderSong(held('flute'))
    expect(warnings.join()).not.toContain('not loaded')
    for (const second of [1, 3, 5]) {
      const part = mix.L.slice(second * 48000, (second + 0.5) * 48000)
      expect(Math.abs(pitchOf(part) - 440)).toBeLessThan(5)
      expect(Math.max(...part)).toBeGreaterThan(0.03)
    }
  })

  it('keeps the old imitations playable but out of the lists', () => {
    expect(instrumentList().some((i) => i.id === 'silken-harp')).toBe(false)
    expect(() => compileSong(doc({ tracks: [{ name: 'Harp', instrument: 'silken-harp', parts: [] }] }))).not.toThrow()
  })
})

it('a loop through filters, chorus and a compressor joins without a click', () => {
  const effects = [{ type: 'filter' as const, mode: 'lowpass' as const, freq: 900 }, { type: 'chorus' as const }, { type: 'compressor' as const, threshold: -30, ratio: 4 }]
  const { mix } = renderSong(doc({ loop: true, master: { effects }, tracks: [{ name: 'Pad', instrument: 'warm-analog-pad', effects, parts: [{ kind: 'chords', progression: 'Am F', style: 'pad' }] }] }))
  const x = mix.L
  const at = (i: number) => x[(i + x.length) % x.length]!
  const bend = (i: number) => Math.abs(at(i + 1) - 2 * at(i) + at(i - 1))
  let seam = 0
  let usual = 0
  for (let i = -8; i < 8; i++) seam = Math.max(seam, bend(i))
  for (let i = 100; i < 12000; i++) usual = Math.max(usual, bend(i), bend(-i))
  expect(seam).toBeLessThan(usual * 1.5)
})

it('a velocity of two numbers swells over the part', () => {
  const swell = doc({ tracks: [{ name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'A4:1 A4:1 A4:1 A4:1', velocity: [0.2, 1] }] }], humanize: { velocity: 0, timing: 0 } })
  const { mix } = renderSong(swell)
  const loud = (beat: number) => Math.max(...mix.L.slice(beat * 24000, (beat + 1) * 24000).map(Math.abs))
  expect(loud(3)).toBeGreaterThan(loud(0) * 1.8)
})
