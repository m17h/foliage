import { describe, expect, it } from 'vitest'
import { animateParts, ease, poseAt } from './animate'
import { parseHex } from './color'
import { buildExport } from './compose'
import { checkRasterCraft, cleanupRaster, craftReport, deflickerCels } from './craft'
import { addDirectionalClips, directionPlan, sheetDirections } from './directions'
import { createPixelDoc, type PixelDoc } from './format'
import { EFFECT_KINDS, makeEffect } from './fx'
import { applyPixelOps, setCels } from './ops'
import { buildPaletteModel } from './palette-model'
import { builtinPalette } from './palettes'
import { polishRaster } from './polish'
import { createRaster } from './raster'
import { autotileSet, blobMasks, checkTileSeams, makeTexture, paintTileMap, tilesetJson } from './tiles'

const pal = builtinPalette('meadow')!
const model = buildPaletteModel(pal.colors.map((c) => parseHex(c.color)), pal.ramps)
const ramp = (name: string) => pal.ramps.find((r) => r.name === name)!.colors
const docWith = (layers = ['Body']) => createPixelDoc({ width: 24, height: 24, palette: pal.colors, ramps: pal.ramps, layers })

/** A disc whose lightness follows the distance to its edge: pillow shading. */
function pillowDisc() {
  const r = createRaster(24, 24)
  const red = ramp('red')
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const d = Math.hypot(x - 11.5, y - 11.5)
    if (d < 10) r.data[y * 24 + x] = red[Math.min(red.length - 1, Math.floor((10 - d) / 2.6))]!
  }
  return r
}

describe('craft checks', () => {
  it('reports pillow shading, orphans and banding with rule ids and fix types', () => {
    const r = pillowDisc()
    r.data[5 * 24 + 11] = ramp('leaf')[1]!
    const { findings } = checkRasterCraft(r, model, { light: [-1, -1] })
    const ids = findings.map((f) => f.id)
    expect(ids).toContain('L6')
    expect(ids).toContain('L1')
    expect(findings.find((f) => f.id === 'L1')!.fix).toBe('auto')
  })

  it('cleans orphans automatically and is idempotent', () => {
    const r = pillowDisc()
    r.data[6 * 24 + 12] = ramp('leaf')[3]!
    expect(cleanupRaster(r, model)).toBeGreaterThan(0)
    const again = r.data.slice()
    expect(cleanupRaster(r, model)).toBe(0)
    expect(r.data).toEqual(again)
  })

  it('finds and repairs A-B-A flicker in a clip', () => {
    let doc = docWith()
    doc = applyPixelOps(doc, [{ op: 'addFrames', count: 3, copyOf: 0 }, { op: 'setAnimation', name: 'idle', from: 0, to: 3 }]).doc
    const base = pillowDisc().data
    const flick = base.slice()
    for (const [x, y] of [[12, 12], [8, 14], [15, 9]]) flick[y! * 24 + x!] = ramp('leaf')[0]!
    doc = setCels(doc, [0, 1, 2, 3].map((f) => ({ layer: 'l1', frame: f, data: f === 2 ? flick : base }))).doc
    expect(craftReport(doc).findings.some((f) => f.id === 'A2')).toBe(true)
    const fixed = deflickerCels(doc, 'l1', [0, 1, 2, 3])
    expect(fixed.map((u) => u.frame)).toEqual([2])
    expect(fixed[0]!.data).toEqual(base)
  })
})

describe('polish', () => {
  it('re-shades pillow shading from the light and keeps the silhouette', () => {
    const r = pillowDisc()
    const before = r.data.map((v) => (v ? 1 : 0))
    const res = polishRaster(r, model, { light: [-1, -1], outline: 'none' })
    expect(res.changed).toBeGreaterThan(0)
    expect(r.data.map((v) => (v ? 1 : 0))).toEqual(before)
    // Top-left is lighter than bottom-right after polishing.
    const L = (x: number, y: number) => model.light[r.data[y * 24 + x]!]!
    expect(L(7, 7)).toBeGreaterThan(L(16, 16))
    const after = checkRasterCraft(r, model, { light: [-1, -1] }).findings.map((f) => f.id)
    expect(after).not.toContain('L6')
  })

  it('works as a document op and adds a selective outline when there is room', () => {
    let doc = docWith()
    doc = setCels(doc, [{ layer: 'l1', frame: 0, data: pillowDisc().data }]).doc
    const res = applyPixelOps(doc, [{ op: 'polish' }])
    expect(res.pixels).toBeGreaterThan(0)
  })
})

