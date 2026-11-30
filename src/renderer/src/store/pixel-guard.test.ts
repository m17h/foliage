/**
 * Claude's pixel changes through the live store: every path (operations,
 * paint scripts, whole-document replacements, undo and redo, files written
 * on disk during a reply) is held to the reply's limit, the user's
 * approvals and the user's locks. The user's own edits never are.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPixelDoc, serializePixelDoc, type PixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { builtinPalette } from '@shared/pixel/palettes'
import { runPaintScriptLocally } from '@shared/pixel/script-local'
import { setAnimationApproved, setFramesApproved, type PixelScope } from '@shared/pixel/protect'
import { applyPixel, connectPixel, createPixelDocFile, file, flushPixelSaves, replacePixelDoc, undoPixel, type PixelIo } from './pixel'
import { runPixelScript } from './pixel-script'
import { runAsAi } from './ai-edits'
import { bindTurn, endTurn, holdScope, resetPixelScopes, scopeForAiWrite, takeClaudeNotes, usePixelScopes } from './pixel-scope'

const pal = builtinPalette('meadow')!
const PATH = 'art/hero.pixel.json'

function fakeIo() {
  const files = new Map<string, string | Uint8Array>()
  const io: PixelIo = {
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
    runScript: async (request) => {
      try {
        return { ok: true, output: runPaintScriptLocally(request.input, request.source, request.modules), ms: 1 }
      } catch (err) {
        return { ok: false, error: (err as Error).message, ms: 1 }
      }
    },
  }
  return { io, files }
}

function hero(): PixelDoc {
  let doc = createPixelDoc({ width: 12, height: 12, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Hair'], frames: 8, base: 'hero' })
  doc = applyPixelOps(doc, Array.from({ length: 8 }, (_, f) => ({ op: 'rect' as const, x: 3, y: 3, w: 5, h: 6, color: 2, layer: 'Body', frames: f }))).doc
  doc = applyPixelOps(doc, [{ op: 'pixels', points: [[0, 0]], color: 3, layer: 'Hair', frames: 'all' }]).doc
  // A mark per frame, so frames differ (as real animation frames do).
  doc = applyPixelOps(doc, Array.from({ length: 8 }, (_, f) => ({ op: 'pixels' as const, points: [[f + 2, 11] as [number, number]], color: 4, layer: 'Body', frames: f }))).doc
  doc.export = { ...doc.export, enabled: false }
  return doc
}

const ai = <T,>(fn: () => T, reply = 'turn-1') => runAsAi(fn, undefined, { reply, action: 'a1' })
const limit = (frames: number[]): PixelScope => ({ path: PATH, frames, layer: null, area: null })

let conn: ReturnType<typeof connectPixel> | null = null
beforeEach(() => resetPixelScopes())
afterEach(() => {
  conn?.disconnect()
  conn = null
  resetPixelScopes()
})

async function setup(doc = hero()) {
  const { io, files } = fakeIo()
  conn = connectPixel(io)
  await createPixelDocFile(PATH, doc)
  return { files }
}

describe('Claude\'s pixel changes respect the reply\'s limit', () => {
  it('refuses an operation outside the limit and changes nothing, and lets the user do it', async () => {
    await setup()
    holdScope('thread', limit([4, 5]))
    bindTurn('thread', 'turn-1')
    const before = file(PATH)!.doc
    const steps = file(PATH)!.past.length
    await expect(ai(() => applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 2 }], { source: 'ai' }))).rejects.toThrow(/^Left alone: frame 2 is outside the request \(only frames 4–5 may change\); first difference at 1,1/)
    expect(file(PATH)!.doc).toBe(before)
    expect(file(PATH)!.past.length).toBe(steps)
    await ai(() => applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 4 }], { source: 'ai' }))
    expect(file(PATH)!.past.length).toBe(steps + 1)
    // The user is never limited.
    applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 2 }], { source: 'user' })
    // The refusal is kept for the studio's quiet note.
    expect(usePixelScopes.getState().refused.at(-1)?.text).toMatch(/^frame 2 is outside the request/)
  })

  it('holds paint scripts and whole-document replacements to it', async () => {
    await setup()
    holdScope('thread', limit([4]))
    bindTurn('thread', 'turn-1')
    await expect(ai(() => runPixelScript(PATH, { source: 'for (const f of range(8)) layer("Body", f).set(0, 11, "outline")', source_: 'ai' }))).rejects.toThrow(/Left alone: frame 0 is outside the request/)
    const doc = file(PATH)!.doc!
    const next = applyPixelOps(doc, [{ op: 'removeFrames', frames: 1 }]).doc
    await expect(ai(() => replacePixelDoc(PATH, next, 'AI: tidy', 'ai'))).rejects.toThrow(/frame 1 is outside the request .*can't be removed/)
  })

  it('ends with the reply, and a reply it doesn\'t belong to has none', async () => {
    await setup()
    holdScope('thread', limit([4]))
    bindTurn('thread', 'turn-1')
    // An AI change whose reply can't be told apart gets the limit in force (fails closed).
    expect(scopeForAiWrite(null)?.frames).toEqual([4])
    endTurn('turn-1')
    bindTurn('thread', 'turn-2')
    await ai(() => applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 2 }], { source: 'ai' }), 'turn-2')
    expect(scopeForAiWrite({ reply: 'turn-2', action: 'x' })).toBeNull()
  })

  it('applies a sent limit before the reply\'s start is seen', async () => {
    await setup()
    holdScope('thread', limit([4]))
    await expect(ai(() => applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 2 }], { source: 'ai' }), 'turn-unknown')).rejects.toThrow(/outside the request/)
  })
})

describe('approvals and the user\'s locks in the store', () => {
  it('refuses Claude\'s changes to approved frames but not the user\'s', async () => {
    await setup(setAnimationApproved(applyPixelOps(hero(), [{ op: 'setAnimation', name: 'walk', from: 2, to: 5 }]).doc, 'walk', true))
    await expect(ai(() => applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 3 }], { source: 'ai' }))).rejects.toThrow(/frame 3 is approved by the user \(in the approved animation “walk”\)/)
    await expect(ai(() => applyPixel(PATH, [{ op: 'setDuration', frames: 'walk', duration: 200 }], { source: 'ai' }))).rejects.toThrow(/approved/)
    await ai(() => applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 7 }], { source: 'ai' }))
    applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 3 }], { source: 'user' })
    expect(file(PATH)!.doc!.cels.l1![3]![13]).toBe(5)
  })

  it('refuses Claude\'s undo when it would change an approved frame', async () => {
    await setup()
    applyPixel(PATH, [{ op: 'pixels', points: [[1, 1]], color: 5, frames: 3 }], { source: 'user' })
    replacePixelDoc(PATH, setFramesApproved(file(PATH)!.doc!, [3], true), 'Approve frame 3', 'user')
    applyPixel(PATH, [{ op: 'pixels', points: [[2, 2]], color: 5, frames: 3 }], { source: 'user' })
    const before = file(PATH)!.doc
    await expect(ai(() => undoPixel(PATH))).rejects.toThrow(/frame 3 is approved by the user/)
    expect(file(PATH)!.doc).toBe(before)
    // The user's own undo works.
    expect(undoPixel(PATH)).toBe(1)
  })

  it('marks Claude\'s locks as its own and keeps the user\'s locks', async () => {
    await setup()
    await ai(() => applyPixel(PATH, [{ op: 'updateLayer', layer: 'Hair', locked: true }], { source: 'ai' }))
    expect(file(PATH)!.doc!.layers[1]).toMatchObject({ locked: true, lockedBy: 'ai' })
    await ai(() => applyPixel(PATH, [{ op: 'updateLayer', layer: 'Hair', locked: false }], { source: 'ai' }))
    applyPixel(PATH, [{ op: 'updateLayer', layer: 'Hair', locked: true }], { source: 'user' })
    expect(file(PATH)!.doc!.layers[1]!.lockedBy).toBeUndefined()
    await expect(ai(() => applyPixel(PATH, [{ op: 'updateLayer', layer: 'Hair', locked: false }], { source: 'ai' }))).rejects.toThrow(/locked by the user, so it can't be unlocked by the AI/)
  })
})

describe('files written on disk during a reply', () => {
  it('puts back a file that changes protected art and tells Claude; takes one that doesn\'t', async () => {
    const { files } = await setup()
    await flushPixelSaves()
    holdScope('thread', limit([4]))
    bindTurn('thread', 'turn-1')
    const kept = file(PATH)!.doc!
    const outside = applyPixelOps(kept, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Body', frames: 0 }]).doc
    files.set(PATH, serializePixelDoc(outside))
    conn!.fileChanged(PATH, 'changed')
    await new Promise((r) => setTimeout(r, 20))
    await flushPixelSaves()
    expect(file(PATH)!.doc).toBe(kept)
    expect(files.get(PATH)).toBe(serializePixelDoc(kept))
    expect(takeClaudeNotes()[0]).toMatch(/art\/hero\.pixel\.json changed on disk was put back: Left alone: frame 0 is outside the request/)
    const inside = applyPixelOps(kept, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Body', frames: 4 }]).doc
    files.set(PATH, serializePixelDoc(inside))
    conn!.fileChanged(PATH, 'changed')
    await new Promise((r) => setTimeout(r, 20))
    expect(file(PATH)!.doc!.cels.l1![4]![13]).toBe(5)
    endTurn('turn-1')
  })
})
