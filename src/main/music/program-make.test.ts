/** A song or sound file with a program, from the frame to the finished sound and what is said about it. */
import { describe, expect, it } from 'vitest'
import type { TrackAudio } from '@shared/music/engine/types'
import { changeSong, keepHand } from '@shared/music/edit'
import { supply } from '@shared/program/code'
import { programAudioKey, readFrame } from '@shared/program/frame'
import type { ProgramJob } from '@shared/program/job'
import type { ProgramRun } from '@shared/program/run'
import { makeFrame, type Made, type MakeTools } from '@shared/program/make'
import { checkLoop, shape, soundReport } from '@shared/program/report'
import { songForProgram, validateProgramSong } from '@shared/program/song'
import { effectRecordingSource, programSources } from '@shared/program/sources'
import { RECORDINGS } from '@shared/program/recordings'
import sources from '../../../scripts/sound-recordings/sources.json'
import { runHere } from './program-here'

const RATE = 48000

/** Runs in Node what the editor runs in its sandbox, and counts. */
function tools(): MakeTools & { ran: ProgramJob[] } {
  const runs = new Map<string, ProgramRun['parts']>()
  const mixes = new Map<string, { L: Float32Array; R: Float32Array }>()
  const ran: ProgramJob[] = []
  return {
    ran,
    run: async (job) => {
      const key = JSON.stringify(job)
      ran.push(job)
      const sixteen = (x: Float32Array) => Int16Array.from(x, (v) => Math.round(v * 16384))
      const { parts, ...info } = await runHere(job, {
        length: (id: string) => mixes.get(id)?.L.length ?? null,
        take: ({ id, from, to }: { id: string; from: number; to: number }) => { const mix = mixes.get(id)!; return { left: sixteen(mix.L.subarray(from, to)), right: sixteen(mix.R.subarray(from, to)), scale: 1 / 16384 } },
      } as never)
      runs.set(key, parts)
      return { key, info: { logs: [], ms: 0, ...info, parts: parts.map((p) => ({ name: p.name, channels: p.channels.length })) } as never }
    },
    part: async (_job, key, i) => {
      const { channels } = runs.get(key)![i]!
      return { sampleRate: RATE, L: channels[0]!, R: channels[1] ?? channels[0]! } as TrackAudio
    },
    file: async () => ({ sampleRate: RATE, L: new Float32Array(RATE).fill(0.1), R: new Float32Array(RATE).fill(0.1) }),
    give: async (id, mix) => void mixes.set(id, mix),
  }
}

const make = (path: string, doc: object, code: string, t = tools()): Promise<Made> => makeFrame(readFrame(path, supply(doc, { 'music/x.js': code }, () => 'abc')), t)
const song = { format: 'foliage.song', version: 1, name: 'Test tune', code: 'music/x.js' }
const flat = '(audio) => ({ a: new Float32Array(audio.length).fill(0.1), b: new Float32Array(audio.length).fill(0.2) })'

