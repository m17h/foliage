/** Recordings and the amp in instruments written as code. */
import { describe, expect, it } from 'vitest'
import { validateSong } from '../format'
import { songAudioKey } from '../rendered'
import { codeJobs, playHere, shelfOf } from './jobs'
import { HERE_OFFSET, loadHere, playCode, type CodeJob } from './play'
import { codeSounds, insideProject, SoundsNeeded, songSoundFiles, withSongSounds, type HandedSound } from './sounds'
import { recordedZones } from '../recorded'

const RATE = 48000
const hash = 'a'.repeat(24)

/** Stands in for the guitar: every note a sine of its own pitch; for the drums: a click. */
const guitar = ((): HandedSound => {
  const zones = recordedZones('electric-guitar')!
  const last = zones.reduce((a, b) => (b.at > a.at ? b : a))
  const left = new Int16Array(last.at + last.length)
  for (const z of zones) {
    const step = (2 * Math.PI * 440 * 2 ** ((z.note! - 69) / 12)) / RATE
    for (let i = 0; i < z.length; i++) left[z.at + i] = Math.sin(i * step) * 12000
  }
  return { left, right: null, scale: 1 / 32768 }
})()
const clank: HandedSound = { left: Int16Array.from({ length: RATE / 2 }, (_, i) => Math.sin((2 * Math.PI * 500 * i) / RATE) * 30000), right: null, scale: 1 / 32767 }
const shelf = shelfOf((id) => ({ 'electric-guitar': guitar, [`sounds/clank.wav#${hash}`]: clank })[id])

const job = (body: string, more: Partial<CodeJob> = {}): CodeJob => ({
  file: 'music/x.js', code: `export function x(audio) {\n${body}\n}`, play: 'x', track: 'X', params: {}, notes: [], sampleRate: RATE, seed: 1, samples: RATE, loops: false, ring: 0,
  sounds: { 'electric-guitar': 'electric-guitar', 'sounds/clank.wav': `sounds/clank.wav#${hash}` },
  song: { tempo: 120, beat: 0.5, bar: 2, beatsPerBar: 4, bars: 1, seconds: 1, key: '', transpose: 2, loop: false, intro: 0, sections: [] },
  ...more,
})
const play = (body: string, more?: Partial<CodeJob>) => playCode(job(body, more), loadHere, { lineOffset: HERE_OFFSET, shelf })
/** Hz, by counting how often a wave crosses zero. */
const pitch = (x: Float32Array, from: number, to: number): number => {
  const at: number[] = []
  for (let i = from + 1; i < to; i++) if (x[i - 1]! < 0 && x[i]! >= 0) at.push(i - x[i]! / (x[i]! - x[i - 1]!))
  return ((at.length - 1) * RATE) / (at.at(-1)! - at[0]!)
}
const rms = (x: Float32Array, from: number, to: number) => Math.sqrt(x.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from))
const LINE = 'const s = audio.sample'

