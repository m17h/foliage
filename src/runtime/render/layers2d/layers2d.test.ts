import { describe, expect, it } from 'vitest'
import { bandLight, flickerAt, hexToLinear, layerCameraPosition, lightFalloff, repeatOffsets, snapPosition, wrapShift } from './math'
import { averageColor, normalsFromPixels } from './normals'
import { isTiled, needsOwnPass, planLayers, type LayerFacts } from './plan'
import { defaultLayer, defaultLayers } from '@shared/layers2d/format'

describe('parallax', () => {
  const at = (camera: [number, number], parallax: [number, number], shift: [number, number] = [0, 0], preview = true) =>
    layerCameraPosition({ camera, origin: [10, 2], parallax, shift, preview })

  it('moves layers at their own rate from where the scene camera starts', () => {
    // At the origin every layer is where it was placed.
    expect(at([10, 2], [0.3, 0.3])).toEqual([10, 2])
    // The camera moves 10 to the right: a far layer's camera moves 3 (its contents lag behind), a near one 15.
    expect(at([20, 2], [0.3, 0.3])[0]).toBeCloseTo(13)
    expect(at([20, 2], [1.5, 1.5])[0]).toBeCloseTo(25)
    // Fixed to the screen.
    expect(at([20, 7], [0, 0])).toEqual([10, 2])
    // Shift (offset + drift) moves the contents the other way from the camera.
    expect(at([10, 2], [1, 1], [2, 0])).toEqual([8, 2])
    // Preview off: every layer like the world (for arranging).
    expect(at([20, 2], [0.3, 0.3], [0, 0], false)).toEqual([20, 2])
  })

  it('snaps to whole device pixels so pixel art never shimmers while layers scroll', () => {
    // A pixel-perfect camera: 16 art px per unit, 3 device px per art px.
    const step = 1 / (16 * 3)
    const seen = new Set<number>()
    for (let i = 0; i < 2000; i++) {
      const camera = 10 + i * 0.0137
      const x = snapPosition(at([camera, 2], [0.37, 0.37])[0], step)
      // On the device pixel grid: whole device pixels from the world origin...
      const px = x / step
      expect(Math.abs(px - Math.round(px))).toBeLessThan(1e-6)
      seen.add(Math.round(px))
    }
    // ...and it really moved (at less than the camera's speed, in whole pixels).
    expect(seen.size).toBeGreaterThan(100)
    // Every art pixel of the layer then covers exactly 3 device pixels, whatever the scroll: the
    // offset between consecutive frames is a whole number of device pixels.
    let last = snapPosition(at([10, 2], [0.37, 0.37])[0], step)
    for (let i = 1; i < 500; i++) {
      const x = snapPosition(at([10 + i * 0.021, 2], [0.37, 0.37])[0], step)
      const moved = (x - last) / step
      expect(Math.abs(moved - Math.round(moved))).toBeLessThan(1e-6)
      last = x
    }
    // Bad steps leave the value alone.
    expect(snapPosition(1.2345, 0)).toBe(1.2345)
  })

  it('covers the view with repeats of a repeating layer, and wraps drift into one period', () => {
    const content = { minX: 0, minY: 0, maxX: 10, maxY: 5 }
    const offsets = repeatOffsets(content, { minX: -12, minY: 1, maxX: 25, maxY: 4 }, [10, 5], 'x')
    expect(offsets.map((o) => o[0])).toEqual([-20, -10, 0, 10, 20])
    expect(offsets.every((o) => o[1] === 0)).toBe(true)
    expect(repeatOffsets(content, { minX: 2, minY: 1, maxX: 3, maxY: 2 }, [10, 5], 'none')).toEqual([[0, 0]])
    expect(repeatOffsets(content, { minX: -1, minY: -6, maxX: 1, maxY: 6 }, [10, 5], 'both').length).toBe(8)
    expect(wrapShift(23.5, 10)).toBeCloseTo(3.5)
    expect(wrapShift(-3, 10)).toBeCloseTo(7)
  })
})

