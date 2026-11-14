import { describe, expect, it } from 'vitest'
import { checkDocument, checkRaster } from './analysis'
import { colorDistance, lightness, makeRamp, parseHex, toHex } from './color'
import { buildExport, exportAnimations, flattenFrame } from './compose'
import { findJaggies, fixJaggies, outline, removeAntiAliasing, removeStrays, shade } from './effects'
import { createPixelDoc } from './format'
import { normalMap } from './normal'
import { applyPixelOps } from './ops'
import { buildPaletteModel } from './palette-model'
import { BUILTIN_PALETTES, builtinPalette } from './palettes'
import { decodePng } from './png'
import { extractPalette, imageToPixelArt, indexedToRgba, snapToPalette } from './quantize'
import { Pen, createRaster, drawEllipse, drawLine, drawPolygon, ellipseOutline, floodFill, linePoints, pixelPerfect, rotateRaster90, shiftRaster, type Raster } from './raster'
import { renderPreview } from './render'
import { applyGrid, formatGrid, parseGrid } from './textgrid'
import { rotateArt, scale2x, scaleArt } from './transform'
import { isoBox } from './views'

const grid = (r: Raster) => Array.from({ length: r.height }, (_, y) => Array.from(r.data.subarray(y * r.width, (y + 1) * r.width)).map((v) => (v ? String(v) : '.')).join(''))

describe('primitives', () => {
  it('draws pixel-perfect lines without L corners', () => {
    const pts = pixelPerfect(linePoints(0, 0, 6, 3))
    for (let i = 2; i < pts.length; i++) {
      const [a, b, c] = [pts[i - 2]!, pts[i - 1]!, pts[i]!]
      const corner = (a[0] === b[0] || a[1] === b[1]) && (c[0] === b[0] || c[1] === b[1]) && a[0] !== c[0] && a[1] !== c[1]
      expect(corner).toBe(false)
    }
    expect(pts[0]).toEqual([0, 0])
    expect(pts[pts.length - 1]).toEqual([6, 3])
  })

  it('draws symmetric ellipses for even and odd sizes', () => {
    for (const [w, h] of [[8, 6], [7, 5], [12, 12]]) {
      const r = createRaster(w!, h!)
      drawEllipse(new Pen(r, { color: 1 }), 0, 0, w!, h!, true)
      const rows = grid(r)
      expect(rows).toEqual(rows.map((row) => [...row].reverse().join('')))
      expect(rows).toEqual([...rows].reverse())
      expect(ellipseOutline(0, 0, w! - 1, h! - 1).every(([x, y]) => x >= 0 && y >= 0 && x < w! && y < h!)).toBe(true)
    }
  })

  it('mirrors, locks alpha, fills and draws polygons', () => {
    const r = createRaster(8, 4)
    drawLine(new Pen(r, { color: 2, mirrorX: 4 }), 0, 0, 2, 0)
    expect(grid(r)[0]).toBe('222..222')
    const pen = new Pen(r, { color: 3, lockAlpha: true })
    drawLine(pen, 0, 0, 7, 0)
    expect(grid(r)[0]).toBe('333..333')
    floodFill(new Pen(r, { color: 4 }), 4, 2)
    expect(grid(r)[2]).toBe('44444444')
    expect(grid(r)[0]).toBe('33344333')
    const p = createRaster(7, 7)
    drawPolygon(new Pen(p, { color: 1 }), [[3, 0], [6, 6], [0, 6]], true)
    expect(grid(p)[6]).toBe('1111111')
    expect(grid(p)[0]).toBe('...1...')
  })

  it('rotates by quarter turns and shifts with wrap', () => {
    const r = { width: 3, height: 2, data: Uint8Array.from([1, 2, 3, 4, 5, 6]) }
    expect(Array.from(rotateRaster90(r, 1).data)).toEqual([4, 1, 5, 2, 6, 3])
    expect(Array.from(shiftRaster(r, 1, 0, true).data)).toEqual([3, 1, 2, 6, 4, 5])
  })
})

