import { describe, expect, it } from 'vitest'
import { createPixelDoc, parsePixelDoc, serializePixelDoc, type PixelDoc } from './format'
import { applyPixelOps } from './ops'
import { buildExport, exportCycles, flattenFrame } from './compose'
import { renderPreview } from './render'
import { parseSpriteSheet } from '../sprite'
import { applyCyclesToRgba } from '../color-cycle'
import { describeDoc } from './describe'
import { checkDocument } from './analysis'
import { buildPaletteModel } from './palette-model'

/** Water: three blues drawn in rows 1, 2, 3, 1, 2, 3 (top to bottom), plus a rock. */
function water(): PixelDoc {
  const doc = createPixelDoc({
    width: 4,
    height: 6,
    palette: [
      { name: 'deep', color: '#1d3f73', key: 'a' },
      { name: 'mid', color: '#2f6fb0', key: 'b' },
      { name: 'foam', color: '#5aa7e0', key: 'c' },
      { name: 'rock', color: '#5b4a3a', key: 'd' },
    ],
    ramps: [{ name: 'water', colors: [1, 2, 3] }],
  })
  return applyPixelOps(doc, [
    { op: 'grid', x: 0, y: 0, rows: ['aaad', 'bbbd', 'cccd', 'aaad', 'bbbd', 'cccd'] },
  ]).doc
}

describe('ramps that cycle colors (pixel documents)', () => {
  it('marks a ramp with cycleRamp, keeps it through setRamp and saves it', () => {
    let doc = water()
    const keys = doc.palette.map((p) => p.key)
    expect(keys.slice(0, 4)).toEqual(['a', 'b', 'c', 'd'])
    doc = applyPixelOps(doc, [{ op: 'cycleRamp', name: 'water', cycle: { speed: 6, unevenness: 0.2 } }]).doc
    expect(doc.ramps[0]!.cycle).toEqual({ speed: 6, mode: 'loop', unevenness: 0.2, smooth: false, reverse: false, on: true })
    doc = applyPixelOps(doc, [{ op: 'setRamp', name: 'water', colors: [3, 2, 1] }]).doc
    expect(doc.ramps[0]).toMatchObject({ colors: [3, 2, 1], cycle: { speed: 6 } })
    const parsed = parsePixelDoc(serializePixelDoc(doc))
    expect(parsed.ok && parsed.doc.ramps[0]!.cycle).toEqual(doc.ramps[0]!.cycle)
    expect(describeDoc(doc, 'water.pixel.json')).toContain('[cycles: 6 steps/s, loop, unevenness 0.2]')
    doc = applyPixelOps(doc, [{ op: 'cycleRamp', name: 'water', cycle: null }]).doc
    expect(doc.ramps[0]!.cycle).toBeUndefined()
    expect(() => applyPixelOps(doc, [{ op: 'cycleRamp', name: 'lava', cycle: {} }])).toThrow(/lava/)
  })

  it('reads older documents (no cycle) and bad cycle values without losing the ramp', () => {
    const text = serializePixelDoc(water()).replace('"colors":[1,2,3]}', '"colors":[1,2,3],"cycle":{"speed":"fast","mode":"zigzag"}}')
    const parsed = parsePixelDoc(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.ramps[0]).toMatchObject({ colors: [1, 2, 3], cycle: { speed: 8, mode: 'loop', on: true } })
    const old = parsePixelDoc(serializePixelDoc(water()))
    expect(old.ok && old.doc.ramps[0]!.cycle).toBeUndefined()
  })

  it('exports cycling ramps into the sprite sheet, in flow order', () => {
    const doc = applyPixelOps(water(), [{ op: 'cycleRamp', name: 'water', cycle: { speed: 5, reverse: true, mode: 'back-and-forth' } }]).doc
    expect(exportCycles(doc)).toEqual([{ name: 'water', colors: ['#5aa7e0', '#2f6fb0', '#1d3f73'], speed: 5, mode: 'back-and-forth', unevenness: 0, smooth: false, on: true }])
    const files = buildExport(doc, 'art/water.pixel.json')
    const sheet = parseSpriteSheet(files.sheet!.text)
    expect(sheet.ok && sheet.sheet.cycles).toEqual(exportCycles(doc))
    // Without cycling ramps the sheet text is exactly as before.
    const plain = buildExport(water(), 'art/water.pixel.json').sheet!.text
    expect(plain).not.toContain('cycles')
    expect(plain.trimEnd().endsWith('"animations": {}\n}')).toBe(true)
  })

  it('flows from the first color towards the last: a band moves down one row per step', () => {
    const doc = applyPixelOps(water(), [{ op: 'cycleRamp', name: 'water', cycle: { speed: 1 } }]).doc
    const img = flattenFrame(doc, 0)
    const at = (data: Uint8ClampedArray, y: number) => Array.from(data.slice(y * 16, y * 16 + 3))
    const deep = at(img.data, 0)
    const next = new Uint8ClampedArray(img.data)
    applyCyclesToRgba(next, exportCycles(doc), 1.5)
    // The deep row (0) is now shown one row lower (row 1); the rock column is untouched.
    expect(at(next, 1)).toEqual(deep)
    expect(Array.from(next.slice(12, 16))).toEqual(Array.from(img.data.slice(12, 16)))
  })

  it('does not call the bands of a cycling ramp banding', () => {
    // A wide waterfall: enough ramp pixels for the check, all in 1 px bands.
    let doc = createPixelDoc({ width: 12, height: 12, palette: [{ name: 'deep', color: '#1d3f73', key: 'a' }, { name: 'mid', color: '#2f6fb0', key: 'b' }, { name: 'foam', color: '#5aa7e0', key: 'c' }], ramps: [{ name: 'water', colors: [1, 2, 3] }] })
    doc = applyPixelOps(doc, [{ op: 'grid', x: 0, y: 0, rows: Array.from({ length: 12 }, (_, y) => 'abc'[y % 3]!.repeat(12)) }]).doc
    const banding = (d: PixelDoc) => checkDocument(d).issues.some((i) => i.kind === 'banding')
    expect(banding(doc)).toBe(true)
    const cycling = applyPixelOps(doc, [{ op: 'cycleRamp', name: 'water', cycle: {} }]).doc
    expect(banding(cycling)).toBe(false)
    expect(buildPaletteModel(cycling.palette.map((p) => p.color), cycling.ramps).cycling[2]).toBe(1)
  })

  it('previews the steps and the cycling pixels for the agent', () => {
    const doc = applyPixelOps(water(), [{ op: 'cycleRamp', name: 'water', cycle: {} }]).doc
    const sheet = renderPreview(doc, { mode: 'cycles' })
    expect(sheet.width).toBeGreaterThan(doc.width * 3)
    // The last panel marks the 18 water pixels (3 columns x 6 rows) in magenta.
    let magenta = 0
    for (let p = 0; p < sheet.data.length; p += 4) if (sheet.data[p] === 255 && sheet.data[p + 1] === 0 && sheet.data[p + 2] === 255) magenta++
    expect(magenta).toBeGreaterThan(0)
    const none = renderPreview(water(), { mode: 'cycles' })
    expect(none.width).toBeGreaterThan(0)
  })
})
