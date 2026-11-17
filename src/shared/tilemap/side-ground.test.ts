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
import { chunkQuads, MapResolver } from './autotile'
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
          const rises = pics.spec.rises ?? 'right'
          // Every piece (slopes take the ground's texture piece by piece), and the single picture.
          expect(pics.full.length, `${look} ${pics.id} pieces`).toBe(pics.period * pics.period)
          for (const pic of [pics.single, ...pics.full]) {
            const p = picPixels(atlas, pic)
            for (let x = 0; x < t; x++) {
              // The collider's surface crosses column x at row t - 1 - xs (corner to corner).
              const xs = rises === 'right' ? x : t - 1 - x
              let top = 0
              while (top < t && p.alpha(x, top) === 0) top++
              // Blades may stand a pixel above the surface line; nothing hangs below it, and below it is solid.
              expect(top, `${look} ${pics.id} column ${x}`).toBeGreaterThanOrEqual(t - 2 - xs)
              expect(top, `${look} ${pics.id} column ${x}`).toBeLessThanOrEqual(t - 1 - xs)
              for (let y = t - 1 - xs; y < t; y++) expect(p.alpha(x, y), `${look} ${pics.id} (${x}, ${y})`).toBe(255)
            }
          }
          // The foot: only the lip's continuation, at the top of the cell under the low end, never higher than the lip reaches.
          const foot = picPixels(atlas, pics.foot!)
          let drawn = 0
          for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
            if (!foot.alpha(x, y)) continue
            drawn++
            const xs = rises === 'right' ? x : t - 1 - x
            // Measured down from the diagonal, the lip is at most 9 px deep (rich: 7, ragged 2) or 5 (classic: 4, ragged 1).
            expect(y + t - (t - 1 - xs), `${look} ${pics.id} foot (${x}, ${y})`).toBeLessThanOrEqual(look === 'rich' ? 9 : 5)
          }
          expect(drawn, `${look} ${pics.id} foot drawn`).toBeGreaterThan(0)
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

/** A blank side-view map with helpers to paint it from rows of characters. */
function sideMap(look: 'classic' | 'rich', w: number, h: number) {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look, view: 'side', layers: defaultLayers('side'), terrains: [], tiles: [], places: [], seed: 1 }
  const data = TilemapData.forDoc(doc)
  const layer = (id: string) => doc.layers.findIndex((l) => l.id === id)
  const paint = (id: string, x0: number, y0: number, legend: Record<string, string>, rows: string[]) => {
    const li = layer(id)
    rows.forEach((row, j) => [...row].forEach((ch, i) => {
      if (legend[ch]) data.set(li, x0 + i, y0 + j, terrainValue(doc, legend[ch]!))
    }))
  }
  const resolver = () => new MapResolver(doc, { atlases: [builtinAtlas(look, 'side')] })
  return { doc, data, layer, paint, resolver }
}

const MAGENTA: [number, number, number] = [255, 0, 255]
const isBg = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => {
  const o = (y * img.width + x) * 4
  return img.data[o] === 255 && img.data[o + 1] === 0 && img.data[o + 2] === 255
}