describe('animation by parts', () => {
  it('moves parts rigidly: whole-pixel moves keep every pixel of the part identical', () => {
    let doc = docWith(['Body', 'Eyes'])
    doc = applyPixelOps(doc, [
      { op: 'ellipse', x: 4, y: 6, w: 16, h: 14, color: 'red3', fill: true, layer: 'Body' },
      { op: 'pixels', points: [[9, 11], [14, 11]], color: 'outline', layer: 'Eyes' },
    ]).doc
    const res = animateParts(doc, { frames: 4, name: 'bob', tracks: [{ layer: 'Body', keys: [{ frame: 0, dy: 0, ease: 'linear' }, { frame: 2, dy: 2, ease: 'linear' }], subpixel: false }, { layer: 'Eyes', parent: 'Body', keys: [{ frame: 0 }], subpixel: false }] })
    expect(res.frames).toEqual([1, 2, 3, 4])
    const eyes = (f: number) => [...(res.doc.cels.l2![f] ?? [])].map((v, i) => (v ? i : -1)).filter((i) => i >= 0)
    // At frame 2 of the clip the body is 2 px lower, and the eyes moved with it, unchanged.
    expect(eyes(3)).toEqual(eyes(0).map((i) => i + 2 * 24))
    expect(res.doc.animations.find((a) => a.name === 'bob')).toMatchObject({ from: 1, to: 4 })
  })

  it('eases with anticipation and overshoot', () => {
    expect(ease('anticipate', 0.2)).toBeLessThan(0)
    expect(ease('overshoot', 0.7)).toBeGreaterThan(1)
    expect(poseAt([{ frame: 0, dx: 0, ease: 'linear' }, { frame: 4, dx: 8 }], 2).dx).toBe(4)
  })
})

describe('tiles', () => {
  const grass = makeTexture(16, ramp('leaf'), 'grass', 2)
  const dirt = makeTexture(16, ramp('wood'), 'dirt', 3)

  it('makes complete corner and blob sets whose allowed neighbours meet exactly', () => {
    expect(blobMasks().length).toBe(47)
    const corner = autotileSet({ rule: 'corner16', tile: 16, fill: grass, base: dirt, seed: 1 }, model)
    expect(corner.tiles.filter((t) => t.variantOf === undefined).length).toBe(16)
    expect(checkTileSeams(corner).mismatched).toEqual([])
    const blob = autotileSet({ rule: 'blob47', tile: 16, fill: grass, base: null, view: 'side', seed: 1, variants: 1 }, model)
    expect(blob.tiles.filter((t) => t.variantOf === undefined).length).toBe(47)
    expect(checkTileSeams(blob).mismatched).toEqual([])
    const map = paintTileMap(corner, [[0, 1, 1], [1, 1, 0], [0, 1, 0]], 3)
    expect([map.image.width, map.image.height]).toEqual([32, 32])
  })

  it('lays whole tiles out by position from one seamless field, so a big area has no tile grid', () => {
    const field = makeTexture(64, ramp('stone'), 'stone', 4)
    const set = autotileSet({ rule: 'blob47', tile: 16, fill: makeTexture(16, ramp('stone'), 'stone', 4), base: null, view: 'side', seed: 1, fillField: field }, model)
    expect(set.pattern?.size).toBe(4)
    expect(new Set(set.pattern!.tiles).size).toBe(16)
    // Its first piece is the plain whole tile; the others are variants of it, and no random fill variants are made.
    const full = set.tiles.find((t) => t.variantOf === undefined && t.mask === 255)!.id
    expect(set.pattern!.tiles[0]).toBe(full)
    expect(set.tiles.filter((t) => t.variantOf === full).length).toBe(15)
    expect(checkTileSeams(set).mismatched).toEqual([])
    expect(tilesetJson(set, 'rock.png')).toMatchObject({ pattern: { size: 4 } })
    // Inside an area (away from its edges) each cell shows the field's piece at its position.
    const map = paintTileMap(set, Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => 1)), 2)
    const p = set.pattern!.tiles
    expect(map.ids[1]!.slice(1, 5)).toEqual([p[5], p[6], p[7], p[4]])
  })
})

describe('effects and directions', () => {
  it('bakes every effect as a short animation in the palette', () => {
    for (const kind of EFFECT_KINDS) {
      const fx = makeEffect(kind, 24, model, { seed: 2 })
      expect(fx.frames.length).toBeGreaterThanOrEqual(4)
      expect(fx.durations.length).toBe(fx.frames.length)
      expect(fx.frames.some((f) => f.data.some((v) => v))).toBe(true)
    }
  })

  it('adds direction clips and exports directions and mirror per the sprite contract', () => {
    expect(directionPlan('8').draw).toEqual(['down', 'up', 'up-right', 'right', 'down-right'])
    let doc: PixelDoc = applyPixelOps(docWith(), [{ op: 'rect', x: 8, y: 4, w: 8, h: 16, color: 'red3', fill: true }, { op: 'addFrames', count: 1, copyOf: 0 }, { op: 'setAnimation', name: 'walk', from: 0, to: 1 }]).doc
    const res = addDirectionalClips(doc, { animation: 'walk', from: 0, to: 1, set: '4' })
    doc = res.doc
    expect(Object.keys(res.clips)).toEqual(['down', 'up', 'right'])
    expect(sheetDirections(doc)).toEqual({ directions: ['down', 'left', 'up', 'right'], mirror: { left: 'right' } })
    const sheet = buildExport(doc, 'art/walker.pixel.json').sheetData
    expect(sheet.animations['walk@right']).toBeDefined()
    expect(sheet.mirror).toEqual({ left: 'right' })
    expect(sheetDirections({ ...doc, export: { ...doc.export, mirror: false } }).mirror).toBeUndefined()
  })
})

