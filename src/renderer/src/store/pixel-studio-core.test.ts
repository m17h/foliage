/**
 * Store behaviour the Pixel Studio relies on: who made each change, the AI
 * committing during a user's stroke, palette reordering, image-only exports
 * and exports that never write over existing files.
 */
import { describe, expect, it } from 'vitest'
import { buildExport } from '@shared/pixel/compose'
import { createPixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { freeExportSettings, renameExport } from '@shared/pixel/export-names'
import { runPaintScriptLocally } from '@shared/pixel/script-local'
import {
  applyPixel,
  beginPixelGesture,
  connectPixel,
  createPixelDocFile,
  file,
  flushPixelSaves,
  onPixelChange,
  undoPixel,
  type PixelChange,
  type PixelIo,
} from './pixel'

function fakeIo(initial: Record<string, string | Uint8Array> = {}) {
  const files = new Map<string, string | Uint8Array>(Object.entries(initial))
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
    runScript: async (request) => ({ ok: true, output: runPaintScriptLocally(request.input, request.source, request.modules), ms: 1 }),
  }
  return { io, files }
}

const palette = [
  { name: 'ink', color: '#111111' },
  { name: 'red', color: '#cc3333' },
  { name: 'green', color: '#33cc33' },
]
const newDoc = (base = 'slime') => createPixelDoc({ width: 4, height: 4, palette, layers: ['Body'], base })

describe('change events say who changed what', () => {
  it('carries the source and the history label', async () => {
    const { io } = fakeIo()
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/slime.pixel.json', newDoc())
    const seen: PixelChange[] = []
    onPixelChange(path, (c) => seen.push(c))
    applyPixel(path, [{ op: 'pixels', points: [[0, 0]], color: 1 }], { source: 'ai', label: 'dot' })
    applyPixel(path, [{ op: 'pixels', points: [[1, 0]], color: 2 }], { label: 'mine' })
    undoPixel(path)
    expect(seen.map((c) => [c.reason, c.source, c.label])).toEqual([
      ['edit', 'ai', 'AI: dot'],
      ['edit', 'user', 'mine'],
      ['undo', 'user', 'mine'],
    ])
    conn.disconnect()
  })
})

describe('the AI committing during a user stroke', () => {
  it('keeps the stroke and the AI change as separate undo steps', async () => {
    const { io } = fakeIo()
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/slime.pixel.json', newDoc())
    const g = beginPixelGesture(path, 'Draw', 'user')
    g.apply([{ op: 'pixels', points: [[0, 0]], color: 1 }])
    // The AI draws while the user's button is still down.
    applyPixel(path, [{ op: 'pixels', points: [[3, 3]], color: 3 }], { source: 'ai', label: 'grass' })
    g.apply([{ op: 'pixels', points: [[1, 0]], color: 1 }])
    g.end()
    const cel = () => file(path)!.doc!.cels.l1![0]!
    expect(file(path)!.past.map((e) => `${e.source}:${e.label}`)).toEqual(['user:Draw', 'ai:AI: grass', 'user:Draw'])
    // One Undo takes back only the rest of the stroke; the AI's grass stays.
    undoPixel(path)
    expect([cel()[0], cel()[1], cel()[15]]).toEqual([1, 0, 3])
    // The next takes back the AI's change; the start of the stroke stays.
    undoPixel(path)
    expect([cel()[0], cel()[15]]).toEqual([1, 0])
    undoPixel(path)
    expect(file(path)!.doc!.cels.l1![0]).toBeNull()
    conn.disconnect()
  })

  it('cancelling the stroke keeps the AI change', async () => {
    const { io } = fakeIo()
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/slime.pixel.json', newDoc())
    const g = beginPixelGesture(path, 'Draw', 'user')
    g.apply([{ op: 'pixels', points: [[0, 0]], color: 1 }])
    applyPixel(path, [{ op: 'pixels', points: [[3, 3]], color: 3 }], { source: 'ai' })
    g.apply([{ op: 'pixels', points: [[1, 0]], color: 1 }])
    g.cancel()
    const cel = file(path)!.doc!.cels.l1![0]!
    expect([cel[0], cel[1], cel[15]]).toEqual([1, 0, 3])
    conn.disconnect()
  })
})

describe('moveColor', () => {
  it('reorders the palette; pixels and ramps follow their colors exactly', () => {
    let doc = newDoc()
    doc = applyPixelOps(doc, [{ op: 'setRamp', name: 'r', colors: [1, 2] }, { op: 'pixels', points: [[0, 0]], color: 1 }, { op: 'pixels', points: [[1, 0]], color: 3 }]).doc
    const next = applyPixelOps(doc, [{ op: 'moveColor', color: 'green', index: 1 }]).doc
    expect(next.palette.map((p) => p.name)).toEqual(['green', 'ink', 'red'])
    const cel = next.cels.l1![0]!
    expect([cel[0], cel[1]]).toEqual([2, 1])
    expect(next.ramps[0]!.colors).toEqual([2, 3])
    expect(() => applyPixelOps(doc, [{ op: 'moveColor', color: 1, index: 9 }])).toThrow(/index must be 1\.\.3/)
  })
})

describe('exports', () => {
  it('image-only exports write no sprite sheet', async () => {
    const doc = applyPixelOps(newDoc(), [{ op: 'pixels', points: [[0, 0]], color: 1 }, { op: 'setExport', imageOnly: true, image: 'arm-front.png' }]).doc
    expect(buildExport(doc, 'parts/arm-front.pixel.json').sheet).toBeNull()
    const { io, files } = fakeIo()
    const conn = connectPixel(io)
    await createPixelDocFile('parts/arm-front.pixel.json', doc, { exportOver: true })
    await flushPixelSaves()
    expect(files.has('parts/arm-front.png')).toBe(true)
    expect([...files.keys()].some((k) => k.endsWith('.sprite.json'))).toBe(false)
    conn.disconnect()
  })

  it('rejects export names that leave the document folder tree badly', () => {
    expect(() => applyPixelOps(newDoc(), [{ op: 'setExport', image: 'C:/x.png' }])).toThrow(/relative to the document/)
    expect(() => applyPixelOps(newDoc(), [{ op: 'setExport', sheet: 'x.json' }])).toThrow(/sprite\.json/)
  })

  it('a new document never writes over existing files unless asked', async () => {
    const theirs = new Uint8Array([1, 2, 3])
    const sheet = '{"mine": true}\n'
    const { io, files } = fakeIo({ 'art/slime.png': theirs, 'art/slime.sprite.json': sheet })
    const conn = connectPixel(io)
    const path = await createPixelDocFile('art/slime.pixel.json', newDoc())
    await flushPixelSaves()
    expect(files.get('art/slime.png')).toBe(theirs)
    expect(files.get('art/slime.sprite.json')).toBe(sheet)
    expect(file(path)!.doc!.export.image).toBe('slime-pixel.png')
    expect(files.has('art/slime-pixel.png')).toBe(true)
    conn.disconnect()
  })

  it('finds free names, keeping folders and the normal map convention', async () => {
    const settings = { ...newDoc().export, normalMap: 'slime_n.png' }
    expect(renameExport(settings, 'slime-pixel')).toMatchObject({ image: 'slime-pixel.png', sheet: 'slime-pixel.sprite.json', normalMap: 'slime-pixel_n.png' })
    const taken = new Set(['art/slime.png', 'art/slime-pixel_n.png'])
    const free = await freeExportSettings('art/slime.pixel.json', settings, (p) => taken.has(p))
    expect(free.image).toBe('slime-pixel-2.png')
  })
})
