import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPixelDoc, parsePixelDoc, serializePixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { builtinPalette } from '@shared/pixel/palettes'
import { buildExport } from '@shared/pixel/compose'
import { decodePng } from '@shared/pixel/png'
import { runPaintScriptLocally } from '@shared/pixel/script-local'
import {
  applyPixel,
  beginPixelGesture,
  connectPixel,
  createPixelDocFile,
  file,
  flushPixelSaves,
  onPixelChange,
  openPixelDoc,
  redoPixel,
  undoPixel,
  type PixelChange,
  type PixelIo,
} from './pixel'
import { runPixelScript } from './pixel-script'

const pal = builtinPalette('meadow')!

function fakeIo(initial: Record<string, string> = {}) {
  const files = new Map<string, string | Uint8Array>(Object.entries(initial))
  const writes: string[] = []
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
      writes.push(p)
      return { ok: true }
    },
    writeBytes: async (p, bytes) => {
      files.set(p, bytes)
      writes.push(p)
      return { ok: true }
    },
    // The real app runs scripts in the sandbox; tests run the same runtime in-process.
    runScript: async (request) => {
      try {
        return { ok: true, output: runPaintScriptLocally(request.input, request.source, request.modules), ms: 1 }
      } catch (err) {
        return { ok: false, error: (err as Error).message, ms: 1 }
      }
    },
  }
  return { io, files, writes }
}

const newDoc = () => createPixelDoc({ width: 8, height: 8, palette: pal.colors, ramps: pal.ramps, layers: ['Body'], frames: 2, base: 'slime' })

afterEach(() => {
  vi.useRealTimers()
})

