/**
 * Regression: importing a user's image must never write over it, nor over a
 * sprite sheet made for it (pixel_create from a source used to export "<name>.png" next to
 * "<name>.png").
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GUIDE_FILE, serializeGuide } from '@shared/art-guide'
import { decodePng, encodePng } from '@shared/pixel/png'
import { runPaintScriptLocally } from '@shared/pixel/script-local'
import { connectPixel, file, flushPixelSaves, type PixelIo } from '@/store/pixel'

const files = new Map<string, string | Uint8Array>()

vi.mock('@/store/pixel-images', () => ({
  loadProjectImage: async (path: string) => {
    const bytes = files.get(path)
    if (!(bytes instanceof Uint8Array)) throw new Error(`The image ${path} does not exist in the project.`)
    return decodePng(bytes)
  },
}))

const { pixelHandlers } = await import('./pixel-handlers')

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

function picture(): Uint8Array {
  const w = 6
  const h = 6
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set(i % 3 ? [200, 40, 40, 255] : [20, 20, 30, 255], i * 4)
  return encodePng({ width: w, height: h, data })
}

afterEach(() => files.clear())

describe('project pixel defaults', () => {
  it('uses the game style for new art and generators, leaving overrides, imported colors and existing pictures intact', async () => {
    const { pixelCraftHandlers } = await import('./pixel-craft-handlers')
    const conn = connectPixel(io())
    try {
      const create = pixelHandlers['pixel.create']
      files.set(GUIDE_FILE, serializeGuide({ style: 'handheld' }))
      await create({ path: 'art/moss', width: 16, height: 16 })
      await pixelCraftHandlers['pixel.generate']({ kind: 'texture', texture: 'grass', path: 'art/grass', size: 8, variants: 1 })
      for (const name of ['art/moss.pixel.json', 'art/grass.pixel.json']) {
        expect(file(name)?.doc?.palette).toHaveLength(4)
        expect(file(name)?.doc?.export.pixelsPerUnit).toBe(8)
      }
      const hand = await pixelHandlers['pixel.inspect']({ doc: 'art/moss' })
      expect(hand.text).toContain('Scale matches')
      await create({ path: 'art/plain', width: 16, height: 16, palette: 'meadow' })
      expect(file('art/plain.pixel.json')?.doc?.export.pixelsPerUnit).toBe(16)
      await create({ path: 'art/neon', width: 16, height: 16, style: 'modern-indie' })
      expect(file('art/neon.pixel.json')?.doc?.notes).toContain('modern-indie')
      files.set('art/coin.png', picture())
      await pixelHandlers['pixel.import']({ source: 'art/coin.png', path: 'art/import.pixel.json' })
      expect(file('art/import.pixel.json')?.doc?.palette).toHaveLength(2)
      files.set(GUIDE_FILE, serializeGuide({ style: 'modern-indie' }))
      await create({ path: 'art/moss', width: 32, height: 32 })
      expect(file('art/moss.pixel.json')?.doc?.palette).toHaveLength(4)
      expect((await pixelHandlers['pixel.inspect']({ doc: 'art/moss' })).text).toContain('Scale differs')
      await flushPixelSaves()
    } finally { conn.disconnect() }
  })
})

describe('pixel.import keeps the user’s files', () => {
  it('importing hero.png leaves hero.png and an existing hero.sprite.json byte-identical', async () => {
    const png = picture()
    const sheet = '{ "format": "foliage.sprite", "version": 1, "image": "hero.png", "animations": {} }\n'
    files.set('art/hero.png', png)
    files.set('art/hero.sprite.json', sheet)
    const before = png.slice()
    const conn = connectPixel(io())
    const result = await pixelHandlers['pixel.import']({ source: 'art/hero.png' })
    await flushPixelSaves()
    expect(files.get('art/hero.png')).toEqual(before)
    expect(files.get('art/hero.sprite.json')).toBe(sheet)
    // The document and its export got names of their own.
    expect(result.text).toContain('art/hero-pixel.pixel.json')
    expect(files.has('art/hero-pixel.png')).toBe(true)
    expect(files.has('art/hero-pixel.sprite.json')).toBe(true)
    conn.disconnect()
  })

  it('writes back into the source only when asked, and can skip the sheet', async () => {
    files.set('parts/arm.png', picture())
    const conn = connectPixel(io())
    await pixelHandlers['pixel.import']({ source: 'parts/arm.png', path: 'parts/arm-art.pixel.json', export: { image: 'arm.png', imageOnly: true } })
    await flushPixelSaves()
    expect(file('parts/arm-art.pixel.json')!.doc!.export).toMatchObject({ image: 'arm.png', imageOnly: true })
    expect([...files.keys()].filter((k) => k.endsWith('.sprite.json'))).toEqual([])
    // Same pixels written back (an exact conversion).
    expect(decodePng(files.get('parts/arm.png') as Uint8Array).data).toEqual(decodePng(picture()).data)
    conn.disconnect()
  })
})

describe('pixel.parts', () => {
  it('names part images relative to the character file create_character expects', async () => {
    const { createPixelDoc } = await import('@shared/pixel/format')
    const { applyPixelOps } = await import('@shared/pixel/ops')
    const { createPixelDocFile } = await import('@/store/pixel')
    const { pixelCraftHandlers } = await import('./pixel-craft-handlers')
    const conn = connectPixel(io())
    let doc = createPixelDoc({ width: 8, height: 8, palette: [{ name: 'ink', color: '#111111' }], layers: ['Body', 'Head'], base: 'slime' })
    doc = applyPixelOps(doc, [
      { op: 'updateLayer', layer: 'Body', tags: ['part:body'] },
      { op: 'updateLayer', layer: 'Head', tags: ['part:head'] },
      { op: 'rect', x: 2, y: 4, w: 4, h: 4, color: 1, layer: 'Body' },
      { op: 'rect', x: 3, y: 1, w: 2, h: 3, color: 1, layer: 'Head' },
    ]).doc
    await createPixelDocFile('art/slime.pixel.json', doc)
    const result = await pixelCraftHandlers['pixel.parts']({ doc: 'art/slime.pixel.json' })
    const call = result.data!.createCharacter as { path: string; parts: { image: string }[] }
    expect(call.path).toBe('art/slime.rig.json')
    expect(call.parts.map((p) => p.image).sort()).toEqual(['slime-parts/body.png', 'slime-parts/head.png'])
    expect(files.has('art/slime-parts/head.png')).toBe(true)
    conn.disconnect()
  })
})
