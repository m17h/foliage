import { describe, expect, it } from 'vitest'
import { allowSandboxRequest, handedName, SANDBOX_CSP, SANDBOX_CSP_HANDED, SANDBOX_ORIGIN } from '../pixel/policy'
import { INSTRUMENT_LIMITS, INSTRUMENT_PAGE_SCRIPT, instrumentScript, isHandedSound, readPlayed } from './instrument-policy'

const job = { file: 'music/x.js', track: 'Lead', play: 'lead', code: 'const a = 1\nexport function lead(audio) {\n  return () => {}\n}\n' }
const L = () => new Int16Array([0, 16000, -32767, 32767])

describe('the instrument sandbox', () => {
  it('puts the code into its worker with its own line numbers, after the player has cleared the scope', () => {
    const lines = instrumentScript(job).split('\n')
    expect(lines[0]).toMatch(/^importScripts\("https:\/\/foliage-paint\.invalid\/runtime\.js"\);self\.__instrument=function\(.*OscillatorNode.*const a = 1$/)
    expect(lines[1]).toBe('function lead(audio) {')
    expect(() => instrumentScript({ ...job, play: 'lead}){fetch(1)' })).toThrow()
    expect(() => instrumentScript({ ...job, code: 'import fs from "node:fs"' })).toThrow(/stands alone/)
  })

  it('takes only sound back', () => {
    const good = readPlayed({ ok: true, scale: 1 / 32767, L: L(), R: L(), warnings: ['a', 1] }, job)
    expect(good).toMatchObject({ ok: true, warnings: ['a', '1'] })
    expect(good.ok && [...good.L]).toEqual([0, 16000, -32767, 32767])
    const long = new Int16Array(INSTRUMENT_LIMITS.maxSamples + 1)
    for (const raw of [null, { ok: true }, { L: L(), R: new Int16Array(2) }, { L: [1], R: [1] }, { L: long, R: long }, { L: L(), R: L(), scale: 5 }, { L: L(), R: L(), scale: NaN }]) expect(readPlayed(raw && { ok: true, scale: 0.001, ...raw }, job).ok).toBe(false)
    expect(readPlayed({ ok: false, error: 'Uncaught SyntaxError: no', line: 2 }, job)).toEqual({ ok: false, error: 'music/x.js:2: SyntaxError: no' })
    expect(readPlayed({ ok: false, error: 'timeout' }, job)).toMatchObject({ error: expect.stringContaining('too long') })
  })

  it('can read only what was put aside for it, and nothing of that is open to the paint sandbox', () => {
    const name = 'ab'.repeat(16)
    expect(handedName('GET', `${SANDBOX_ORIGIN}/handed/${name}`)).toBe(name)
    for (const url of [`${SANDBOX_ORIGIN}/handed/`, `${SANDBOX_ORIGIN}/handed/../index.html`, `${SANDBOX_ORIGIN}/handed/${name}/x`, `${SANDBOX_ORIGIN}/handed/${name}?a`, `https://example.com/handed/${name}`, `http://foliage-paint.invalid/handed/${name}`, `file:///handed/${name}`]) expect(handedName('GET', url), url).toBeNull()
    expect(handedName('POST', `${SANDBOX_ORIGIN}/handed/${name}`)).toBeNull()
    expect(allowSandboxRequest(`${SANDBOX_ORIGIN}/handed/${name}`)).toBe(false)
    expect(SANDBOX_CSP).toContain("connect-src 'none'")
    expect(SANDBOX_CSP_HANDED.replace(`connect-src ${SANDBOX_ORIGIN}/handed/`, "connect-src 'none'")).toBe(SANDBOX_CSP)
    expect(() => new Function(INSTRUMENT_PAGE_SCRIPT)).not.toThrow()
  })

  it('is handed sound only', () => {
    const left = new Int16Array(10)
    expect(isHandedSound('electric-guitar', { left, right: null, scale: 1 / 32768 })).toBe(true)
    for (const bad of [null, { left: [1], right: null, scale: 0.1 }, { left, right: new Int16Array(3), scale: 0.1 }, { left, right: null, scale: NaN }, { left: new Int16Array(0), right: null, scale: 0.1 }]) expect(isHandedSound('x', bad)).toBe(false)
    expect(isHandedSound(7, { left, right: null, scale: 0.1 })).toBe(false)
  })
})