describe('2D light', () => {
  it('falls off smoothly to zero at its range, softer with softness', () => {
    for (const soft of [0, 0.5, 1]) {
      let last = Infinity
      for (let q = 0; q <= 1.0001; q += 0.05) {
        const f = lightFalloff(q, soft)
        expect(f).toBeLessThanOrEqual(last + 1e-9)
        last = f
      }
      expect(lightFalloff(0, soft)).toBeCloseTo(1)
      expect(lightFalloff(1, soft)).toBe(0)
    }
    expect(lightFalloff(0.5, 1)).toBeLessThan(lightFalloff(0.5, 0))
  })

  it('bands, flickers and converts colors', () => {
    expect(bandLight(0.34, 3)).toBeCloseTo(2 / 3)
    expect(bandLight(0, 3)).toBe(0)
    expect(bandLight(0.42, 0)).toBe(0.42)
    expect(flickerAt(3, 0, 1)).toBe(1)
    const values = Array.from({ length: 50 }, (_, i) => flickerAt(i * 0.07, 1, 2))
    expect(Math.min(...values)).toBeGreaterThan(0.5)
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.05)
    expect(hexToLinear('#ffffff')).toEqual([1, 1, 1])
    expect(hexToLinear('#808080')[0]).toBeCloseTo(0.2158, 3)
  })

  it('makes normals from pixel art: a pillow rising from the edges, flat where transparent', () => {
    const w = 8
    const h = 8
    const data = new Uint8ClampedArray(w * h * 4)
    for (let y = 1; y < 7; y++) for (let x = 1; x < 7; x++) data.set([120, 120, 120, 255], (y * w + x) * 4)
    const n = normalsFromPixels({ data, width: w, height: h })
    const at = (x: number, y: number) => [n[(y * w + x) * 4]! / 127.5 - 1, n[(y * w + x) * 4 + 1]! / 127.5 - 1, n[(y * w + x) * 4 + 2]! / 127.5 - 1]
    // Transparent: faces the viewer.
    expect(at(0, 0)[2]).toBeCloseTo(1, 1)
    // Left edge leans left, right edge right, bottom edge down (rows bottom to top), top edge up.
    expect(at(1, 4)[0]).toBeLessThan(-0.2)
    expect(at(6, 4)[0]).toBeGreaterThan(0.2)
    expect(at(4, 1)[1]).toBeLessThan(-0.2)
    expect(at(4, 6)[1]).toBeGreaterThan(0.2)
    // Normals are whole per art pixel and unit length.
    const v = at(1, 4)
    expect(Math.hypot(v[0]!, v[1]!, v[2]!)).toBeCloseTo(1, 1)
  })

  it('finds the glow color of the art, weighted to its light parts', () => {
    const data = new Uint8ClampedArray([255, 160, 40, 255, 20, 20, 20, 255, 0, 0, 0, 0])
    const c = averageColor({ data, width: 3, height: 1 })
    expect(c[0]).toBeGreaterThan(c[2])
    expect(averageColor({ data: new Uint8ClampedArray(4), width: 1, height: 1 })).toEqual([1, 1, 1])
  })
})