describe('pixel store', () => {
  it('creates, edits as undoable steps, saves and exports on flush', async () => {
    const { io, files, writes } = fakeIo()
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/slime.pixel.json', newDoc())
    expect(files.has(path)).toBe(true)
    const changes: PixelChange[] = []
    onPixelChange(path, (c) => changes.push(c))
    applyPixel(path, [{ op: 'rect', x: 1, y: 1, w: 3, h: 2, color: 'leaf3' }], { source: 'ai' })
    expect(file(path)!.past.at(-1)!.label).toMatch(/^AI: rect/)
    expect(changes.at(-1)!.cels).toEqual([{ layer: 'l1', frame: 0, rect: { x: 1, y: 1, w: 3, h: 2 } }])
    expect(file(path)!.dirty).toBe(true)
    await flushPixelSaves()
    expect(file(path)!.dirty).toBe(false)
    const saved = parsePixelDoc(files.get(path) as string)
    expect(saved.ok && saved.doc.cels.l1![0]![9]).toBe(pal.colors.findIndex((c) => c.name === 'leaf3') + 1)
    // The export: sheet PNG with both frames, then the sheet pointing at it.
    expect(decodePng(files.get('art/slime.png') as Uint8Array).width).toBe(16)
    expect(writes.indexOf('art/slime.png')).toBeLessThan(writes.indexOf('art/slime.sprite.json'))
    // Unchanged export is not rewritten.
    const before = writes.length
    applyPixel(path, [{ op: 'setNotes', notes: 'green slime' }])
    await flushPixelSaves()
    expect(writes.slice(before)).toEqual([path])
    // Undo and redo.
    expect(undoPixel(path)).toBe(1)
    expect(file(path)!.doc!.notes).toBe('')
    expect(redoPixel(path)).toBe(1)
    expect(file(path)!.doc!.notes).toBe('green slime')
    conn.disconnect()
  })

  it('makes a gesture one undo step and can cancel it', async () => {
    const { io } = fakeIo()
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/g.pixel.json', newDoc())
    const steps = file(path)!.past.length
    const g = beginPixelGesture(path, 'Brush')
    for (let x = 0; x < 5; x++) g.apply([{ op: 'pixels', points: [[x, 0]], color: 'red3' }])
    expect(file(path)!.doc!.cels.l1![0]!.slice(0, 5).every((v) => v > 0)).toBe(true)
    g.end()
    expect(file(path)!.past.length).toBe(steps + 1)
    const c = beginPixelGesture(path, 'Brush')
    c.apply([{ op: 'pixels', points: [[7, 7]], color: 'red3' }])
    c.cancel()
    expect(file(path)!.doc!.cels.l1![0]![63]).toBe(0)
    expect(file(path)!.past.length).toBe(steps + 1)
    conn.disconnect()
  })

  it('ignores its own echoes, reloads outside edits as a step and merges unsaved work', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const initial = applyPixelOps(newDoc(), [{ op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 'leaf3' }]).doc
    const { io, files } = fakeIo({ 'art/m.pixel.json': serializePixelDoc(initial) })
    const conn = connectPixel(io)
    const path = 'art/m.pixel.json'
    await openPixelDoc(path)
    applyPixel(path, [{ op: 'pixels', points: [[5, 5]], color: 'red3' }])
    await flushPixelSaves()
    const steps = file(path)!.past.length
    conn.fileChanged(path, 'changed')
    await vi.advanceTimersByTimeAsync(10)
    expect(file(path)!.past.length).toBe(steps)
    // Someone else (an agent editing the file) changes frame 1 while we have an unsaved edit on frame 0.
    applyPixel(path, [{ op: 'pixels', points: [[6, 6]], color: 'sky3' }])
    const theirs = applyPixelOps(parsePixelDoc(files.get(path) as string).ok ? (parsePixelDoc(files.get(path) as string) as { doc: typeof initial }).doc : initial,
      [{ op: 'pixels', points: [[1, 7]], color: 'gold3', frames: 1 }]).doc
    files.set(path, serializePixelDoc(theirs))
    conn.fileChanged(path, 'changed')
    await vi.advanceTimersByTimeAsync(10)
    const doc = file(path)!.doc!
    expect(doc.cels.l1![0]![6 * 8 + 6]).toBe(pal.colors.findIndex((c) => c.name === 'sky3') + 1)
    expect(doc.cels.l1![1]![7 * 8 + 1]).toBe(pal.colors.findIndex((c) => c.name === 'gold3') + 1)
    expect(file(path)!.past.at(-1)!.label).toBe('Changes from the file')
    conn.disconnect()
  })

  it('runs paint scripts as one step and keeps the script with the document', async () => {
    const { io } = fakeIo({ 'parts/blob.paint.js': 'function blob(c) { c.circle(4, 4, 3, "leaf3") }' })
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/s.pixel.json', newDoc())
    const steps = file(path)!.past.length
    const run = await runPixelScript(path, { source: 'blob(layer("Body"))\nfor (const f of range(4)) layer("Eyes", f).set(3, 3, "outline")', uses: ['parts/blob.paint.js'], name: 'slime' })
    const doc = file(path)!.doc!
    expect(file(path)!.past.length).toBe(steps + 1)
    expect(doc.frames.length).toBe(4)
    expect(doc.layers.map((l) => l.name)).toEqual(['Body', 'Eyes'])
    expect(doc.scripts).toEqual([expect.objectContaining({ id: 's1', name: 'slime', uses: ['parts/blob.paint.js'], layers: ['l1', 'l2'] })])
    expect(run.summary.join(' ')).toMatch(/Script saved as s1/)
    // Re-run the saved script with an edit.
    await runPixelScript(path, { script: 's1', source: 'blob(layer("Body"))' })
    expect(file(path)!.doc!.scripts.length).toBe(1)
    await expect(runPixelScript(path, { source: 'layer("Body").rect(0,0,1,1,"nope")' })).rejects.toThrow(/script:1: unknown color/)
    conn.disconnect()
  })

  it('handles a large document quickly (256x256, 20 layers, 64 frames)', async () => {
    const { io } = fakeIo()
    const conn = connectPixel(io)
    let doc = createPixelDoc({ width: 256, height: 256, palette: pal.colors, ramps: pal.ramps, layers: Array.from({ length: 20 }, (_, i) => `L${i}`), frames: 64, base: 'big' })
    const t0 = performance.now()
    doc = applyPixelOps(doc, doc.layers.map((l, i) => ({ op: 'ellipse' as const, x: i * 4, y: i * 4, w: 120, h: 90, color: 'leaf3', layer: l.id, frames: 'all' as const }))).doc
    const fillMs = performance.now() - t0
    const path = await createPixelDocFile('art/big.pixel.json', doc)
    const t1 = performance.now()
    applyPixel(path, [{ op: 'line', from: [0, 0], to: [255, 255], color: 'red3', layer: 'L5', frames: 10 }])
    const editMs = performance.now() - t1
    const t2 = performance.now()
    const text = serializePixelDoc(file(path)!.doc!)
    const saveMs = performance.now() - t2
    const t3 = performance.now()
    const parsed = parsePixelDoc(text)
    const loadMs = performance.now() - t3
    expect(parsed.ok).toBe(true)
    console.log(`[perf] 256x256x20x64: fill all ${fillMs.toFixed(0)} ms, one stroke ${editMs.toFixed(1)} ms, serialize after edit ${saveMs.toFixed(0)} ms, parse ${loadMs.toFixed(0)} ms, file ${(text.length / 1024).toFixed(0)} KB`)
    // Worst case: every cel different (first save encodes all 1280 cels), then the export.
    let distinct = doc
    distinct = applyPixelOps(distinct, Array.from({ length: 64 }, (_, f) => ({ op: 'shift' as const, dx: f % 7, dy: f % 5, wrap: true, frames: f, layer: 'L0' }))).doc
    for (const l of distinct.layers.slice(1)) distinct = applyPixelOps(distinct, Array.from({ length: 64 }, (_, f) => ({ op: 'pixels' as const, points: [[f, l.name.length * 3] as [number, number]], color: 'red3', frames: f, layer: l.id }))).doc
    const t4 = performance.now()
    const big = serializePixelDoc(distinct)
    const firstSaveMs = performance.now() - t4
    const t5 = performance.now()
    const files = buildExport({ ...distinct, export: { ...distinct.export, normalMap: 'big_n.png' } }, 'art/big.pixel.json')
    const exportMs = performance.now() - t5
    console.log(`[perf] all cels distinct: first save ${firstSaveMs.toFixed(0)} ms (${(big.length / 1024).toFixed(0)} KB), export sheet + normal map ${exportMs.toFixed(0)} ms (${(files.image.bytes.length / 1024).toFixed(0)} KB + ${(files.normal!.bytes.length / 1024).toFixed(0)} KB)`)
    expect(editMs).toBeLessThan(100)
    conn.disconnect()
  }, 120_000)
})