describe('rotation and scaling', () => {
  // A 1 px diagonal-ish stroke: RotSprite keeps it connected; nearest-neighbor breaks it.
  const stroke = createRaster(16, 16)
  drawLine(new Pen(stroke, { color: 1 }), 2, 8, 13, 8)
  drawLine(new Pen(stroke, { color: 2 }), 8, 2, 8, 13)
  const gaps = (r: Raster, v: number) => {
    let isolated = 0
    for (let i = 0; i < r.data.length; i++) {
      if (r.data[i] !== v) continue
      const x = i % r.width
      const y = Math.floor(i / r.width)
      let n = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && r.data[(y + dy) * r.width + x + dx] === v) n++
      if (!n) isolated++
    }
    return isolated
  }
  it('RotSprite keeps lines connected and 1 px wide at odd angles', () => {
    for (const angle of [20, 33, 45, 67]) {
      const rot = rotateArt(stroke, { angle })
      expect(gaps(rot, 1)).toBe(0)
      expect(gaps(rot, 2)).toBe(0)
      // About as many pixels as the original line (no thickening).
      const count = rot.data.filter((v) => v === 1).length
      expect(count).toBeGreaterThanOrEqual(10)
      expect(count).toBeLessThanOrEqual(17)
    }
  })
  it('scale2x rounds diagonals and scaleArt keeps one pixel size', () => {
    const r = { width: 2, height: 2, data: Uint8Array.from([1, 0, 0, 1]) }
    expect(grid(scale2x(r))).toEqual(['11..', '1.1.', '.1.1', '..11'])
    expect(grid(scale2x({ width: 1, height: 1, data: Uint8Array.from([3]) }))).toEqual(['33', '33'])
    const s = scaleArt(stroke, 1.5)
    expect(s.width).toBe(24)
    expect(new Set(s.data)).toEqual(new Set([0, 1, 2]))
  })
})

describe('color and palettes', () => {
  it('builds hue-shifted ramps that get monotonically lighter', () => {
    const ramp = makeRamp('#3b8f86', { steps: 5 })
    const ls = ramp.map(lightness)
    for (let i = 1; i < ls.length; i++) expect(ls[i]!).toBeGreaterThan(ls[i - 1]!)
    expect(toHex(ramp[2]!)).toBe('#3b8f86')
    // Hue shifts: the darkest step is not just the base darkened.
    expect(colorDistance(ramp[0]!, parseHex('#173835'))).toBeGreaterThan(0.01)
  })
  it('ships several distinct built-in palettes with ramps', () => {
    expect(BUILTIN_PALETTES.length).toBeGreaterThanOrEqual(5)
    for (const p of BUILTIN_PALETTES) {
      expect(p.colors.length).toBeGreaterThan(3)
      expect(p.ramps.length).toBeGreaterThan(0)
      expect(new Set(p.colors.map((c) => c.name)).size).toBe(p.colors.length)
    }
  })
  it('extracts a palette and snaps images to it, with and without dithering', () => {
    const img = { width: 4, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 250, 5, 5, 255, 0, 0, 255, 255, 0, 0, 0, 0]) }
    const palette = extractPalette(img, 2)
    expect(palette.length).toBe(2)
    const snapped = snapToPalette(img, palette)
    expect(snapped.data[3]).toBe(0)
    expect(snapped.data[0]).toBe(snapped.data[1])
    expect(snapToPalette(img, palette, { dither: 'diffusion' }).data[3]).toBe(0)
    const gradient = { width: 16, height: 1, data: new Uint8ClampedArray(64).map((_, i) => (i % 4 === 3 ? 255 : Math.floor(i / 4) * 16)) }
    const two = [parseHex('#000000'), parseHex('#ffffff')]
    expect(new Set(snapToPalette(gradient, two, { dither: 'ordered' }).data).size).toBe(2)
  })
  it('keeps thin dark lines when converting pictures to pixel art', () => {
    // A 64x64 white picture with a 2 px black line: at 16x16 the line must survive.
    const data = new Uint8ClampedArray(64 * 64 * 4).fill(255)
    for (let y = 0; y < 64; y++) for (let x = 30; x < 32; x++) data.set([0, 0, 0, 255], (y * 64 + x) * 4)
    const { raster, palette } = imageToPixelArt({ width: 64, height: 64, data }, { width: 16, height: 16, colors: 2 })
    const dark = palette.findIndex((c) => c[0] < 50) + 1
    expect(raster.data.filter((v) => v === dark).length).toBeGreaterThanOrEqual(14)
  })
})

