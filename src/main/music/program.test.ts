import { describe, expect, it } from 'vitest'
import type { ProgramJob } from '@shared/program/job'
import { bundleProgram } from './program-bundle'
import { runHere } from './program-here'

const RATE = 48000
const job = (code: string, more: Partial<ProgramJob> & { also?: Record<string, string> } = {}): ProgramJob => {
  const { also, ...rest } = more
  return { kind: 'sound', file: 'sounds/x.js', files: { 'sounds/x.js': code, ...also }, sampleRate: RATE, samples: RATE, loops: false, intro: 0, sliders: {}, take: 0, takes: 1, seed: 1, song: null, score: null, ...rest }
}

describe('a program', () => {
  it('returns samples, a pair, a buffer, a node or named parts of them', async () => {
    const mono = await runHere(job('export default (audio) => new Float32Array(audio.length).fill(0.25)'))
    expect(mono.parts).toHaveLength(1)
    expect(mono.parts[0]!.name).toBe('')
    expect(mono.parts[0]!.channels[0]!.length).toBe(RATE)
    expect(mono.parts[0]!.channels[0]![5]).toBe(0.25)
    const parts = await runHere(job(`export default (audio) => {
      const osc = audio.createOscillator(); osc.start(0); osc.stop(0.5)
      const buffer = audio.createBuffer(2, 4800, 48000); buffer.getChannelData(1).fill(0.5)
      return { a: [new Float32Array(100).fill(0.1), new Float32Array(100).fill(0.2)], b: osc, c: buffer, d: { left: [0.3, 0.3], right: [0.4, 0.4] } }
    }`))
    expect(parts.parts.map((p) => [p.name, p.channels.length])).toEqual([['a', 2], ['b', 1], ['c', 2], ['d', 2]])
    const out = await runHere(job('export default (audio) => { const o = audio.createOscillator(); o.connect(audio.out); o.start(0.2); o.stop(0.3) }'))
    expect(out.parts[0]!.channels[0]!.length).toBeGreaterThan(0.29 * RATE)
    expect(out.parts[0]!.channels[0]![Math.round(0.1 * RATE)]).toBe(0)
  })

  it('may be async, render a graph of its own, import project files and use TypeScript', async () => {
    const run = await runHere(job(`import { level } from './lib/level'
      import table from './table.json'
      export default async function (audio: any) {
        const c = new OfflineAudioContext(2, audio.length, audio.sampleRate)
        const s = c.createConstantSource(); s.offset.value = level * table.x; s.connect(c.destination); s.start()
        return await c.startRendering()
      }`.replace('audio: any', 'audio'), { also: { 'sounds/lib/level.ts': 'export const level: number = 0.5', 'sounds/table.json': '{"x":0.5}' } }))
    expect(run.parts[0]!.channels[0]![1000]).toBeCloseTo(0.25)
  })

  it('lays what rings over the end of a loop on its start', async () => {
    const code = `export default (audio) => { const x = new Float32Array(audio.length + 4800); x[audio.length - 1] = 0.5; x[audio.length + 100] = 0.25; x[200] = 0.1; return x }`
    const loop = await runHere(job(code, { loops: true }))
    const x = loop.parts[0]!.channels[0]!
    expect([x.length, x[100], x[200]]).toEqual([RATE, 0.25, Math.fround(0.1)])
    // Behind an intro the loop's start is played once more with it.
    const intro = await runHere(job(code.replace('x[200]', 'x[24000 + 50]'), { loops: true, intro: RATE / 2 }))
    const y = intro.parts[0]!.channels[0]!
    expect(intro.again).toBe(101)
    expect(y.length).toBe(RATE + 101)
    expect([y[100], y[RATE + 100], y[RATE + 50], y[24050]]).toEqual([0, 0.25, Math.fround(0.1), Math.fround(0.1)])
  })

  it('folds the ringing of a graph over the start, and blends what never ends', async () => {
    const run = await runHere(job(`export default (audio) => {
      const s = audio.createConstantSource(); s.offset.value = 0.5; s.start(0.9); s.stop(1.2)
      const drone = audio.createBufferSource(); drone.buffer = audio.noise('pink', 3); drone.loop = true; drone.start()
      return { s, drone } }`, { loops: true }))
    const [s, drone] = run.parts
    expect(s!.channels[0]![1000]).toBeCloseTo(0.5)
    expect(s!.channels[0]![Math.round(0.21 * RATE)]).toBe(0)
    expect(drone!.channels[0]!.length).toBe(RATE)
    expect(run.notes.join()).toMatch(/"drone" never ends by itself/)
    expect(run.faults).toEqual([])
  })

  it('gives the same sound for the same take and another for another', async () => {
    const code = 'export default (audio, dsp) => dsp.mix([dsp.noise(0.2), [dsp.hit(0.2), { gain: -6, pan: 0.5 }], [dsp.samples(0.1).map(() => Math.random()), { at: 0.1 }]])'
    const [a, b, c] = await Promise.all([1, 1, 2].map((seed) => runHere(job(code, { seed, samples: null }))))
    expect(a!.parts).toEqual(b!.parts)
    expect(a!.parts).not.toEqual(c!.parts)
  })

  it('has every helper of dsp', async () => {
    const run = await runHere(job(`export default (audio, dsp) => {
      const x = dsp.fade(dsp.noise(0.3, 'brown'), 0.01, 0.1)
      const all = {
        filter: dsp.filter(x, { type: 'bandpass', cutoff: 900, to: 300, q: 4 }), saturate: dsp.saturate(x, { kind: 'tube', amount: 0.7 }), transient: dsp.transient(x),
        compress: dsp.compress(x, { threshold: -30, makeup: 3 }), crush: dsp.crush(x), ring: dsp.ring(x), flange: dsp.flange(x), echo: dsp.echo(x), space: dsp.space(x, { place: 'cave' }),
        pitch: dsp.pitch(x, 12), reverse: dsp.reverse(x), cut: dsp.cut(x, 0.1, 0.2), envelope: dsp.envelope(x, [[0, 0], [0.1, 1], [0.3, 0]]), normalize: dsp.normalize(x, -6), pan: dsp.pan(x, -1),
        loop: dsp.loop(x, 0.2, 0.05), hit: dsp.hit(0.5, { material: 'glass', bounces: 3 }), blast: dsp.blast(1, { size: 5 }), engine: dsp.engine(1, { rpm: 900, loop: true }), voice: dsp.voice(0.5, { growl: 0.5, toVowel: 'o' }),
      }
      console.log(dsp.peak(all.normalize).toFixed(3))
      return all }`, { samples: null }))
    expect(run.faults).toEqual([])
    const by = Object.fromEntries(run.parts.map((p) => [p.name, p]))
    expect(Object.keys(by)).toHaveLength(20)
    expect(by.space!.channels).toHaveLength(2)
    expect(by.space!.channels[0]!.length).toBeGreaterThan(RATE)
    expect(by.pitch!.channels[0]!.length).toBeLessThan(0.16 * RATE)
  })

  it('finds where a sound is heard to start, of samples and of what a source plays', async () => {
    const run = await runHere(job(`export default (audio, dsp) => {
      const slow = dsp.samples(1, (t) => Math.min(1, t / 0.2) * Math.sin(2 * Math.PI * 400 * t))
      const [a, b, c] = [dsp.speaks(slow), dsp.speaks(audio.play(slow), 0.8), dsp.speaks(dsp.samples(0.1))]
      return dsp.samples(0.1, (t, i) => ([a, b, c][i] ?? 0) + 0.5) }`, { samples: null }))
    expect(Array.from(run.parts[0]!.channels[0]!.slice(0, 3), (v) => v.toFixed(2)).join(' ')).toBe('0.58 0.66 0.50')
  })

  it('makes steady sound go round for as long as asked, also when there is less of it', async () => {
    const run = await runHere(job('export default (audio, dsp) => ({ long: dsp.loop(dsp.noise(3), 1, 0.2), short: dsp.loop(dsp.noise(0.4), 1, 0.1), tiny: dsp.loop(dsp.noise(0.4), 0.05, 0.1) })', { loops: false, samples: null }))
    for (const { name, channels: [x] } of run.parts) {
      const level = (from: number, to: number) => Math.sqrt(x!.slice(from, to).reduce((s, v) => s + v * v, 0) / (to - from))
      const slices = Array.from({ length: 10 }, (_, i) => level(Math.floor((i * x!.length) / 10), Math.floor(((i + 1) * x!.length) / 10)))
      expect(Math.min(...slices) / Math.max(...slices), name).toBeGreaterThan(0.85)
    }
  })

  it('runs a master over a finished mix', async () => {
    const run = await runHere(job('export default () => new Float32Array(8); export function master(mix, audio, dsp) { return dsp.gain(mix, -6) }', { kind: 'master', mix: 'mix', samples: 4 }), { length: () => 4, take: () => ({ left: Int16Array.of(0, 32767, 0, -32767), right: null, scale: 1 / 32767 }) })
    expect(run.master).toBe(true)
    expect(run.parts[0]!.channels[0]![1]).toBeCloseTo(0.501, 2)
  })

  it('says plainly what is wrong', async () => {
    const wrong = (code: string, more = {}): Promise<unknown> => runHere(job(code, more))
    await expect(wrong('export default () => {}')).rejects.toThrow(/gives no sound\. Return a Float32Array/)
    await expect(wrong('export default () => ({ a: 5 })')).rejects.toThrow(/part "a" is not sound/)
    await expect(wrong('export const x = 1')).rejects.toThrow(/exports no function/)
    await expect(wrong('export default (audio) => new Float32Array(audio.length)', { samples: null })).rejects.toThrow(/write "length"/)
    await expect(wrong('export default (audio) => audio.recording("nothing-here")')).rejects.toThrow(/There is no recording/)
    await expect(wrong('import x from "tone"\nexport default () => x')).rejects.toThrow(/sounds\/x\.js:1: .*not a file of the project/)
    await expect(wrong('export default () => {\n  const a = ;\n}')).rejects.toThrow(/sounds\/x\.js:2:/)
    const nan = await runHere(job('export default (audio) => { audio.sliders.gone; return [NaN, 0.5, 0.5] }'))
    expect(nan.faults.join()).toMatch(/not a number/)
    expect(nan.notes.join()).toMatch(/slider "gone"/)
  })

  it('leads an error back to the line of the file', async () => {
    const { code, where } = await bundleProgram('a.js', { 'a.js': "import { f } from './b'\nexport default () => f()", 'b.js': '\n\nexport function f() {\n  throw new Error("here")\n}' })
    const line = code.split('\n').findIndex((l) => l.includes('"here"')) + 1
    expect(where(line, code.split('\n')[line - 1]!.indexOf('throw') + 1)).toEqual({ file: 'b.js', line: 4 })
  })
})

