/** Instruments written as code: the audio graph against its formulas, and how a track is played. */
import { describe, expect, it } from 'vitest'
import { checkSong } from '../check'
import { validateSong, type SongDoc } from '../format'
import { mixFindings } from '../mix'
import { renderSong, SONG_SAMPLE_RATE } from '../render'
import { songAudioKey, songCodeFiles, withSongCode } from '../rendered'
import { musicCodeReference } from './guide'
import { codeJobs, playHere } from './jobs'
import { codeSounds, type SoundShelf } from './sounds'
import { HERE_OFFSET, loadHere, playCode, scriptOf, type CodeJob } from './play'

const RATE = 48000
const job = (code: string, more: Partial<CodeJob> = {}): CodeJob => ({
  file: 'music/x.js', code, play: 'x', track: 'X', params: {}, notes: [], sampleRate: RATE, seed: 1, samples: RATE, loops: false, ring: 0,
  song: { tempo: 120, beat: 0.5, bar: 2, beatsPerBar: 4, bars: 1, seconds: 1, key: '', transpose: 0, loop: false, intro: 0, sections: [{ name: 'a', start: 0, end: 2, bar: 1, bars: 1 }] },
  ...more,
})
const note = (time: number, midi = 69, duration = 0.25) => ({ time, duration, midi, velocity: 1, how: '', piece: '' })
const play = (code: string, more?: Partial<CodeJob>) => playCode(job(code, more), loadHere, { lineOffset: HERE_OFFSET })
const rms = (x: Float32Array, from: number, to: number) => Math.sqrt(x.subarray(Math.round(from * RATE), Math.round(to * RATE)).reduce((sum, v) => sum + v * v, 0) / ((to - from) * RATE))
const db = (ratio: number) => 20 * Math.log10(ratio)

describe('the audio graph', () => {
  it('plays a sine as the formula says, gains and pans it', () => {
    const { L, R } = play(`export function x(audio) {
      const osc = new OscillatorNode(audio, { frequency: 1000 })
      osc.connect(new GainNode(audio, { gain: 0.5 })).connect(new StereoPannerNode(audio, { pan: 0.5 })).connect(audio.out)
      osc.start(0)
    }`)
    const [l, r] = [Math.cos(0.75 * (Math.PI / 2)), Math.sin(0.75 * (Math.PI / 2))]
    for (const i of [0, 7, 1234, 47000]) {
      expect(L[i]).toBeCloseTo(0.5 * l * Math.sin((2 * Math.PI * 1000 * i) / RATE), 3)
      expect(R[i]).toBeCloseTo(0.5 * r * Math.sin((2 * Math.PI * 1000 * i) / RATE), 3)
    }
  })

  it('takes its own waves the ways a browser takes them', () => {
    const tone = (wave: string) => play(`export function x(audio) { const o = new OscillatorNode(audio, { frequency: 300, ${wave} }); o.connect(audio.out); o.start(0) }`).L.slice(0, 2000)
    const plain = tone('periodicWave: audio.createPeriodicWave(new Float32Array(3), Float32Array.of(0, 1, 0.5))')
    expect(Math.max(...plain)).toBeGreaterThan(0.5)
    expect(tone("type: 'custom', periodicWave: new PeriodicWave(audio, { real: new Float32Array(3), imag: Float32Array.of(0, 1, 0.5) })")).toEqual(plain)
    expect(tone('periodicWave: new PeriodicWave(audio, { imag: [0, 1, 0.5] })')).toEqual(plain)
    expect(() => tone("type: 'custom'")).toThrow(/no wave "custom"/)
  })

  it('moves values in time the way Web Audio does', () => {
    const { L } = play(`export function x(audio) {
      const one = new ConstantSourceNode(audio, { offset: 0 })
      one.offset.setValueAtTime(0.2, 0.1)
      one.offset.linearRampToValueAtTime(0.6, 0.3)
      one.offset.exponentialRampToValueAtTime(0.1, 0.5)
      one.offset.setTargetAtTime(1, 0.6, 0.1)
      one.connect(audio.out)
      one.start(0)
    }`)
    const at = (s: number) => L[Math.round(s * RATE)]!
    expect(at(0.05)).toBeCloseTo(0, 4)
    expect(at(0.2)).toBeCloseTo(0.4, 3)
    expect(at(0.4)).toBeCloseTo(0.6 * (0.1 / 0.6) ** 0.5, 3)
    expect(at(0.7)).toBeCloseTo(1 - 0.9 * Math.exp(-1), 3)
  })

  it('filters and distorts: a low-pass takes the highs, a shaper adds harmonics', () => {
    const tone = (hz: number, chain: string) => play(`export function x(audio) { const o = new OscillatorNode(audio, { frequency: ${hz} }); o.connect(${chain}).connect(audio.out); o.start(0) }`).L
    const filter = 'new BiquadFilterNode(audio, { type: "lowpass", frequency: 1000, Q: 0 })'
    expect(db(rms(tone(100, filter), 0.5, 1) * Math.SQRT2)).toBeGreaterThan(-0.3)
    expect(db(rms(tone(8000, filter), 0.5, 1) * Math.SQRT2)).toBeLessThan(-34)
    const shaped = tone(200, 'new WaveShaperNode(audio, { curve: Float32Array.from({ length: 257 }, (_, i) => Math.sign(i - 128)) })')
    expect(rms(shaped, 0.5, 1)).toBeGreaterThan(0.95)
  })
})

