import { describe, expect, it } from 'vitest'
import { bytesToBase64 } from '@shared/pixel/base64'
import { createPixelDoc } from '@shared/pixel/format'
import { builtinPalette } from '@shared/pixel/palettes'
import { runPaintScriptLocally } from '@shared/pixel/script-local'
import { mapScriptLine, wrapScript, type PaintInput } from '@shared/pixel/script-runtime'
import { SANDBOX_CSP, SANDBOX_ORIGIN, SANDBOX_PAGE_SCRIPT, allowSandboxRequest, decodeOutput, describeSandboxError, routeSandboxRequest } from './policy'

const pal = builtinPalette('meadow')!
const doc = createPixelDoc({ width: 16, height: 16, palette: pal.colors, ramps: pal.ramps, layers: ['Body'] })
const input = (overrides: Partial<PaintInput> = {}): PaintInput => ({
  width: 16, height: 16, frameCount: 1, durations: [100], palette: doc.palette, ramps: doc.ramps, light: [-1, -1],
  layers: doc.layers.map((l) => ({ id: l.id, name: l.name, tags: [] })), cels: [], seed: 7, maxFrames: 256, maxLayers: 64, maxColors: 255, ...overrides,
})

describe('paint sandbox policy', () => {
  it('serves only the sandbox page, its script and the runtime', () => {
    expect(routeSandboxRequest('GET', `${SANDBOX_ORIGIN}/index.html`)).toBe('page')
    expect(routeSandboxRequest('GET', `${SANDBOX_ORIGIN}/index.js`)).toBe('page-script')
    expect(routeSandboxRequest('GET', `${SANDBOX_ORIGIN}/runtime.js`)).toBe('runtime')
    for (const url of [`${SANDBOX_ORIGIN}/other.js`, `${SANDBOX_ORIGIN}/index.html?x=1`, 'https://example.com/index.html', 'https://foliage-paint.invalid.evil.com/index.html',
      `https://user:pw@foliage-paint.invalid/index.html`, 'http://foliage-paint.invalid/index.html', 'file:///C:/Windows/win.ini', 'age-game://game/project/x.png']) {
      expect(routeSandboxRequest('GET', url)).toBeNull()
      expect(allowSandboxRequest(url)).toBe(false)
    }
    expect(routeSandboxRequest('POST', `${SANDBOX_ORIGIN}/index.html`)).toBeNull()
    expect(allowSandboxRequest(`blob:${SANDBOX_ORIGIN}/5b3c`)).toBe(true)
    expect(allowSandboxRequest('blob:https://example.com/5b3c')).toBe(false)
  })

  it('forbids network, eval and frames in the page and its workers', () => {
    expect(SANDBOX_CSP).toContain("default-src 'none'")
    expect(SANDBOX_CSP).toContain("connect-src 'none'")
    expect(SANDBOX_CSP).toContain("script-src 'self' blob:")
    expect(SANDBOX_CSP).not.toMatch(/unsafe-eval|unsafe-inline|\*/)
    // The page runs each job in a fresh worker and terminates it at the deadline.
    expect(SANDBOX_PAGE_SCRIPT).toContain('new Worker(url)')
    expect(SANDBOX_PAGE_SCRIPT).toContain("finish({ ok: false, error: 'timeout' })")
    expect(SANDBOX_PAGE_SCRIPT).toContain('worker.terminate()')
  })

  it('validates and limits what the sandbox returns', () => {
    const out = decodeOutput({
      cels: [{ layer: 'Body'.repeat(50), frame: '3', data: bytesToBase64(new Uint8Array([1, 2, 3])) }],
      newLayers: Array.from({ length: 100 }, (_, i) => ({ name: `L${i}`, tags: ['a'] })),
      frameCount: 9999,
      durations: [{ frame: 1, ms: 1 }],
      animations: [{ name: 'run', from: -4, to: 2, loop: 'yes', direction: 'sideways' }],
      logs: ['x'.repeat(5000)],
      extra: 'ignored',
    })
    expect(out.cels[0]!.layer.length).toBe(80)
    expect(out.cels[0]!.frame).toBe(3)
    expect(Array.from(out.cels[0]!.data)).toEqual([1, 2, 3])
    expect(out.newLayers.length).toBe(64)
    expect(out.frameCount).toBe(256)
    expect(out.durations[0]!.ms).toBe(10)
    expect(out.animations[0]).toEqual({ name: 'run', from: 0, to: 2, loop: true, direction: 'forward' })
    expect(out.logs[0]!.length).toBe(500)
    expect(() => decodeOutput({ cels: Array.from({ length: 2000 }, () => ({ layer: 'a', frame: 0, data: bytesToBase64(new Uint8Array(64 * 1024)) })) })).toThrow(/too much/)
  })

  it('reports errors at the line of the script', () => {
    const { map } = wrapScript('const a = 1\nfoo()\n', [{ path: 'parts/hero.paint.js', source: 'function arm() {}\n' }])
    const scriptLine2 = map[1]!.from + 1
    expect(mapScriptLine(scriptLine2, map)).toBe('script:2')
    expect(mapScriptLine(map[0]!.from, map)).toBe('parts/hero.paint.js:1')
    // Runtime errors: the blob frame (line + 1 for the importScripts line the page adds).
    const message = describeSandboxError({ error: 'foo is not defined', stack: `ReferenceError: foo is not defined\n    at blob:${SANDBOX_ORIGIN}/abc:${scriptLine2 + 1}:1` }, (l) => mapScriptLine(l, map), 5000)
    expect(message).toBe('script:2: foo is not defined')
    expect(describeSandboxError({ error: 'Uncaught SyntaxError: Unexpected token', line: scriptLine2 + 1, syntax: true }, (l) => mapScriptLine(l, map), 5000)).toBe('script:2: SyntaxError: Unexpected token')
    expect(describeSandboxError({ error: 'timeout' }, () => null, 2500)).toMatch(/longer than 2.5 s/)
  })
})