describe('side-view ground art: slopes, water, shading, joins', () => {
  it('a slope is the ground texture itself: below its lip, each piece is the solid ground piece for the same cell', () => {
    for (const look of ['classic', 'rich'] as const) {
      const atlas = builtinAtlas(look, 'side')
      const t = atlas.tile
      for (const [slope, solid] of [['earth-slope', 'earth'], ['earth-slope-left', 'earth'], ['stone-slope', 'stone'], ['stone-slope-left', 'stone']] as const) {
        const sp = atlas.terrains.get(slope)!
        const gp = atlas.terrains.get(solid)!
        expect(sp.period, `${look} ${slope}`).toBe(gp.period)
        for (let k = 0; k < sp.full.length; k++) {
          const a = atlas.slots[atlas.pics[sp.full[k]!]!.frames[0]!]!
          const b = atlas.slots[atlas.pics[gp.full[k]!]!.frames[0]!]!
          const rises = sp.spec.rises ?? 'right'
          let same = 0
          for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
            const xs = rises === 'right' ? x : t - 1 - x
            if (y - (t - 1 - xs) < 12) continue
            for (let c = 0; c < 4; c++) {
              expect(atlas.pixels[((a.y + y) * atlas.width + a.x + x) * 4 + c], `${look} ${slope} piece ${k} (${x}, ${y})`).toBe(atlas.pixels[((b.y + y) * atlas.width + b.x + x) * 4 + c])
            }
            same++
          }
          expect(same).toBeGreaterThan(0)
        }
      }
    }
  }, 60_000)

  it('side water is flat-topped and fills its pit up to the walls and floor (walls count as water)', () => {
    for (const look of ['classic', 'rich'] as const) {
      const m = sideMap(look, 14, 8)
      m.paint('ground', 0, 3, { e: 'earth', s: 'stone' }, [
        'eeee......eeee',
        'eeee...s..eeee',
        'eeeeeeeeeeeeee',
        'eeeeeeeeeeeeee',
      ])
      // A pool 6 wide and 2 deep around a one-cell stone block on its floor.
      m.paint('details', 4, 3, { w: 'side-water' }, ['wwwwww', 'www.ww'])
      const img = renderMap(m.doc, m.data, m.resolver(), { background: MAGENTA })
      const t = img.width / 14
      const surfaceRows = look === 'rich' ? 2 : 1
      for (let cy = 3; cy <= 4; cy++) for (let cx = 4; cx <= 9; cx++) {
        if (cx === 7 && cy === 4) continue
        for (let y = cy * t; y < (cy + 1) * t; y++) for (let x = cx * t; x < (cx + 1) * t; x++) {
          // Only the rows above the waterline (crests) may show what is behind; nothing at the walls, floor or corners.
          if (cy === 3 && y - cy * t < surfaceRows) continue
          expect(isBg(img, x, y), `${look}: water cell (${cx}, ${cy}) pixel (${x - cx * t}, ${y - cy * t})`).toBe(false)
        }
      }
      // The waterline is one flat row across the whole pool.
      for (let x = 4 * t; x < 10 * t; x++) expect(isBg(img, x, 3 * t + surfaceRows), `${look}: waterline at ${x}`).toBe(false)
    }
  }, 60_000)

  it('depth shading is continuous from cell to cell (no seams under steps or pillars)', () => {
    for (const look of ['classic', 'rich'] as const) {
      const w = 40
      const h = 24
      const m = sideMap(look, w, h)
      // Steps, a tall one-cell pillar, a plateau, a pit; the map spans two chunks across, so corners meet across a chunk edge too.
      const surf = [14, 14, 13, 12, 11, 10, 10, 10, 6, 6, 6, 6, 11, 11, 14, 14, 14, 4, 14, 14, 12, 12, 12, 16, 16, 9, 9, 9, 9, 9, 14, 14, 14, 13, 12, 14, 14, 14, 14, 14]
      const ground = m.layer('ground')
      for (let x = 0; x < w; x++) for (let y = surf[x]!; y < h; y++) m.data.set(ground, x, y, terrainValue(m.doc, y - surf[x]! > 6 ? 'cave' : 'earth'))
      m.data.set(ground, 2, 12, terrainValue(m.doc, 'earth-slope'))
      const r = m.resolver()
      const shade = new Map<string, [number, number, number, number]>()
      for (let cy = 0; cy < m.data.chunksY; cy++) for (let cx = 0; cx < m.data.chunksX; cx++) {
        for (const q of chunkQuads(m.doc, m.data, r, ground, cx, cy)) if (q.shade && !shade.has(`${q.x},${q.y}`)) shade.set(`${q.x},${q.y}`, q.shade)
      }
      let pairs = 0
      for (const [key, s] of shade) {
        const [x, y] = key.split(',').map(Number) as [number, number]
        const right = shade.get(`${x + 1},${y}`)
        const below = shade.get(`${x},${y + 1}`)
        if (right) {
          pairs++
          expect(right[0], `${look}: (${x}, ${y}) top-right vs its right neighbour`).toBeCloseTo(s[1], 6)
          expect(right[2], `${look}: (${x}, ${y}) bottom-right vs its right neighbour`).toBeCloseTo(s[3], 6)
        }
        if (below) {
          expect(below[0], `${look}: (${x}, ${y}) bottom-left vs the cell below`).toBeCloseTo(s[2], 6)
          expect(below[1], `${look}: (${x}, ${y}) bottom-right vs the cell below`).toBeCloseTo(s[3], 6)
        }
      }
      expect(pairs).toBeGreaterThan(200)
      // Under the 10-cell pillar at x 17, the ground is about as bright as beside it (it used to be a dark column).
      for (let y = 15; y < 20; y++) {
        const under = shade.get(`17,${y}`)!
        const beside = shade.get(`15,${y}`)!
        expect(Math.abs(under[0] - beside[0]), `${look}: row ${y} under the pillar vs beside it`).toBeLessThan(0.14)
      }
      // Surfaces stay fully lit.
      for (let x = 0; x < w; x++) if (!m.data.get(ground, x, surf[x]! - 1)) expect(shade.get(`${x},${surf[x]}`)![0], `${look}: surface of column ${x}`).toBe(1)
    }
  }, 60_000)

  it('the foot of a slope continues its lip over the cell below into the flat ground beside it', () => {
    for (const look of ['classic', 'rich'] as const) {
      const m = sideMap(look, 8, 6)
      m.paint('ground', 0, 2, { e: 'earth', '/': 'earth-slope', '\\': 'earth-slope-left' }, ['........', '../ee\\..', 'eeeeeeee', 'eeeeeeee'])
      const r = m.resolver()
      const pics = builtinAtlas(look, 'side').terrains.get('earth-slope')!
      const left = builtinAtlas(look, 'side').terrains.get('earth-slope-left')!
      const quads = chunkQuads(m.doc, m.data, r, m.layer('ground'), 0, 0)
      const at = (x: number, y: number) => quads.filter((q) => q.x === x && q.y === y).map((q) => q.pic)
      expect(at(2, 4)).toContain(pics.foot)
      expect(at(5, 4)).toContain(left.foot)
      // Not under the flat cells, nor where a slope's low end runs into a wall.
      expect(at(3, 4)).not.toContain(pics.foot)
      m.paint('ground', 1, 3, { e: 'earth' }, ['e'])
      const walled = chunkQuads(m.doc, m.data, r, m.layer('ground'), 0, 0).filter((q) => q.x === 2 && q.y === 4).map((q) => q.pic)
      expect(walled).not.toContain(pics.foot)
    }
  }, 60_000)

  it('back-wall windows are exactly their cells, with an arched top', () => {
    for (const look of ['classic', 'rich'] as const) {
      const m = sideMap(look, 9, 9)
      const back = m.layer('back')
      for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) m.data.set(back, x, y, terrainValue(m.doc, 'brick-back'))
      // A window like the castle's: one cell at the top, three cells wide below.
      m.data.set(back, 4, 2, 0)
      for (let y = 3; y <= 6; y++) for (let x = 3; x <= 5; x++) m.data.set(back, x, y, 0)
      const img = renderMap(m.doc, m.data, m.resolver(), { background: MAGENTA })
      const t = img.width / 9
      const cell = (cx: number, cy: number, want: 'wall' | 'hole') => {
        for (let y = cy * t; y < (cy + 1) * t; y++) for (let x = cx * t; x < (cx + 1) * t; x++) expect(isBg(img, x, y), `${look}: ${want} cell (${cx}, ${cy}) at (${x - cx * t}, ${y - cy * t})`).toBe(want === 'hole')
      }
      for (let y = 3; y <= 6; y++) for (let x = 3; x <= 5; x++) cell(x, y, 'hole')
      cell(4, 2, 'hole')
      for (let y = 3; y <= 6; y++) {
        cell(2, y, 'wall')
        cell(6, y, 'wall')
      }
      for (let x = 3; x <= 5; x++) cell(x, 7, 'wall')
      cell(4, 1, 'wall')
      // The shoulders beside the top cell curve down into the window: solid at their outer top corner, open at their inner bottom one.
      expect(isBg(img, 3 * t, 2 * t)).toBe(false)
      expect(isBg(img, 4 * t - 1, 3 * t - 1)).toBe(true)
      expect(isBg(img, 5 * t, 3 * t - 1)).toBe(true)
    }
  }, 60_000)

  it('earth meets cave rock along a ragged line, not a straight cell edge; fringes taper where the cell is open', () => {
    for (const look of ['classic', 'rich'] as const) {
      const atlas = builtinAtlas(look, 'side')
      const t = atlas.tile
      const cave = atlas.terrains.get('cave')!
      expect(cave.fringe?.length).toBeGreaterThan(1)
      const reach = (pic: number) => {
        const p = picPixels(atlas, pic)
        return Array.from({ length: t }, (_, x) => {
          let n = 0
          while (n < t && p.alpha(x, t - 1 - n)) n++
          return n
        })
      }
      for (const set of cave.fringe!) {
        expect(set.length).toBe(20)
        // From below (S, index 2): its reach varies along the side.
        const r = reach(set[2 * 4]!)
        expect(Math.max(...r) - Math.min(...r), `${look}: a ragged band`).toBeGreaterThanOrEqual(look === 'rich' ? 4 : 2)
        // Tapered toward its first end (bit 1; for S that is the east end): nothing in the last column.
        expect(reach(set[2 * 4 + 1]!)[t - 1], `${look}: tapered end`).toBe(0)
      }
      const m = sideMap(look, 24, 8)
      const ground = m.layer('ground')
      for (let x = 0; x < 24; x++) for (let y = 2; y < 8; y++) m.data.set(ground, x, y, terrainValue(m.doc, y < 5 ? 'earth' : 'cave'))
      const img = renderMap(m.doc, m.data, m.resolver(), { background: MAGENTA })
      // Where the cave starts in each pixel column (cave rock is grey-blue, earth brown).
      const rows = new Set<number>()
      for (let x = 0; x < img.width; x++) {
        for (let y = 3 * t; y < 6 * t; y++) {
          const o = (y * img.width + x) * 4
          if (img.data[o + 2]! >= img.data[o]!) {
            rows.add(y)
            break
          }
        }
      }
      expect(rows.size, `${look}: boundary rows`).toBeGreaterThanOrEqual(4)
      expect(Math.max(...rows) - Math.min(...rows), `${look}: boundary height`).toBeGreaterThanOrEqual(Math.round(t * 0.25))
    }
  }, 60_000)
})