describe('audio.sample', () => {
  it('plays the recording nearest to a note, in tune, and lets the code bend it', () => {
    for (const midi of [41, 52, 58.5, 71]) expect(pitch(play(`${LINE}('electric-guitar', { note: ${midi} }); s.connect(audio.out); s.start(0)`).L, 5000, 40000)).toBeCloseTo(440 * 2 ** ((midi - 69) / 12), 0)
    // A name follows the song's key, here two semitones up.
    expect(pitch(play(`${LINE}('electric-guitar', { note: 'A2' }); s.connect(audio.out); s.start(0)`).L, 5000, 40000)).toBeCloseTo(110 * 2 ** (2 / 12), 0)
    expect(pitch(play(`${LINE}('electric-guitar', { note: 57 }); s.detune.setValueAtTime(100, 0); s.connect(audio.out); s.start(0)`).L, 5000, 40000)).toBeCloseTo(220 * 2 ** (1 / 12), 0)
  })

  it('takes another take every time unless one is asked for, and a softer recording for a soft note', () => {
    const wants = (body: string) => {
      try {
        playCode(job(body), loadHere, { shelf, asking: true })
      } catch (error) {
        if (error instanceof SoundsNeeded) return error.needs
        throw error
      }
      return []
    }
    expect(wants(`for (let i = 0; i < 4; i++) audio.sample('electric-guitar', { note: 40 })`)).toHaveLength(4)
    expect(wants(`for (let i = 0; i < 4; i++) audio.sample('electric-guitar', { note: 40, take: 1 })`)).toHaveLength(1)
    const level = (velocity: number) => recordedZones('electric-guitar')!.find((z) => z.at === wants(`audio.sample('electric-guitar', { note: 40, velocity: ${velocity} })`)[0]!.from)!.level
    expect(level(0.3)).toBeLessThan(level(1))
  })

  it('asks for exactly what is played, and stops for sound that has not come', () => {
    const notes = [{ time: 0, duration: 0.2, midi: 45, velocity: 1, how: 'mute', piece: '' }]
    const body = `return (n) => { ${LINE}('electric-guitar', { note: n.midi, velocity: n.velocity, how: n.how }); s.connect(audio.out); s.start(n.time) }`
    const asked = (asking: boolean) => {
      try {
        playCode(job(body, { notes }), loadHere, { asking, shelf: { length: () => 1, take: () => null } })
      } catch (error) {
        return (error as SoundsNeeded).needs
      }
    }
    expect(asked(true)).toEqual(asked(false))
    const { L } = play(body, { notes })
    // A palm on the strings: gone long before the string would be.
    expect(rms(L, 20000, 30000)).toBeLessThan(rms(L, 500, 4000) / 50)
  })

  it('plays files of the project, tuned when their pitch is known', () => {
    expect(pitch(play(`${LINE}('sounds/clank.wav'); s.connect(audio.out); s.start(0)`).L, 500, 20000)).toBeCloseTo(500, 0)
    expect(pitch(play(`${LINE}('sounds/clank.wav', { note: 72, root: 60 }); s.connect(audio.out); s.start(0)`).L, 500, 10000)).toBeCloseTo(1000, 0)
  })

  it('says what is wrong in words that help', () => {
    expect(() => play(`audio.sample('electric-guitar')`)).toThrow(/music\/x\.js:2: Say which note/)
    expect(() => play(`audio.sample('banjo', { note: 60 })`)).toThrow(/There is no recording "banjo"\. There are: .*electric-guitar/)
    expect(() => play(`audio.sample('rock-kit/gong')`)).toThrow(/"rock-kit" has no "gong"\. Its drums: .*snare/)
    expect(() => play(`audio.sample('sounds/' + 'other.wav')`)).toThrow(/whole name of the file in quotes/)
  })
})

describe('audio.amp', () => {
  it('distorts everything that plays through it together, two sides when they differ', () => {
    const tone = (hz: number, pan = '') => `for (const f of [${hz}]) { const o = new OscillatorNode(audio, { frequency: f }); const g = new GainNode(audio, { gain: 0.2 }); o.connect(g)${pan}.connect(amp); o.start(0) }`
    const level = (x: Float32Array, hz: number) => {
      let [a, b] = [0, 0]
      for (let i = 24000; i < 48000; i++) {
        a += x[i]! * Math.sin((2 * Math.PI * hz * i) / RATE)
        b += x[i]! * Math.cos((2 * Math.PI * hz * i) / RATE)
      }
      return Math.hypot(a, b) / 12000
    }
    const make = `const amp = audio.amp({ model: 'high-gain', drive: 7, cabinet: 'none' }); amp.connect(audio.out)\n`
    const chord = play(`${make}for (const f of [400, 600]) { const o = new OscillatorNode(audio, { frequency: f }); const g = new GainNode(audio, { gain: 0.1 }); o.connect(g).connect(amp); o.start(0) }`)
    // The tone an octave below two notes a fifth apart: only one amp for both makes it.
    expect(level(chord.L, 200)).toBeGreaterThan(level(chord.L, 400) * 0.05)
    expect([...chord.R.subarray(30000, 30050)]).toEqual([...chord.L.subarray(30000, 30050)])
    const wide = play(make + tone(300, `.connect(new StereoPannerNode(audio, { pan: -0.6 }))`))
    expect(wide.L.subarray(30000, 30400)).not.toEqual(wide.R.subarray(30000, 30400))
    expect(() => play(`audio.amp({ model: 'plexi' })`)).toThrow(/"clean", "crunch", "high-gain"/)
  })
})