describe('clean-up helpers', () => {
  const pal = builtinPalette('meadow')!
  const colors = pal.colors.map((c) => parseHex(c.color))
  const model = buildPaletteModel(colors, pal.ramps)
  const v = (name: string) => pal.colors.findIndex((c) => c.name === name) + 1

  it('outlines with the darkest color of the neighbouring ramp', () => {
    const r = createRaster(6, 6)
    drawEllipse(new Pen(r, { color: v('leaf3') }), 1, 1, 4, 4, true)
    outline(r, model, { color: 'auto' })
    expect(r.data[0 * 6 + 2]).toBe(v('leaf1'))
    expect(r.data[0]).toBe(0)
    const corners = createRaster(6, 6)
    drawEllipse(new Pen(corners, { color: v('leaf3') }), 1, 1, 4, 4, true)
    outline(corners, model, { color: v('outline'), corners: true })
    expect(corners.data.filter((x) => x === v('outline')).length).toBeGreaterThan(r.data.filter((x) => x === v('leaf1')).length)
  })

  it('shades from the light direction, not like a pillow', () => {
    const r = createRaster(16, 16)
    drawEllipse(new Pen(r, { color: v('sky2') }), 1, 1, 14, 14, true)
    shade(r, model, { light: [-1, -1] })
    const at = (x: number, y: number) => model.posOf[r.data[y * 16 + x]!]!
    // Top-left lighter than the bottom-right; the middle keeps the base.
    expect(at(4, 4)).toBeGreaterThan(at(11, 11))
    expect(r.data[8 * 16 + 8]).toBe(v('sky2'))
    const issues = checkRaster(r, model, { light: [-1, -1] })
    expect(issues.some((i) => i.kind === 'pillow')).toBe(false)
  })

  it('finds pillow shading and strays', () => {
    // Concentric rings: dark rim, light center.
    const r = createRaster(16, 16)
    drawEllipse(new Pen(r, { color: v('sky1') }), 0, 0, 16, 16, true)
    drawEllipse(new Pen(r, { color: v('sky2') }), 2, 2, 12, 12, true)
    drawEllipse(new Pen(r, { color: v('sky3') }), 4, 4, 8, 8, true)
    drawEllipse(new Pen(r, { color: v('sky4') }), 6, 6, 4, 4, true)
    r.data[1 * 16 + 1] = 0
    expect(checkRaster(r, model).some((i) => i.kind === 'pillow')).toBe(true)
    const s = createRaster(8, 8)
    new Pen(s, { color: v('leaf2') }).put(1, 1)
    for (let x = 0; x < 8; x++) for (let y = 3; y < 8; y++) s.data[y * 8 + x] = v('leaf3')
    s.data[5 * 8 + 4] = v('leaf2')
    expect(removeStrays(s, { model, mode: 'noise' })).toBe(2)
    expect(s.data[5 * 8 + 4]).toBe(v('leaf3'))
  })

  it('removes doubled corners from lines but keeps square corners', () => {
    const r = { width: 6, height: 4, data: new Uint8Array(24) }
    applyGrid(r, parseGrid(['oo....', '.oo...', '..oo..', '...oo.'], [{ name: 'outline', key: 'o', color: [0, 0, 0, 255] }]), 0, 0)
    expect(findJaggies(r).length).toBeGreaterThan(0)
    fixJaggies(r)
    expect(findJaggies(r).length).toBe(0)
    const box = { width: 5, height: 5, data: new Uint8Array(25) }
    applyGrid(box, parseGrid(['ooooo', 'o...o', 'o...o', 'o...o', 'ooooo'], [{ name: 'outline', key: 'o', color: [0, 0, 0, 255] }]), 0, 0)
    expect(fixJaggies(box)).toBe(0)
  })

  it('removes anti-aliasing colors between two others', () => {
    const r = createRaster(5, 3)
    r.data.fill(v('sky1'))
    for (let i = 0; i < 5; i++) r.data[i] = v('sky4')
    r.data[5 + 2] = v('sky2')
    r.data[5 + 1] = v('sky4')
    r.data[5 + 3] = v('sky1')
    expect(removeAntiAliasing(r, model, { maxShare: 0.2 })).toBeGreaterThan(0)
    expect([v('sky1'), v('sky4')]).toContain(r.data[7])
  })
})