describe('directional sheet file', () => {
  it('writes directions and mirror into the exported sprite sheet text', () => {
    const doc: PixelDoc = applyPixelOps(docWith(), [{ op: 'rect', x: 8, y: 4, w: 8, h: 16, color: 'red3', fill: true }, { op: 'setAnimation', name: 'walk@right', from: 0, to: 0 }, { op: 'addFrames', count: 1, copyOf: 0 }, { op: 'setAnimation', name: 'walk@down', from: 1, to: 1 }]).doc
    const text = buildExport(doc, 'art/w.pixel.json').sheet!.text
    const parsed = JSON.parse(text)
    expect(parsed.directions).toEqual(['down', 'left', 'right'])
    expect(parsed.mirror).toEqual({ left: 'right' })
  })
})

describe('texture fields', () => {
  it('have no banding at the tile period for every texture kind at 16 and 32 px, and stripes fail', async () => {
    const { makeTextureVariants, textureBanding, textureField, TEXTURE_BANDING_LIMIT, TEXTURE_KINDS } = await import('./tiles')
    const parchment = builtinPalette('parchment')!
    const m = buildPaletteModel(parchment.colors.map((c) => parseHex(c.color)), parchment.ramps)
    const r = (name: string) => parchment.ramps.find((x) => x.name === name)!.colors
    const ramps: Record<string, string> = { grass: 'grass', dirt: 'dirt', stone: 'stone', sand: 'gold', water: 'water', bricks: 'cloth', planks: 'dirt' }
    for (const T of [16, 32]) for (const kind of TEXTURE_KINDS) {
      const field = textureField(makeTexture(T, r(ramps[kind]!), kind, 3), makeTextureVariants(T, r(ramps[kind]!), kind, 6, 3), Math.round(256 / T), Math.round(192 / T), 9, 0.3)
      expect({ kind, T, score: textureBanding(field, T, m.light).score < TEXTURE_BANDING_LIMIT }).toEqual({ kind, T, score: true })
    }
    // A tile with a light and a dark half: the stripes the check exists to catch.
    const stripe = createRaster(16, 16)
    for (let i = 0; i < 256; i++) stripe.data[i] = r('grass')[i % 16 < 8 ? 1 : 2]!
    expect(textureBanding(textureField(stripe, [], 12, 8), 16, m.light).score).toBeGreaterThan(0.5)
  })
})

describe('polish is a fixed point', () => {
  it('changes nothing when run on its own result, and keeps small features', () => {
    // A cap over a face with two eyes and a mouth, banded diagonally like a converted painting.
    const r = createRaster(24, 24)
    const red = ramp('red')
    const skin = ramp('skin')
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
      const cap = ((x - 11.5) / 11) ** 2 + ((y - 8) / 7) ** 2 < 1 && y <= 9
      const face = ((x - 11.5) / 8) ** 2 + ((y - 15) / 7) ** 2 < 1 && y > 9
      if (cap) r.data[y * 24 + x] = red[x + y < 18 ? 2 : 1]!
      else if (face) r.data[y * 24 + x] = skin[x > y ? 1 : 2]!
    }
    const outline = pal.colors.findIndex((c) => c.name === 'outline') + 1
    for (const [x, y] of [[8, 13], [8, 14], [15, 13], [15, 14]]) r.data[y! * 24 + x!] = outline
    for (let x = 10; x <= 13; x++) r.data[18 * 24 + x] = ramp('wood')[1]!
    const first = polishRaster(r, model, { light: [-1, -1] })
    expect(first.changed).toBeGreaterThan(0)
    expect(r.data[13 * 24 + 8]).toBe(outline)
    expect(r.data[18 * 24 + 11]).toBe(ramp('wood')[1])
    const once = r.data.slice()
    expect(polishRaster(r, model, { light: [-1, -1] }).changed).toBe(0)
    expect(r.data).toEqual(once)
    const disc = pillowDisc()
    polishRaster(disc, model, { light: [-1, -1] })
    expect(polishRaster(disc, model, { light: [-1, -1] }).changed).toBe(0)
  })
})