const PING = `export function x(audio) {
  return (note) => {
    const o = new OscillatorNode(audio, { frequency: note.hz })
    const g = new GainNode(audio, { gain: 0 })
    g.gain.setValueAtTime(note.velocity * 0.5, note.time)
    g.gain.setTargetAtTime(0, note.time + note.duration, 0.05)
    o.connect(g).connect(audio.out)
    o.start(note.time)
    o.stop(note.time + note.duration + 1)
  }
}`

describe('a track played by code', () => {
  it('hands over notes at their times, and phrases of notes that touch', () => {
    const { L } = play(PING, { notes: [note(0.25), note(0.75)] })
    expect(rms(L, 0, 0.24)).toBe(0)
    expect(rms(L, 0.26, 0.49)).toBeCloseTo(0.5 / Math.SQRT2, 1)
    const phrases = `const log = []
export function x() { return (n) => { if (n.phrase) log.push(n.phrase.length); if (!n.next) throw new Error(log.join()) } }`
    expect(() => play(phrases, { notes: [note(0, 60, 0.2), note(0.2, 62, 0.2), note(0.4, 64, 0.1), note(0.8)] })).toThrow('3,1')
  })

  it('carries what rings over the end of a loop into its start, with no step at the seam', () => {
    const { L } = play(PING, { notes: [note(0.9, 69, 0.1)], loops: true })
    expect(L.length).toBe(RATE)
    // The note is still dying away when the loop starts again.
    expect(rms(L, 0, 0.05)).toBeGreaterThan(0.1)
    expect(rms(L, 0.6, 0.8)).toBeLessThan(0.002)
    expect(Math.abs(L[0]! - L[RATE - 1]!)).toBeLessThan(0.05)
  })

  it('sounds the same every time, chance included', () => {
    const code = `export function x(audio) { return (n) => { const s = new AudioBufferSourceNode(audio, { buffer: audio.noise('pink', 1) }); s.connect(new GainNode(audio, { gain: Math.random() })).connect(audio.out); s.start(n.time, audio.random()) } }`
    const [a, b] = [play(code, { notes: [note(0)] }), play(code, { notes: [note(0)] })]
    expect(rms(a.L, 0, 0.5)).toBeGreaterThan(0)
    expect(a.L).toEqual(b.L)
  })

  it('says which line and bar a mistake is in, and what is missing', () => {
    expect(() => play('export function x(audio) {\n  return (note) => {\n    note.nothing.here()\n  }\n}', { notes: [note(0.5)] })).toThrow(/music\/x\.js:3: .*bar 1, beat 2 of "X"/)
    expect(() => play('export function y() {}')).toThrow(/no function "x" \(it has: y\)/)
    expect(() => scriptOf('import x from "y"', 'music/x.js')).toThrow(/music\/x\.js:1: .*stands alone/)
    expect(play(`export function x() { return () => {} }`, { notes: [note(0)] }).warnings.join()).toContain('is silent')
    expect(() => playCode(job('export function x(audio) { return () => { for (let i = 0; i < 40; i++) { const o = new OscillatorNode(audio); o.connect(audio.out); o.start(0) } } }', { notes: [note(0)], samples: RATE * 60 }), loadHere, { limitMs: 5 })).toThrow(/takes too long/)
  })
})

