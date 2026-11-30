/**
 * Every pixel tool Claude has is held to the reply's limit and the user's
 * approvals: drawing, scripts, automatic fixes, animate, a redraw from a
 * reference, history. Calls run as the AI's, as engine calls do.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPixelDoc, type PixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { builtinPalette } from '@shared/pixel/palettes'
import { encodePng, decodePng } from '@shared/pixel/png'
import { runPaintScriptLocally } from '@shared/pixel/script-local'
import { setAnimationApproved, type PixelScope } from '@shared/pixel/protect'
import { connectPixel, createPixelDocFile, file, type PixelIo } from '@/store/pixel'
import { runAsAi } from '@/store/ai-edits'
import { bindTurn, holdScope, resetPixelScopes } from '@/store/pixel-scope'

const files = new Map<string, string | Uint8Array>()

vi.mock('@/store/pixel-images', () => ({
  loadProjectImage: async (path: string) => {
    const bytes = files.get(path)
    if (!(bytes instanceof Uint8Array)) throw new Error(`The image ${path} does not exist in the project.`)
    return decodePng(bytes)
  },
}))

const { pixelHandlers } = await import('./pixel-handlers')
const { pixelCraftHandlers } = await import('./pixel-craft-handlers')

const pal = builtinPalette('meadow')!
const PATH = 'art/hero.pixel.json'

function io(): PixelIo {
  return {
    list: async () => [...files.keys()].filter((p) => p.endsWith('.pixel.json')),
    read: async (p) => {
      const v = files.get(p)
      return typeof v === 'string' ? v : null
    },
    readBytes: async (p) => {
      const v = files.get(p)
      return v instanceof Uint8Array ? v : null
    },
    write: async (p, text) => {
      files.set(p, text)
      return { ok: true }
    },
    writeBytes: async (p, bytes) => {
      files.set(p, bytes)
      return { ok: true }
    },
    runScript: async (request) => ({ ok: true, output: runPaintScriptLocally(request.input, request.source, request.modules), ms: 1 }),
  }
}

function hero(): PixelDoc {
  let doc = createPixelDoc({ width: 12, height: 12, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Arm'], frames: 6, base: 'hero' })
  doc = applyPixelOps(doc, [
    ...Array.from({ length: 6 }, (_, f) => ({ op: 'rect' as const, x: 3, y: 3, w: 5, h: 6, color: 2, layer: 'Body', frames: f })),
    ...Array.from({ length: 6 }, (_, f) => ({ op: 'pixels' as const, points: [[f, 11] as [number, number]], color: 4, layer: 'Body', frames: f })),
    { op: 'rect', x: 8, y: 4, w: 2, h: 4, color: 3, layer: 'Arm', frames: 'all' },
    { op: 'setAnimation', name: 'idle', from: 0, to: 2 },
  ]).doc
  doc.export = { ...doc.export, enabled: false }
  return doc
}

let conn: ReturnType<typeof connectPixel> | null = null
afterEach(() => {
  conn?.disconnect()
  conn = null
  files.clear()
  resetPixelScopes()
})

async function setup(doc: PixelDoc, scope: PixelScope | null = null) {
  conn = connectPixel(io())
  await createPixelDocFile(PATH, doc)
  if (scope) holdScope('thread', scope)
  bindTurn('thread', 'turn-1')
}
const ai = <T,>(fn: () => T) => runAsAi(fn, undefined, { reply: 'turn-1', action: 'a' })
const approvedIdle = () => setAnimationApproved(hero(), 'idle', true)

describe('pixel tools under approvals', () => {
  it('pixel_draw, pixel_script, automatic fixes and animate are refused on approved frames', async () => {
    await setup(approvedIdle())
    const before = file(PATH)!.doc
    await expect(ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'outline', color: 'auto' }], frames: 'all', layer: 'Body', preview: false }))).rejects.toThrow(/^Left alone: frame 0 is approved by the user \(in the approved animation “idle”\)/)
    await expect(ai(() => pixelHandlers['pixel.script']({ doc: PATH, source: 'for (const f of range(6)) layer("Body", f).set(0, 0, "outline")', preview: false }))).rejects.toThrow(/approved by the user/)
    await expect(ai(() => pixelCraftHandlers['pixel.animate']({ doc: PATH, from: 0, frames: 3, at: 0, tracks: [{ layer: 'Arm', keys: [{ t: 0, dy: 0 }, { t: 1, dy: -2 }] }], preview: false } as never))).rejects.toThrow(/approved by the user/)
    expect(file(PATH)!.doc).toBe(before)
    // Outside the approved animation it works.
    await ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'pixels', points: [[0, 0]], color: 5 }], frames: 4, layer: 'Body', preview: false }))
    expect(file(PATH)!.doc).not.toBe(before)
  })

  it('animate into new frames is fine next to approved work', async () => {
    await setup(approvedIdle())
    const result = await ai(() => pixelCraftHandlers['pixel.animate']({ doc: PATH, from: 3, frames: 4, name: 'wave', tracks: [{ layer: 'Arm', keys: [{ t: 0, dy: 0 }, { t: 1, dy: -2 }] }], preview: false } as never))
    expect(result.text).toMatch(/wave/)
    expect(file(PATH)!.doc!.frames.length).toBe(10)
  })
})

describe('pixel tools under a request limit', () => {
  const limit: PixelScope = { path: PATH, frames: [4], layer: { id: 'l1', name: 'Body' }, area: { x: 2, y: 2, w: 8, h: 8 } }

  it('refuses a redraw from a reference outside the limit', async () => {
    const w = 12
    const data = new Uint8ClampedArray(w * w * 4)
    for (let i = 0; i < w * w; i++) data.set([200, 40, 40, 255], i * 4)
    files.set('refs/hero.png', encodePng({ width: w, height: w, data }))
    await setup(hero(), limit)
    await expect(ai(() => pixelHandlers['pixel.reference']({ image: 'refs/hero.png', doc: PATH, action: 'start', layer: 'Body', frame: 4 }))).rejects.toThrow(/outside the requested area/)
    await expect(ai(() => pixelHandlers['pixel.reference']({ image: 'refs/hero.png', doc: PATH, action: 'start', layer: 'Body', frame: 1 }))).rejects.toThrow(/frame 1 is outside the request/)
  })

  it('refuses timing, frame removal and palette changes outside the limit; allows them inside', async () => {
    await setup(hero(), { path: PATH, frames: [4, 5], layer: null, area: null })
    await expect(ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'setDuration', frames: 'all', duration: 200 }], preview: false }))).rejects.toThrow(/the timing of frame 0 is outside the request/)
    await expect(ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'removeFrames', frames: 1 }], preview: false }))).rejects.toThrow(/can't be removed/)
    await expect(ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'setColor', color: 2, value: '#ff00ff' }], preview: false }))).rejects.toThrow(/recolors it/)
    await expect(ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'moveFrame', from: 0, to: 3 }], preview: false }))).rejects.toThrow(/Left alone:/)
    await ai(() => pixelHandlers['pixel.apply']({ doc: PATH, ops: [{ op: 'setDuration', frames: { from: 4, to: 5 }, duration: 200 }, { op: 'addFrames', at: 6, copyOf: 5 }], preview: false }))
    expect(file(PATH)!.doc!.frames.length).toBe(7)
  })

  it('refuses the automatic fixes when they reach outside the limit', async () => {
    let doc = hero()
    // A lone speck inside the body in every frame, for the clean-up to remove.
    doc = applyPixelOps(doc, [{ op: 'pixels', points: [[5, 5]], color: 6, layer: 'Body', frames: 'all' }]).doc
    await setup(doc, { path: PATH, frames: [4], layer: null, area: null })
    await expect(ai(() => pixelCraftHandlers['pixel.check']({ doc: PATH, fix: true }))).rejects.toThrow(/frame 0 is outside the request/)
  })

  it('refuses Claude\'s undo of a step outside the limit', async () => {
    await setup(hero(), { path: PATH, frames: [4], layer: null, area: null })
    // The user's own step on frame 1, then Claude tries to undo it.
    const { applyPixel } = await import('@/store/pixel')
    applyPixel(PATH, [{ op: 'pixels', points: [[0, 0]], color: 5, layer: 'Body', frames: 1 }], { source: 'user' })
    await expect(ai(() => pixelHandlers['pixel.history']({ doc: PATH, undo: 1 }))).rejects.toThrow(/frame 1 is outside the request/)
  })
})
