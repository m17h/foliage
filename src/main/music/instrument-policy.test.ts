import { describe, expect, it } from 'vitest'
import { INSTRUMENT_LIMITS, instrumentScript, readPlayed } from './instrument-policy'

const job = { file: 'music/x.js', track: 'Lead', play: 'lead', code: 'const a = 1\nexport function lead(audio) {\n  return () => {}\n}\n' }
const L = () => new Float32Array([0, 0.5, NaN, Infinity])

describe('the instrument sandbox', () => {
  it('puts the code into its worker with its own line numbers, after the player has cleared the scope', () => {
    const lines = instrumentScript(job).split('\n')
    expect(lines[0]).toMatch(/^importScripts\("https:\/\/foliage-paint\.invalid\/runtime\.js"\);self\.__instrument=function\(.*OscillatorNode.*const a = 1$/)
    expect(lines[1]).toBe('function lead(audio) {')
    expect(() => instrumentScript({ ...job, play: 'lead}){fetch(1)' })).toThrow()
    expect(() => instrumentScript({ ...job, code: 'import fs from "node:fs"' })).toThrow(/stands alone/)
  })

  it('takes only sound back', () => {
    const good = readPlayed({ ok: true, L: L(), R: L(), warnings: ['a', 1] }, job)
    expect(good).toMatchObject({ ok: true, warnings: ['a', '1'] })
    expect(good.ok && [...good.L]).toEqual([0, 0.5, 0, 0])
    for (const raw of [null, { ok: true }, { ok: true, L: L(), R: new Float32Array(2) }, { ok: true, L: [1], R: [1] }, { ok: true, L: new Float32Array(INSTRUMENT_LIMITS.maxSamples + 1), R: new Float32Array(INSTRUMENT_LIMITS.maxSamples + 1) }]) expect(readPlayed(raw, job).ok).toBe(false)
    expect(readPlayed({ ok: false, error: 'Uncaught SyntaxError: no', line: 2 }, job)).toEqual({ ok: false, error: 'music/x.js:2: SyntaxError: no' })
    expect(readPlayed({ ok: false, error: 'timeout' }, job)).toMatchObject({ error: expect.stringContaining('too long') })
  })
})
