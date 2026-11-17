/**
 * Side-view ground is drawn where it collides: the surface a character stands
 * on is the top edge of a solid cell (its collider), walls are the cell's open
 * sides, slopes run corner to corner and meet the flat grass at their ends,
 * and trees stand on the ground with nothing hanging in the air. Checked on
 * every side tile shape of both built-in looks, and on a rendered map.
 */
import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './format'
import { TilemapData } from './data'
import { builtinAtlas, type TileAtlas } from './art/atlas'
import { BLOB_MASKS, E, N, S, sideMask, W } from './art/shapes'
import { MapResolver } from './autotile'
import { chunkShapes } from './query'
import { terrainValue } from './ops'
import { renderMap } from './render'

/** RGBA of an atlas picture's first frame. */
function picPixels(atlas: TileAtlas, pic: number): { w: number; h: number; alpha: (x: number, y: number) => number } {
  const slot = atlas.slots[atlas.pics[pic]!.frames[0]!]!
  return { w: slot.w, h: slot.h, alpha: (x, y) => atlas.pixels[((slot.y + y) * atlas.width + slot.x + x) * 4 + 3]! }
}

describe('side-view ground matches its colliders', () => {
  it('every side mask fills its cell up to each open side (only outer corners rounded, only the underside ragged)', () => {
    for (const t of [16, 32]) {
      const rc = Math.max(2, Math.round(t / 8))
      const rag = Math.max(1, Math.round(t / 12))
      for (const mask of BLOB_MASKS) {
        const m = sideMask(t, mask, 3)
        const at = (x: number, y: number) => m[y * t + x]!
        const cornerX = (x: number) => (x < rc && !(mask & W)) || (x >= t - rc && !(mask & E))
        const cornerY = (y: number) => (y < rc && !(mask & N)) || (y >= t - Math.max(rc, rag) && !(mask & S))
        for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
          if (at(x, y)) continue
          // Anything left out is a rounded outer corner or the ragged underside.
          const underside = !(mask & S) && y >= t - rag
          expect((cornerX(x) && cornerY(y)) || underside, `t ${t} mask ${mask} (${x}, ${y})`).toBe(true)
        }
        // The top row is the surface: solid all along (rounded ends only where a side is open too).
        if (!(mask & N)) for (let x = 0; x < t; x++) if (!cornerX(x)) expect(at(x, 0), `t ${t} mask ${mask} top ${x}`).toBe(1)
      }
    }
  })

  it('the atlases draw each solid tile opaque to its top edge and sides, slopes corner to corner', () => {
    for (const look of ['classic', 'rich'] as const) {
      const atlas = builtinAtlas(look, 'side')
      const t = atlas.tile
      const rc = Math.max(2, Math.round(t / 8))
      let solids = 0
      let slopes = 0
      for (const pics of atlas.terrains.values()) {
        if (pics.spec.kind === 'solid') {
          solids++
          for (const mask of BLOB_MASKS) {
            if (mask === 255) continue
            const p = picPixels(atlas, pics.blob[mask]!)
            if (!(mask & N)) for (let x = rc; x < t - rc; x++) expect(p.alpha(x, 0), `${look} ${pics.id} mask ${mask}: surface at x ${x}`).toBe(255)
            if (!(mask & W)) for (let y = rc; y < t - rc; y++) expect(p.alpha(0, y), `${look} ${pics.id} mask ${mask}: west face at y ${y}`).toBe(255)
            if (!(mask & E)) for (let y = rc; y < t - rc; y++) expect(p.alpha(t - 1, y), `${look} ${pics.id} mask ${mask}: east face at y ${y}`).toBe(255)
          }
        }
        if (pics.spec.kind === 'slope') {
          slopes++
          const p = picPixels(atlas, pics.single)
          const rises = pics.spec.rises ?? 'right'
          for (let x = 0; x < t; x++) {
            // The collider's surface crosses column x at row t - 1 - xs (corner to corner).
            const xs = rises === 'right' ? x : t - 1 - x
            let top = 0
            while (top < t && p.alpha(x, top) === 0) top++
            // Blades may stand a pixel above the surface line; nothing hangs below it.
            expect(top, `${look} ${pics.id} column ${x}`).toBeGreaterThanOrEqual(t - 2 - xs)
            expect(top, `${look} ${pics.id} column ${x}`).toBeLessThanOrEqual(t - 1 - xs)
          }
        }
      }
      expect(solids).toBeGreaterThan(0)
      expect(slopes).toBeGreaterThan(0)
    }
  }, 60_000)

  it('side-view trees reach the bottom of their picture and cast no shadow in the air', () => {
    for (const look of ['classic', 'rich'] as const) {
      const atlas = builtinAtlas(look, 'side')
      const tree = atlas.terrains.get('side-tree')!
      for (const pic of tree.variants) {
        const p = picPixels(atlas, pic)
        let bottom = 0
        for (let x = 0; x < p.w; x++) if (p.alpha(x, p.h - 1) === 255) bottom++
        expect(bottom, `${look}: trunk on the bottom row`).toBeGreaterThan(0)
        // A top-down ground shadow is half see-through; side-view trees have none.
        for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
          const a = p.alpha(x, y)
          expect(a === 0 || a === 255, `${look}: (${x}, ${y}) alpha ${a}`).toBe(true)
        }
      }
    }
  }, 60_000)

  it('on a rendered map, the first drawn pixel of every column is the collider top (flat, steps, slopes, pillars)', () => {
    for (const look of ['classic', 'rich'] as const) {
      const w = 24
      const h = 12
      const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look, view: 'side', layers: defaultLayers('side'), terrains: [], tiles: [], places: [], seed: 1 }
      const data = TilemapData.forDoc(doc)
      const ground = doc.layers.findIndex((l) => l.id === 'ground')
      const earth = terrainValue(doc, 'earth')
      const up = terrainValue(doc, 'earth-slope')
      const down = terrainValue(doc, 'earth-slope-left')
      // Surface rows per column: flat, a slope up, a one-cell ledge, a slope up, a plateau, slopes down, a pillar, a pit.
      const surf = [9, 9, 9, 9, 8, 8, 7, 7, 7, 7, 7, 8, 9, 9, 9, 5, 5, 9, 9, 11, 11, 9, 9, 9]
      for (let x = 0; x < w; x++) for (let y = surf[x]!; y < h; y++) data.set(ground, x, y, earth)
      data.set(ground, 3, 8, up)
      data.set(ground, 5, 7, up)
      data.set(ground, 11, 7, down)
      data.set(ground, 12, 8, down)
      const r = new MapResolver(doc, { atlases: [builtinAtlas(look, 'side')] })
      const bg: [number, number, number] = [255, 0, 255]
      const img = renderMap(doc, data, r, { background: bg })
      const t = img.width / w
      // Collider top per pixel column, from the physics shapes.
      const colliderTop = new Array<number>(img.width).fill(Infinity)
      const shapes = chunkShapes(doc, data, r, 0, 0)
      for (const q of shapes.solid) for (let px = q.x * t; px < (q.x + q.w) * t; px++) colliderTop[px] = Math.min(colliderTop[px]!, q.y * t)
      for (const q of shapes.slopes) for (let i = 0; i < t; i++) {
        const xs = q.rises === 'right' ? i : t - 1 - i
        const px = q.x * t + i
        colliderTop[px] = Math.min(colliderTop[px]!, q.y * t + (t - 1 - xs))
      }
      const rc = Math.max(2, Math.round(t / 8))
      for (let px = 0; px < img.width; px++) {
        let top = 0
        const isBg = (y: number) => {
          const o = (y * img.width + px) * 4
          return img.data[o] === bg[0] && img.data[o + 1] === bg[1] && img.data[o + 2] === bg[2]
        }
        while (top < img.height && isBg(top)) top++
        // Rounded outer corners and grass blades are allowed a few pixels; elsewhere it is exact (a pixel for slopes' line).
        const nearCorner = [3, 4, 5, 6, 11, 12, 13, 15, 17, 19, 21].some((cx) => Math.abs(px - cx * t) <= rc)
        const slack = nearCorner ? rc + 1 : 1
        expect(Math.abs(top - colliderTop[px]!), `${look}: column ${px} (cell ${Math.floor(px / t)}) drawn top ${top}, collider top ${colliderTop[px]}`).toBeLessThanOrEqual(slack)
      }
    }
  }, 60_000)
})