describe('a song made by a program', () => {
  it('has a part louder or softer in one section, also behind an intro, and runs nothing again for it', async () => {
    const at = async (more: object, levels?: object) => {
      const t = tools()
      const made = await make('music/x.song.json', { ...song, tempo: 60, timeSignature: [1, 4], sections: [{ name: 'in', bars: 1 }, { name: 'go', bars: 1 }, { name: 'end', bars: 1 }], parts: [{ name: 'a', ...(levels ? { levels } : {}) }, { name: 'b', mute: true }], ...more }, `export default ${flat}`, t)
      return { x: made.runs[0]!.mixed.mix.L, again: made.runs[0]!.again, jobs: t.ran.map((j) => JSON.stringify(j)) }
    }
    const plain = await at({})
    const set = await at({}, { go: 6, end: -60 })
    expect(set.jobs).toEqual(plain.jobs)
    const heard = (x: Float32Array, seconds: number): number => Math.round(20 * Math.log10(x[Math.round(seconds * RATE)]! / 0.1))
    expect([0.5, 1, 1.5, 2, 2.5].map((s) => heard(set.x, s))).toEqual([0, 6, 6, -60, -60])
    // No step anywhere, the seam included: its level is reached before it goes round.
    const steps = Array.from(set.x, (v, i) => Math.abs(v - set.x[i ? i - 1 : set.x.length - 1]!))
    expect(steps.reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(0.001)
    const behind = await at({ loopFrom: 'go', code: 'music/x.js' }, { go: 6 })
    expect(heard(behind.x, 0.5)).toBe(0)
    expect(Math.abs(behind.x[RATE * 3 + behind.again - 1]! - behind.x[RATE + behind.again]!)).toBeLessThan(0.001)
    expect(validateProgramSong({ ...song, length: 3, parts: [{ name: 'a', levels: { go: 3 } }] })).toMatchObject({ ok: false, error: expect.stringContaining('names section "go"') })
  })

  it('is mixed as the person set it, and a level asks for no other run', async () => {
    const at = async (parts: object[]) => {
      const t = tools()
      const made = await make('music/x.song.json', { ...song, length: 1, loop: false, parts }, `export default ${flat}`, t)
      return { level: made.runs[0]!.mixed.mix.L[1000]!, jobs: t.ran.map((j) => JSON.stringify(j)), made }
    }
    const all = await at([])
    const quiet = await at([{ name: 'B', mute: true }, { name: 'a', gain: 6 }])
    expect(all.level).toBeCloseTo(0.3, 3)
    expect(quiet.level).toBeCloseTo(0.1 * 10 ** (6 / 20), 3)
    expect(quiet.jobs).toEqual(all.jobs)
    expect(quiet.made.parts).toEqual(['a', 'b'])
    expect((await at([{ name: 'bass', gain: 1 }])).made.unknown).toEqual(['bass'])
  })

  it('has its master hear the levels of the person, and says when it turned the whole down', async () => {
    const code = `export default ${flat}\nexport const master = (mix, audio, dsp) => dsp.gain(mix, 12)`
    const made = await make('music/x.song.json', { ...song, length: 1, loop: false, parts: [{ name: 'b', mute: true }] }, code)
    expect(made.master).toBe(true)
    expect(made.runs[0]!.mixed.mix.L[20000]).toBeCloseTo(0.1 * 10 ** (12 / 20), 2)
    const loud = await make('music/x.song.json', { ...song, length: 1, loop: false }, code)
    expect(loud.down).toBeGreaterThan(1)
    expect(Math.max(...loud.runs[0]!.mixed.mix.L)).toBeLessThan(0.9)
  })

  it('goes round without a click, with and without an intro', async () => {
    const code = 'export default (audio) => { const x = new Float32Array(audio.length + 9600); for (let i = 0; i < x.length; i++) x[i] = i < audio.length ? 0.3 * Math.sin(2 * Math.PI * 100 * i / 48000) : 0; return x }'
    for (const intro of [0, 0.5]) {
      const made = await make('music/x.song.json', { ...song, length: 2, intro }, code)
      const loop = checkLoop(made.runs[0]!, made.intro, RATE)
      expect(loop.clean, loop.line).toBe(true)
      expect(loop.line).toContain(`goes round at 2.000 s and back to ${intro.toFixed(3)} s`)
    }
    const cut = await make('music/x.song.json', { ...song, length: 2 }, code.replace('* 100 *', '* 100.125 *'))
    expect(checkLoop(cut.runs[0]!, 0, RATE).clean).toBe(false)
  })

  it('reads its score with the notes and sections of the person', async () => {
    const doc = { ...song, tempo: 120, sections: [{ name: 'A', bars: 1 }, { name: 'B', bars: 2 }], order: ['A', 'B', 'A'], score: [{ name: 'tune', parts: [{ kind: 'melody', notes: 'A4:1 C5:1', in: ['A'] }] }, { name: 'drums', parts: [{ kind: 'steps', rows: { kick: 'x...x...x...x...' }, in: ['B'] }] }] }
    const read = validateProgramSong(doc)
    if (!read.ok) throw new Error(read.error)
    const { song: s, score } = songForProgram(read.doc, RATE)
    expect([s.seconds, s.bars, s.sections.map((x) => [x.name, x.start])]).toEqual([8, 4, [['A', 0], ['B', 2], ['A', 6]]])
    expect(score.tune!.map((n) => [n.time, n.midi])).toEqual([[0, 69], [0.5, 72], [6, 69], [6.5, 72]])
    expect(score.drums!.length).toBeGreaterThan(3)
  })

  it('needs a run again for a slider, a note or a section, not for a name, a volume or what a slider is called', () => {
    const doc = { ...song, length: 4, sliders: { drive: { value: 0.5 } }, parts: [{ name: 'a' }] }
    const key = (more: object) => programAudioKey({ ...doc, ...more })
    expect(key({ name: 'Other', volume: 0.2, hand: ['volume'], sliders: { drive: { value: 0.5, label: 'Drive', about: 'more' } } })).toBe(key({}))
    expect(key({ sliders: { drive: { value: 0.6 } } })).not.toBe(key({}))
    expect(key({ parts: [{ name: 'a', gain: -3 }] })).not.toBe(key({}))
  })

  it('takes parts that are audio files made elsewhere', async () => {
    const t = tools()
    const made = await makeFrame(readFrame('music/x.song.json', supply({ format: 'foliage.song', version: 1, name: 'Test tune', script: 'music/x.py', loop: true, parts: [{ name: 'drums', file: 'music/drums.wav', gain: -6 }] }, {}, () => 'abc')), t)
    expect([t.ran.length, made.parts, made.runs[0]!.samples]).toEqual([0, ['drums'], RATE])
    expect(made.runs[0]!.mixed.mix.L[100]).toBeCloseTo(0.05, 2)
  })
})

describe('a sound made by a program', () => {
  const sound = { format: 'foliage.sound', version: 1, name: 'Test thud', code: 'music/x.js', loop: false }
  const report = async (doc: object, code: string) => soundReport(await make('sounds/x.sound.json', { ...sound, ...doc }, code), [], [])

  it('has takes that differ, and says when they do not', async () => {
    const other = await report({ takes: 3 }, 'export default (audio, dsp) => dsp.hit(0.4, { material: ["wood", "steel", "glass"][audio.take], pitch: 200 + 150 * audio.take })')
    expect(other.faults).toEqual([])
    const same = await report({ takes: 2 }, 'export default (audio, dsp) => dsp.fade(dsp.samples(0.2, (t) => Math.sin(1500 * t) * Math.exp(-t * 20)), 0, 0.02)')
    expect(same.faults.join()).toMatch(/Takes 1 and 2 are the same sound/)
  })

  it('is told as levels by time and pitch, finer at the front of a hit', () => {
    const hit = Float32Array.from({ length: RATE }, (_, i) => (i < RATE * 0.01 ? 0.5 * Math.sin((2 * Math.PI * 9000 * i) / RATE) : 0.5 * Math.sin((2 * Math.PI * 60 * i) / RATE) * Math.exp(-5 * (i / RATE))))
    const [, from, all, low, , , , air] = shape({ L: hit, R: hit, sampleRate: RATE })
    const row = (line: string) => line.trim().split(/\s+/).slice(1)
    expect(row(from!)).toEqual(['0ms', '10ms', '20ms', '40ms', '80ms', '160ms', '320ms', '640ms'])
    expect(row(all!).map(Number)[0]).toBe(-9)
    expect(Number(row(air!)[0]) - Number(row(low!)[0])).toBeGreaterThan(20)
    expect(row(air!)[4]).toBe('.')
    // Something that swells is looked at in equal steps.
    const swell = hit.slice().reverse()
    expect(row(shape({ L: swell, R: swell, sampleRate: RATE })[1]!)).toHaveLength(14)
  })

  it('is rendered at every step of its live slider, which must change something', async () => {
    const live = { sliders: { rpm: { value: 1, min: 1, max: 3 } }, live: { slider: 'rpm', steps: 3 }, loop: true, length: 1 }
    const good = await report(live, 'export default (audio, dsp) => dsp.samples(1, (t) => 0.3 * Math.sin(2 * Math.PI * 100 * audio.sliders.rpm * t))')
    expect(good.faults).toEqual([])
    expect(good.lines.join('\n')).toMatch(/Live slider "rpm"[^]*- 1: .*\n- 2: .*\n- 3: /)
    const bad = await report(live, 'export default (audio, dsp) => dsp.samples(1, (t) => 0.3 * Math.sin(2 * Math.PI * 100 * t))')
    expect(bad.faults.join()).toMatch(/changes nothing/)
  })
})

describe('what a person set by hand', () => {
  it('stays when an agent writes the file again, also the level of a part the file did not list', () => {
    const now = { ...song, length: 4, sliders: { drive: { value: 0.9 } }, parts: [{ name: 'Bass', mute: true }], hand: ['sliders/drive/value', 'parts/Bass/mute'] }
    const { song: merged, kept } = keepHand(now, { ...song, length: 8, sliders: { drive: { value: 0.2 } } })
    expect(merged).toMatchObject({ length: 8, sliders: { drive: { value: 0.9 } }, parts: [{ name: 'Bass', mute: true }] })
    expect(kept).toHaveLength(2)
    expect(changeSong({ ...song }, [{ at: 'parts/Bass/gain', to: -3 }])).toMatchObject({ parts: [{ name: 'Bass', gain: -3 }] })
  })
})

describe('recordings in programs', () => {
  it('are credited to whoever made them', () => {
    const sets = sources.sets as Record<string, unknown>
    for (const name of Object.keys(RECORDINGS)) expect([name, effectRecordingSource(name)]).toEqual([name, JSON.stringify(sets[name]).includes('"V:') ? 'vcsl' : 'red-library'])
    const doc = { $code: { 'a.js': 'export default (audio) => audio.recording("thunder")' } }
    expect(programSources(doc).map((s) => s.id)).toEqual([effectRecordingSource('thunder')])
  })
})