describe('drawing plan', () => {
  const plain: LayerFacts = { drawn: true, seeThrough: true, tintable: true, tiled: false }

  it('draws a scene of plain layers in one render, with no pass of its own', () => {
    const layers = defaultLayers()
    expect(planLayers(layers, layers.map(() => plain))).toEqual([{ kind: 'direct', layers: [0, 1, 2], tint: null }])
    // Empty layers are skipped.
    expect(planLayers(layers, [plain, { ...plain, drawn: false }, plain])).toEqual([{ kind: 'direct', layers: [0, 2], tint: null }])
  })

  it('gives a layer its own pass only when it needs one', () => {
    const base = defaultLayer({ id: 'a', name: 'A' })
    expect(needsOwnPass(base, plain)).toBe(false)
    expect(needsOwnPass({ ...base, mix: 'multiply' }, plain)).toBe(true)
    expect(needsOwnPass({ ...base, opacity: 0.5 }, plain)).toBe(true)
    expect(needsOwnPass({ ...base, light: true }, plain)).toBe(true)
    expect(needsOwnPass({ ...base, fill: { kind: 'color', color: '#000000' } as never }, plain)).toBe(true)
    // A tint plain sprites can take themselves; anything else needs the pass.
    expect(needsOwnPass({ ...base, tint: '#ff8800' }, plain)).toBe(false)
    expect(needsOwnPass({ ...base, tint: '#ff8800' }, { tintable: false })).toBe(true)
  })

  it('keeps tinted, repeated and depth-writing layers in renders of their own, in order', () => {
    const [a, b, c] = defaultLayers()
    const d = defaultLayer({ id: 'd', name: 'D' })
    const layers = [a!, { ...b!, tint: '#808080' }, c!, d]
    const steps = planLayers(layers, [plain, plain, { ...plain, tiled: true }, { ...plain, seeThrough: false }])
    expect(steps).toEqual([
      { kind: 'direct', layers: [0], tint: null },
      { kind: 'direct', layers: [1], tint: '#808080' },
      { kind: 'direct', layers: [2], tint: null },
      { kind: 'direct', layers: [3], tint: null },
    ])
    const lit = planLayers([a!, { ...b!, light: true }, c!], [plain, plain, plain])
    expect(lit).toEqual([{ kind: 'direct', layers: [0], tint: null }, { kind: 'pass', layer: 1 }, { kind: 'direct', layers: [2], tint: null }])
  })
})

describe('repeating layers and shared renders', () => {
  it('a repeating layer whose one copy in view is a period away does not share its render', () => {
    // The pilot's blank world: a backdrop strip repeating along x, seen only through its copy one
    // period away, shared a render with the world layer after it, so the world was drawn a period away too.
    expect(isTiled([[0, 0]])).toBe(false)
    expect(isTiled([[-32, 0]])).toBe(true)
    expect(isTiled([[0, 0], [32, 0]])).toBe(true)
    const content = { minX: -48.5, minY: -9.5, maxX: -16.5, maxY: -1.5 }
    const view = { minX: -23, minY: -8, maxX: -17, maxY: -3 }
    const far = repeatOffsets(content, { minX: 0, minY: -8, maxX: 6, maxY: -3 }, [32, 8], 'x')
    expect(far).toEqual([[32, 0]])
    expect(isTiled(far)).toBe(true)
    expect(isTiled(repeatOffsets(content, view, [32, 8], 'x'))).toBe(false)
    const [near, world] = [defaultLayer({ id: 'near', name: 'Near' }), defaultLayer({ id: 'world', name: 'World' })]
    const plain: LayerFacts = { drawn: true, seeThrough: true, tintable: true, tiled: false }
    expect(planLayers([near, world], [{ ...plain, tiled: isTiled(far) }, plain])).toEqual([
      { kind: 'direct', layers: [0], tint: null },
      { kind: 'direct', layers: [1], tint: null },
    ])
  })
})

describe('light cap', () => {
  const light = (x: number, y: number, kind = 0) => {
    const color = { k: 1, multiplyScalar(k: number) { this.k *= k; return this } }
    return { kind, screen: { x, y }, color }
  }

  it('keeps the lights nearest the middle of the view, fades the last ones kept, and always keeps the sun', async () => {
    const { capLights } = await import('./compositor')
    const lights = [light(0.5, 0.5, 2), ...Array.from({ length: 40 }, (_, i) => light(0.5 + i * 0.05, 0.5))]
    const kept = capLights(lights, 16)
    expect(kept.length).toBe(17)
    expect(kept.filter((l) => l.kind === 2).length).toBe(1)
    expect(Math.max(...kept.map((l) => l.screen.x))).toBeCloseTo(0.5 + 15 * 0.05)
    expect(kept.find((l) => l.screen.x === 0.5 && l.kind === 0)!.color.k).toBe(1)
    expect(kept.at(-1)!.color.k).toBeLessThan(0.5)
    expect(capLights(lights.slice(0, 5), 16)).toHaveLength(5)
  })
})