const SONG = {
  format: 'foliage.song', version: 1, name: 'Iron and air', tempo: 120, key: 'A minor', humanize: { timing: 0, velocity: 0 }, loopFrom: 'b',
  sections: [{ name: 'a', bars: 1 }, { name: 'b', bars: 2 }],
  instruments: { ping: { type: 'code', file: 'music/ping.js', play: 'x', params: { drive: { value: 3, min: 0, max: 10 } } }, kit: { type: 'code', code: PING, play: 'x', pieces: ['knock'] } },
  tracks: [
    { name: 'Ping', instrument: 'ping', gain: -18, levels: { b: -12 }, parts: [{ in: 'a', kind: 'melody', notes: 'A4:4:1' }, { in: 'b', kind: 'melody', notes: 'A4:4:1:mute A4:3.9:1' }] },
  ],
}
const whole = (song: unknown = SONG): SongDoc => {
  const parsed = validateSong(withSongCode(song, () => PING))
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

describe('a song with code in it', () => {
  it('names its files, and its audio depends on what is in them', () => {
    expect(songCodeFiles(SONG)).toEqual(['music/ping.js'])
    expect(songAudioKey(withSongCode(SONG, () => 'a'))).not.toBe(songAudioKey(withSongCode(SONG, () => 'b')))
    const lost = validateSong(withSongCode(SONG, () => null))
    expect(() => lost.ok && codeJobs(lost.doc, RATE)).toThrow(/music\/ping\.js was not found/)
    expect(validateSong({ ...SONG, instruments: { ...SONG.instruments, ping: { type: 'code', file: '../out.js', play: 'x' } } }).ok).toBe(false)
  })

  it('gives the code its notes, values and the way a note is played', () => {
    const [first] = codeJobs(whole(), RATE)
    expect(first).toMatchObject({ track: 'Ping', params: { drive: 3 }, song: { tempo: 120, intro: 2, loop: true } })
    expect(first!.notes.map((n) => n.how).slice(0, 3)).toEqual(['', 'mute', ''])
  })

  it('plays an intro once, then goes round without a step, and follows the level of a section', () => {
    const doc = whole()
    const { played } = playHere(doc, SONG_SAMPLE_RATE)
    // Quiet, so the master's compressor leaves it alone.
    const { mix, compiled } = renderSong({ ...doc, master: { normalize: 'none', tone: 'as-is' } }, { played })
    const again = compiled.intro!.again
    expect(compiled.intro!.seconds).toBe(2)
    expect(mix.L.length).toBe(Math.round((6 + again) * RATE))
    expect(db(rms(mix.L, 3, 3.5) / rms(mix.L, 1, 1.5))).toBeCloseTo(-12, 0)
    // The end of what is played goes on where the loop starts.
    const start = Math.round((2 + again) * RATE)
    expect(Math.abs(mix.L[mix.L.length - 1]! - mix.L[start - 1]!)).toBeLessThan(0.02)
  })

  it('measures every instrument in every section', () => {
    const doc = whole()
    const { report } = checkSong(doc, { played: playHere(doc, SONG_SAMPLE_RATE).played })
    expect(report.table.sections).toEqual(['a', 'b'])
    const row = report.table.rows[0]!
    expect(row.sections[0]! - row.sections[1]!).toBeGreaterThan(10)
    expect(mixFindings(report.table)).toEqual([])
  })
})

describe('the examples agents read', () => {
  const file = /```js\n([\s\S]*?)```/.exec(musicCodeReference())![1]!
  const melody = [{ ...note(0.5, 52, 0.5), how: 'mute' }, note(1, 55, 0.5), note(1.5, 57, 0.6)]
  const drums = [{ ...note(0.5), piece: 'snare' }, { ...note(1), piece: 'riser' }]
  it.each([['guitars', melody], ['kit', drums], ['lead', melody], ['rain', []], ['strummed', melody], ['suckedIn', drums.slice(0, 1)]] as const)('%s plays', (name, notes) => {
    // Stands in for the recordings: a burst that dies away.
    const shelf: SoundShelf = { length: () => null, take: ({ from, to }) => ({ left: Int16Array.from({ length: to - from }, (_, i) => Math.sin(i * 0.02) * 20000 * Math.exp(-i / 9000)), right: null, scale: 1 / 32768 }) }
    const sounds = Object.fromEntries(codeSounds(file).recordings.map((r) => [r, r]))
    expect(Object.keys(sounds)).toEqual(['electric-guitar', 'garage-kit'])
    const { L, R, warnings } = playCode(job(file, { play: name, notes: [...notes], params: { drive: name === 'strummed' ? 6 : 9 }, samples: RATE * 3, sounds }), loadHere, { lineOffset: HERE_OFFSET, shelf })
    expect(warnings).toEqual([])
    expect(rms(L, 0, 3) + rms(R, 0, 3)).toBeGreaterThan(0.001)
    expect(Math.max(...[L, R].map((x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))).toBeLessThan(1.5)
  })
})