describe('text grids', () => {
  const palette = [{ name: 'outline', key: 'o', color: [0, 0, 0, 255] as [number, number, number, number] }, { name: 'skin', key: 's', color: [240, 190, 150, 255] as [number, number, number, number] }]
  it('parses compact and spaced rows, keeps "~" pixels and reports exact errors', () => {
    const r = createRaster(4, 2)
    r.data.fill(2)
    applyGrid(r, parseGrid(['o.~o', 'sso.'], palette), 0, 0)
    expect(grid(r)).toEqual(['1.21', '221.'])
    expect(parseGrid(['o . s', 's s o'], palette).width).toBe(3)
    expect(() => parseGrid(['oo', 'o'], palette)).toThrow(/row 1 has 1 pixels/)
    expect(() => parseGrid(['ox'], palette)).toThrow(/Unknown grid characters: "x"/)
    expect(formatGrid(r, palette)).toEqual(['o.so', 'sso.'])
  })
})

describe('document ops and export', () => {
  const pal = builtinPalette('meadow')!
  const base = () => createPixelDoc({ width: 8, height: 8, palette: pal.colors, ramps: pal.ramps, layers: ['Body'], frames: 2, base: 'slime', normalMap: true })

  it('apply is all-or-nothing and reports dirty rectangles', () => {
    const doc = base()
    const r = applyPixelOps(doc, [{ op: 'rect', x: 2, y: 3, w: 2, h: 2, color: 'leaf3' }, { op: 'line', from: [0, 0], to: [1, 0], color: 'outline', frames: 1 }])
    expect(r.cels).toEqual([{ layer: 'l1', frame: 0, rect: { x: 2, y: 3, w: 2, h: 2 } }, { layer: 'l1', frame: 1, rect: { x: 0, y: 0, w: 2, h: 1 } }])
    expect(doc.cels.l1![0]).toBeNull()
    expect(() => applyPixelOps(doc, [{ op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 'leaf3' }, { op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 'nope' }])).toThrow(/Operation 2 \(rect\): Unknown color "nope"/)
    expect(() => applyPixelOps(doc, [{ op: 'fill', x: 0, y: 0, color: 1, frames: 5 }])).toThrow(/Frame 5 does not exist/)
  })

  it('structure ops keep cels and animations consistent', () => {
    let doc = applyPixelOps(base(), [{ op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 'leaf3', frames: 'all' }, { op: 'setAnimation', name: 'idle', from: 0, to: 1 }]).doc
    doc = applyPixelOps(doc, [{ op: 'addFrames', count: 2, at: 1, copyOf: 0 }, { op: 'addLayer', name: 'Eyes' }, { op: 'removeColor', color: 'outline' }]).doc
    expect(doc.frames.length).toBe(4)
    expect(doc.animations[0]).toMatchObject({ from: 0, to: 3 })
    expect(Array.from(doc.cels.l1![1]!)).toEqual(Array.from(doc.cels.l1![0]!))
    expect(doc.layers.map((l) => l.name)).toEqual(['Body', 'Eyes'])
    // Removing color 1 moves every later index down by one.
    expect(doc.cels.l1![0]![0]).toBe(pal.colors.findIndex((c) => c.name === 'leaf3'))
    doc = applyPixelOps(doc, [{ op: 'removeFrames', frames: [1, 2] }, { op: 'resize', width: 10, height: 10, anchor: 'bottom' }]).doc
    expect(doc.frames.length).toBe(2)
    expect(doc.width).toBe(10)
    expect(doc.cels.l1![0]!.length).toBe(100)
  })

  it('exports a sprite sheet, sheet JSON and a framewise normal map', () => {
    let doc = applyPixelOps(base(), [{ op: 'ellipse', x: 1, y: 1, w: 6, h: 6, color: 'leaf3', frames: 'all' }, { op: 'setAnimation', name: 'idle', from: 0, to: 1 }, { op: 'setDuration', frames: 1, duration: 200 }]).doc
    doc = { ...doc, layers: [...doc.layers] }
    const files = buildExport(doc, 'art/slime.pixel.json')
    expect(files.image.path).toBe('art/slime.png')
    expect(files.normal!.path).toBe('art/slime_n.png')
    expect(files.sheetData).toMatchObject({ image: 'slime.png', normalMap: 'slime_n.png', filter: 'pixel', pixelsPerUnit: 16, frames: { type: 'grid', frameWidth: 8, frameHeight: 8, count: 2 } })
    // 100 ms + 200 ms -> 10 fps with the second frame twice.
    expect(files.sheetData.animations.idle).toEqual({ frames: [0, 1, 1], fps: 10, loop: true })
    const png = decodePng(files.image.bytes)
    expect([png.width, png.height]).toEqual([16, 8])
    const n = decodePng(files.normal!.bytes)
    // Left edge of the shape faces left, right edge faces right (OpenGL convention).
    expect(n.data[(4 * 16 + 1) * 4]!).toBeLessThan(128)
    expect(n.data[(4 * 16 + 6) * 4]!).toBeGreaterThan(128)
    // Frames never bleed: the right edge of frame 0 next to frame 1's left edge.
    expect(n.data[(4 * 16 + 9) * 4]!).toBeLessThan(128)
    expect(exportAnimations({ ...doc, animations: [{ name: 'p', from: 0, to: 1, loop: true, direction: 'pingpong' }] }).p!.frames).toEqual([0, 1, 1])
    expect(normalMap(flattenFrame(doc, 0)).width).toBe(8)
  })

  it('renders previews within the size limit', () => {
    const doc = applyPixelOps(base(), [{ op: 'circle', cx: 4, cy: 4, r: 3, color: 'leaf3', frames: 'all' }]).doc
    for (const mode of ['frame', 'frames', 'onion', 'compare', 'context', 'layers'] as const) {
      const img = renderPreview(doc, { mode, before: base(), maxSize: 600 })
      expect(img.width).toBeGreaterThan(8)
      expect(Math.max(img.width, img.height)).toBeLessThanOrEqual(1300)
    }
    expect(checkDocument(doc).issues.some((i) => i.kind === 'animation')).toBe(true)
  })

  it('draws isometric boxes with three shaded faces and an outline', () => {
    const r = createRaster(32, 32)
    isoBox(r, 16, 2, 6, 6, 8, { top: 3, left: 2, right: 1, outline: 9, rim: 0 })
    const counts = [1, 2, 3, 9].map((v) => r.data.filter((x) => x === v).length)
    expect(counts.every((c) => c > 10)).toBe(true)
    // Rows of the top face edge step 2 px across per 1 px down.
    const firstX = (y: number) => [...r.data.subarray(y * 32, y * 32 + 32)].findIndex((v) => v)
    expect(firstX(4) - firstX(5)).toBe(2)
  })

  it('converts indexed art back to RGBA', () => {
    const rgba = indexedToRgba({ width: 1, height: 1, data: Uint8Array.from([2]) }, [parseHex('#000000'), parseHex('#ff0000')])
    expect(Array.from(rgba.data)).toEqual([255, 0, 0, 255])
  })
})