describe('paint script runtime', () => {
  const source = `
    const body = layer('Body')
    body.ellipse(2, 2, 12, 12, 'leaf3').shade().outline('auto')
    for (const f of range(3)) layer('Glow', f).set(Math.floor(random() * 16), f, 'gold3')
    animation('pulse', 0, 2, { fps: 8 })
    log('done', W, H)
  `
  it('draws layers and frames, creates layers, sets animations and logs', () => {
    const out = runPaintScriptLocally(input(), source)
    expect(out.cels.map((c) => `${c.layer}:${c.frame}`)).toEqual(['Body:0', 'Glow:0', 'Glow:1', 'Glow:2'])
    expect(out.newLayers).toEqual([{ name: 'Glow', tags: [] }])
    expect(out.frameCount).toBe(3)
    expect(out.animations).toEqual([{ name: 'pulse', from: 0, to: 2, loop: true, direction: 'forward' }])
    expect(out.durations.map((d) => d.ms)).toEqual([125, 125, 125])
    expect(out.logs).toEqual(['done 16 16'])
    expect(out.cels[0]!.data.some((v) => v === pal.colors.findIndex((c) => c.name === 'leaf1') + 1)).toBe(true)
  })

  it('is deterministic for a seed (Math.random included) and differs between seeds', () => {
    const s = `const g = layer('Body'); for (let i = 0; i < 40; i++) g.set(Math.floor(Math.random() * 16), Math.floor(random() * 16), 'red3'); g.set(3, 3, noise(3, 3) > 0.5 ? 'sky3' : 'sky1')`
    const a = runPaintScriptLocally(input(), s).cels[0]!.data
    const b = runPaintScriptLocally(input(), s).cels[0]!.data
    const c = runPaintScriptLocally(input({ seed: 8 }), s).cels[0]!.data
    expect(Array.from(a)).toEqual(Array.from(b))
    expect(Array.from(a)).not.toEqual(Array.from(c))
  })

  it('lets scripts name their own variables like the API, read existing pixels and keep them', () => {
    const existing = new Uint8Array(256)
    existing[0] = 2
    const out = runPaintScriptLocally(input({ cels: [{ layer: 'l1', frame: 0, data: existing }] }), `
      const iso = 3, light = 'x', range = [1]
      const before = read('Body')
      const g = layer('Body', 0, { keep: true })
      g.set(1, 0, before.get(0, 0))
    `)
    expect(Array.from(out.cels[0]!.data.slice(0, 2))).toEqual([2, 2])
  })

  it('reports script errors with their line and bad arguments readably', () => {
    expect(() => runPaintScriptLocally(input(), `layer('Body')\nlayer('Body').rect(0, 0, 2, 2, 'nope')`)).toThrow(/script:2: unknown color "nope"/)
    expect(() => runPaintScriptLocally(input(), 'layer(')).toThrow(/Syntax error/)
    expect(() => runPaintScriptLocally(input(), `layer('Body', 999)`)).toThrow(/frame 999 is out of range/)
  })

  it('shares paint modules: functions defined in a module are available to the script', () => {
    const out = runPaintScriptLocally(input(), `drawBlob(layer('Body'), 4)`, [{ path: 'parts/blob.paint.js', source: 'function drawBlob(c, r) { c.circle(8, 8, r, "leaf3") }' }])
    expect(out.cels[0]!.data.filter(Boolean).length).toBeGreaterThan(20)
  })
})