describe('which sounds a song uses', () => {
  const code = `// the rock-kit is not used
export function x(audio) { return (n) => { audio.sample('electric-guitar', { note: n.midi }); audio.sample(\`garage-kit/\${n.piece}\`); audio.sample("sounds/don't.wav"); audio.sample('./sounds/clank.wav') } }`
  const song = (text = code) => ({ format: 'foliage.song', version: 1, name: 'Test', tempo: 120, loop: true, instruments: { x: { type: 'code', file: 'music/x.js', play: 'x', code: text } }, sections: [{ name: 'a', bars: 1 }], tracks: [{ name: 'X', instrument: 'x', parts: [{ at: 'a', kind: 'melody', notes: 'C3:1' }] }] })

  it('is read from the names in its code', () => {
    expect(codeSounds(code)).toEqual({ recordings: ['electric-guitar', 'garage-kit'], files: ['sounds/clank.wav', "sounds/don't.wav"] })
    expect(codeSounds('const a = "sounds/x.wav"')).toEqual({ recordings: [], files: [] })
    for (const bad of ['../x.wav', 'C:/x.wav', '/x.wav', '\\\\host\\x.wav', 'a/../../x.wav', 'https://x/x.wav', 'file:x.wav']) expect(insideProject(bad), bad).toBe(false)
    expect(insideProject('sounds/a..b.wav')).toBe(true)
  })

  it('makes its audio again when a sound file changes, and leaves other songs alone', () => {
    const plain = song('export function x() {}')
    expect(withSongSounds(plain, () => 'h')).toBe(plain)
    expect(songSoundFiles(song())).toEqual(['sounds/clank.wav', "sounds/don't.wav"])
    const keys = ['1', '2', null].map((h) => songAudioKey(withSongSounds(song(), () => h)))
    expect(new Set(keys).size).toBe(3)
  })

  it('refuses files outside the project and names a missing one', () => {
    const jobs = (text: string, found: string | null) => {
      const parsed = validateSong(withSongSounds(song(text), () => found))
      if (!parsed.ok) throw new Error(parsed.error)
      return codeJobs(parsed.doc, RATE)
    }
    expect(() => jobs(`export function x(audio) { audio.sample('../secret.wav') }`, 'h')).toThrow(/outside the project/)
    expect(() => jobs(code, null)).toThrow(/no such sound file/)
    expect(jobs(code, 'h')[0]!.sounds).toEqual({ 'electric-guitar': 'electric-guitar', 'garage-kit': 'garage-kit', 'sounds/clank.wav': 'sounds/clank.wav#h', "sounds/don't.wav": "sounds/don't.wav#h" })
    expect(jobs(code, 'h')[0]!.key).not.toBe(jobs(code, 'i')[0]!.key)
  })

  it('plays in Node with sound that is given', () => {
    const parsed = validateSong(song(`export function x(audio) { return (n) => { const s = audio.sample('electric-guitar', { note: n.midi }); s.connect(audio.out); s.start(n.time) } }`))
    if (!parsed.ok) throw new Error(parsed.error)
    expect(rms(playHere(parsed.doc, RATE, undefined, () => guitar).played.get('X')!.L, 0, 20000)).toBeGreaterThan(0.05)
  })
})
