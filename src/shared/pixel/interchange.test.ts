import { describe, expect, it } from 'vitest'
import { readAseprite, writeAseprite, isAseprite } from './aseprite'
import { createPixelDoc } from './format'
import { encodeGif } from './gif'
import { applyPixelOps } from './ops'
import { builtinPalette } from './palettes'
import { renderPreview } from './render'
import { BUILTIN_STYLES, builtinStyle, parsePixelStyle, styleNotes } from './styles'

const pal = builtinPalette('meadow')!
const sample = () => applyPixelOps(createPixelDoc({ width: 12, height: 10, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Eyes'], frames: 3 }), [
  { op: 'ellipse', x: 1, y: 1, w: 10, h: 8, color: 'leaf3', layer: 'Body', frames: 'all' },
  { op: 'pixels', points: [[4, 4], [7, 4]], color: 'outline', layer: 'Eyes', frames: [0, 2] },
  { op: 'setAnimation', name: 'idle', from: 0, to: 2, direction: 'pingpong' },
  { op: 'setDuration', frames: 1, duration: 250 },
  { op: 'updateLayer', layer: 'Eyes', opacity: 0.5 },
]).doc

/** Minimal GIF decoder (LZW) to check the encoder. */
function decodeGifFrames(bytes: Uint8Array): number[][] {
  let p = 6
  const w = bytes[p]! | (bytes[p + 1]! << 8)
  const h = bytes[p + 2]! | (bytes[p + 3]! << 8)
  const flags = bytes[p + 4]!
  p += 7
  if (flags & 0x80) p += 3 * (1 << ((flags & 7) + 1))
  const frames: number[][] = []
  while (p < bytes.length && bytes[p] !== 0x3b) {
    if (bytes[p] === 0x21) {
      p += 2
      while (bytes[p]) p += bytes[p]! + 1
      p++
      continue
    }
    p += 10
    const min = bytes[p++]!
    const data: number[] = []
    while (bytes[p]) {
      const n = bytes[p++]!
      for (let i = 0; i < n; i++) data.push(bytes[p++]!)
    }
    p++
    const clear = 1 << min
    let size = min + 1
    let dict: number[][] = []
    const reset = () => {
      dict = Array.from({ length: clear + 2 }, (_, i) => [i])
      size = min + 1
    }
    reset()
    const out: number[] = []
    let bit = 0
    let prev: number[] | null = null
    for (;;) {
      let code = 0
      for (let i = 0; i < size; i++) code |= ((data[(bit + i) >> 3]! >> ((bit + i) & 7)) & 1) << i
      bit += size
      if (code === clear) {
        reset()
        prev = null
        continue
      }
      if (code === clear + 1) break
      const entry: number[] = code < dict.length ? dict[code]! : [...prev!, prev![0]!]
      out.push(...entry)
      if (prev) dict.push([...prev, entry[0]!])
      if (dict.length === 1 << size && size < 12) size++
      prev = entry
    }
    expect(out.length).toBe(w * h)
    frames.push(out)
  }
  return frames
}

describe('interchange', () => {
  it('round-trips documents through Aseprite files: layers, frames, durations, tags, palette', () => {
    const doc = sample()
    const bytes = writeAseprite(doc)
    expect(isAseprite(bytes)).toBe(true)
    const { doc: back, warnings } = readAseprite(bytes)
    expect(warnings).toEqual([])
    expect([back.width, back.height, back.frames.length]).toEqual([12, 10, 3])
    expect(back.layers.map((l) => [l.name, l.opacity])).toEqual([['Body', 1], ['Eyes', 128 / 255]])
    expect(back.frames.map((f) => f.duration)).toEqual([100, 250, 100])
    expect(back.animations).toEqual([{ name: 'idle', from: 0, to: 2, loop: true, direction: 'pingpong' }])
    expect(back.palette.length).toBe(doc.palette.length)
    expect(Array.from(back.cels.l1![1]!)).toEqual(Array.from(doc.cels.l1![1]!))
    expect(back.cels.l2![1]).toBeNull()
    expect(() => readAseprite(bytes.slice(0, 200))).toThrow(/truncated|damaged/)
  })

  it('encodes animated GIFs that decode to the same pixels', () => {
    const doc = sample()
    const frames = doc.frames.map((_, f) => renderPreview(doc, { mode: 'frame', frames: [f], coords: false, scale: 1 }))
    const small = frames.map((f) => ({ width: f.width, height: f.height, data: f.data }))
    const gif = encodeGif(small, { delays: [100, 250, 100] })
    expect(String.fromCharCode(...gif.slice(0, 6))).toBe('GIF89a')
    const decoded = decodeGifFrames(gif)
    expect(decoded.length).toBe(3)
    // Same pixel -> same index, different -> different (palette order is the encoder's).
    const a = small[0]!.data
    const idx = decoded[0]!
    for (let i = 1; i < idx.length; i++) {
      const same = a[i * 4] === a[0] && a[i * 4 + 1] === a[1] && a[i * 4 + 2] === a[2]
      if (a[i * 4 + 3]! >= 128 && a[3]! >= 128) expect(idx[i] === idx[0]).toBe(same)
    }
  })

  it('ships distinct built-in styles and reads project styles', () => {
    expect(BUILTIN_STYLES.length).toBeGreaterThanOrEqual(5)
    expect(new Set(BUILTIN_STYLES.map((s) => s.view))).toEqual(new Set(['side', 'topdown', 'isometric']))
    for (const s of BUILTIN_STYLES) expect(builtinPalette(s.palette as string)).toBeDefined()
    expect(styleNotes(builtinStyle('old-school-rpg')!)).toContain('topdown')
    const parsed = parsePixelStyle(JSON.stringify({ name: 'mine', palette: 'art/hero.pixel.json', sizes: { character: [24, 32], item: 16, tile: [16, 16] } }))
    expect(parsed.ok && parsed.style.outline).toBe('auto')
    expect(parsePixelStyle('{"name": 1}').ok).toBe(false)
  })
})

describe('parts for layered characters', () => {
  it('hands tagged layers over as cropped RGBA parts with their canvas position', async () => {
    const { pixelDocParts } = await import('./parts')
    const doc = applyPixelOps(sample(), [{ op: 'updateLayer', layer: 'Eyes', tags: ['part:eyes'] }]).doc
    const parts = pixelDocParts(doc, { frame: 0 })
    expect(parts.map((p) => p.name)).toEqual(['eyes'])
    expect(parts[0]!.rect).toEqual({ x: 4, y: 4, w: 4, h: 1 })
    expect(parts[0]!.image.width).toBe(4)
    expect(pixelDocParts(sample(), { frame: 0 }).map((p) => p.name)).toEqual(['Body', 'Eyes'])
  })
})
