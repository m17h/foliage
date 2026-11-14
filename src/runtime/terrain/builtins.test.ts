import { describe, expect, it } from 'vitest'
import { BUILTIN_COVERS, BUILTIN_GROUND_MATERIALS, BUILTIN_OBJECTS } from '@shared/terrain/format'
import { builtinShape } from './builtins'
import { GROUND_TEXTURE_SIZE, groundMaterialPixels } from './textures'
import { heightsFromNormals, layerLookNow, layerSwatch } from './layer-materials'

describe('built-in scatter shapes and ground materials', () => {
  it('builds every shape with colors, wind weights and a smaller far version', () => {
    for (const name of [...BUILTIN_OBJECTS, ...BUILTIN_COVERS]) {
      const shape = builtinShape(name)
      expect(shape, name).not.toBeNull()
      for (const g of [shape!.near, shape!.far]) {
        expect(g.getAttribute('color'), name).toBeDefined()
        expect(g.getAttribute('sway'), name).toBeDefined()
        expect(g.getAttribute('normal'), name).toBeDefined()
      }
      expect(shape!.far.getAttribute('position').count).toBeLessThanOrEqual(shape!.near.getAttribute('position').count)
      // Real-world sizes: trees are several meters tall, grass under a meter.
      const height = shape!.near.boundingBox!.max.y
      if (['pine', 'fir', 'oak', 'birch'].includes(name)) expect(height, name).toBeGreaterThan(6)
      if ((BUILTIN_COVERS as readonly string[]).includes(name)) expect(height, name).toBeLessThan(1.5)
    }
  })

  it('resolves layer materials: ground materials and the shared built-ins', () => {
    expect(layerLookNow('rock')?.pixels.length).toBe(GROUND_TEXTURE_SIZE * GROUND_TEXTURE_SIZE * 4)
    const stone = layerLookNow('builtin:stone')
    expect(stone?.pixels.length).toBe(GROUND_TEXTURE_SIZE * GROUND_TEXTURE_SIZE * 4)
    expect(layerLookNow('assets/mossy.material.json')).toBeNull()
    expect(layerSwatch('builtin:sand')).toMatch(/^#/)
  })

  it('makes seamless ground textures', () => {
    for (const name of BUILTIN_GROUND_MATERIALS) {
      const px = groundMaterialPixels(name, 64)
      expect(px.length).toBe(64 * 64 * 4)
      // Left and right edges continue each other (no hard seam): neighbors across the wrap differ little on average.
      let wrap = 0
      let inner = 0
      for (let y = 0; y < 64; y++) {
        const a = (y * 64 + 63) * 4
        const b = (y * 64) * 4
        const c = (y * 64 + 31) * 4
        const d = (y * 64 + 32) * 4
        wrap += Math.abs(px[a]! - px[b]!)
        inner += Math.abs(px[c]! - px[d]!)
      }
      expect(wrap, name).toBeLessThan(inner * 3 + 64 * 25)
    }
  })
})

describe('terrain layers from material files', () => {
  it('turns a normal map back into the heights it was made from', () => {
    const size = 64
    const height = (x: number, y: number) => Math.sin((x / size) * Math.PI * 4) * Math.cos((y / size) * Math.PI * 2) * 3
    const rgba = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      // Slopes per pixel (wrapping), normal = (-dh/dx, dh/dy up, 1) normalized; image rows go down.
      const dx = (height(x + 1, y) - height(x - 1, y)) / 2
      const dy = (height(x, y + 1) - height(x, y - 1)) / 2
      const len = Math.hypot(dx, dy, 1)
      const i = (y * size + x) * 4
      rgba[i] = Math.round((-dx / len + 1) * 127.5)
      rgba[i + 1] = Math.round((dy / len + 1) * 127.5)
      rgba[i + 2] = Math.round((1 / len + 1) * 127.5)
      rgba[i + 3] = 255
    }
    const out = heightsFromNormals(rgba, size, 400)
    // High where the source is high: strong correlation.
    let sa = 0, sb = 0, sab = 0, saa = 0, sbb = 0
    const n = size * size
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const a = height(x, y)
      const b = out[y * size + x]!
      sa += a; sb += b; sab += a * b; saa += a * a; sbb += b * b
    }
    const r = (sab - (sa * sb) / n) / Math.sqrt((saa - (sa * sa) / n) * (sbb - (sb * sb) / n))
    expect(r).toBeGreaterThan(0.9)
  })
})
