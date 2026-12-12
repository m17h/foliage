import { describe, expect, it } from 'vitest'
import { defaultLayers, parseTilemapDoc, serializeTilemapDoc, type TilemapDoc } from './format'
import { chunkKey, TilemapData } from './data'
import { ChunkError, decodeChunk, encodeChunk, loadTilemapData, takeDirtyChunks } from './chunks'
import { decodePack, encodePack } from './pack'
import { ATLAS_VERSION, builtinAtlas } from './art/atlas'
import { atlasFromData, atlasToData } from './art/atlas-data'
import { atlasFingerprint } from './art/fingerprint'
import { chunkQuads, MapResolver } from './autotile'
import { cellInfo, chunkShapes, findPath, mergeRects, WalkGrid } from './query'
import { applyOps, terrainValue } from './ops'
import { importedAtlas, TilesetFileSchema } from './imported'
import { BLOB_MASKS } from './art/shapes'
import { generateMap, STARTS } from './generate'
import { renderMap } from './render'
import { activePalette, presetDoc, setActivePalette } from '../kit2d/palette'

function blank(w = 40, h = 30, view: 'top' | 'side' = 'top'): { doc: TilemapDoc; data: TilemapData } {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look: 'classic', view, layers: defaultLayers(view), terrains: [], tiles: [], places: [], seed: 1 }
  return { doc, data: TilemapData.forDoc(doc) }
}

describe('tilemap format', () => {
  it('serializes stably and reads back', () => {
    const { doc } = blank()
    terrainValue(doc, 'grass')
    doc.places.push({ id: 'player-start', kind: 'player-start', x: 3, y: 4 })
    const text = serializeTilemapDoc(doc)
    const back = parseTilemapDoc(text)
    expect(back.ok).toBe(true)
    if (back.ok) expect(serializeTilemapDoc(back.doc)).toBe(text)
    // One place per line: moving one changes one line.
    expect(text.split('\n').filter((l) => l.includes('"player-start"')).length).toBe(1)
  })

  it('reports what is wrong in a bad file', () => {
    const r = parseTilemapDoc(JSON.stringify({ format: 'foliage.tilemap', size: [10, 10], layers: [] }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('layers')
  })
})

describe('chunks', () => {
  it('round-trips a chunk as text, layers by name', () => {
    const { doc, data } = blank(64, 64)
    data.set(0, 1, 2, 1)
    data.set(2, 31, 31, 300)
    const text = encodeChunk(doc, data, chunkKey(0, 0))!
    expect(text.split('\n')[1]).toBe('@ground')
    const other = TilemapData.forDoc(doc)
    decodeChunk(doc, other, chunkKey(0, 0), text)
    expect(other.get(0, 1, 2)).toBe(1)
    expect(other.get(2, 31, 31)).toBe(300)
    expect(other.get(0, 0, 0)).toBe(0)
    // An empty chunk needs no file.
    expect(encodeChunk(doc, data, chunkKey(1, 1))).toBeNull()
  })

  it('rejects a damaged chunk', () => {
    const { doc, data } = blank()
    expect(() => decodeChunk(doc, data, 0, 'foliage.tilemap-chunk 1\n@ground\n0101\n')).toThrow(ChunkError)
    expect(() => decodeChunk(doc, data, 0, 'nonsense')).toThrow(ChunkError)
  })

  it('saves only the chunks that changed, and loads them back', async () => {
    const { doc, data } = blank(100, 100)
    data.dirty.clear()
    data.set(0, 70, 5, 1)
    const writes = takeDirtyChunks('tilemaps/a.tilemap.json', doc, data)
    expect(writes.map((w) => w.path)).toEqual(['tilemaps/a.tilemap/2-0.chunk'])
    const files = new Map(writes.map((w) => [w.path, w.text!]))
    const { data: loaded, problems } = await loadTilemapData('tilemaps/a.tilemap.json', doc, { read: async (p) => files.get(p) ?? null })
    expect(problems).toEqual([])
    expect(loaded.get(0, 70, 5)).toBe(1)
  })

  it('packs chunks into one file', () => {
    const chunks = new Map([['0-0.chunk', 'foliage.tilemap-chunk 1\n@ground\nab\n'], ['1-0.chunk', 'foliage.tilemap-chunk 1\n']])
    expect(decodePack(encodePack(chunks))).toEqual(chunks)
  })

  it('tells neighbours on a chunk border to redraw', () => {
    const { data } = blank(64, 64)
    const seen: number[] = []
    data.listeners.add((keys) => seen.push(...keys))
    data.set(0, 31, 10, 1)
    expect(seen).toContain(chunkKey(0, 0))
    expect(seen).toContain(chunkKey(1, 0))
  })
})

describe('autotiling', () => {
  const atlas = builtinAtlas('classic', 'top')

  it('lays a higher terrain over a lower one at their edge, and one picture inside', () => {
    const { doc, data } = blank(20, 20)
    const grass = terrainValue(doc, 'grass')
    const water = terrainValue(doc, 'water')
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) data.set(0, x, y, x < 10 ? grass : water)
    const r = new MapResolver(doc, { atlases: [atlas] })
    const quads = chunkQuads(doc, data, r, 0, 0, 0)
    const at = (x: number, y: number) => quads.filter((q) => q.x === x && q.y === y)
    expect(at(3, 5)).toHaveLength(1) // inside the grass
    expect(at(15, 5)).toHaveLength(1) // inside the water
    const edge = at(9, 5) // grass cell by the water: water below, a grass edge on top
    expect(edge).toHaveLength(2)
    expect(atlas.pics[edge[0]!.pic]!.frames.length).toBe(4) // water is animated
    // Grass continues north, south and west; it ends to the east (N | S | SW | W | NW).
    expect(atlas.terrains.get('grass')!.blobs.map((b) => b[1 | 16 | 32 | 64 | 128])).toContain(edge[1]!.pic)
  })

  it('meets any two ground terrains (every pair draws something at the seam)', () => {
    const ids = ['water', 'sand', 'dirt', 'path', 'grass', 'tall-grass', 'snow', 'stone-floor', 'wood-floor', 'cave-floor', 'farmland']
    for (const a of ids) for (const b of ids) {
      if (a === b) continue
      const { doc, data } = blank(8, 4)
      const va = terrainValue(doc, a)
      const vb = terrainValue(doc, b)
      for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) data.set(0, x, y, x < 4 ? va : vb)
      const r = new MapResolver(doc, { atlases: [atlas] })
      const quads = chunkQuads(doc, data, r, 0, 0, 0)
      for (const x of [3, 4]) expect(quads.some((q) => q.x === x && q.y === 1), `${a} | ${b} at ${x}`).toBe(true)
      // The higher one draws its edge over the lower one: two pictures on its side of the seam.
      const top = r.byId.get(a)!.order > r.byId.get(b)!.order ? 3 : 4
      expect(quads.filter((q) => q.x === top && q.y === 1).length, `${a} over ${b}`).toBe(2)
    }
  })

  it('gives walls a face along their south side and their top above characters', () => {
    const { doc, data } = blank(10, 10)
    const wall = terrainValue(doc, 'stone-wall')
    for (let y = 2; y < 6; y++) for (let x = 2; x < 8; x++) data.set(2, x, y, wall)
    const r = new MapResolver(doc, { atlases: [atlas] })
    const quads = chunkQuads(doc, data, r, 2, 0, 0)
    const face = atlas.terrains.get('stone-wall')!.face
    expect(quads.find((q) => q.x === 4 && q.y === 5)!.pic).toBe(face[1]![2]) // bottom face row, middle
    expect(quads.find((q) => q.x === 4 && q.y === 4)!.pic).toBe(face[0]![2])
    expect(quads.find((q) => q.x === 4 && q.y === 3)!.slot).toBe(1) // top: above characters
    expect(quads.find((q) => q.x === 2 && q.y === 5)!.pic).toBe(face[1]![1]) // left end
  })

  it('splits an object into a part below characters and a part above', () => {
    const { doc, data } = blank(10, 10)
    data.set(2, 5, 6, terrainValue(doc, 'oak'))
    const r = new MapResolver(doc, { atlases: [atlas] })
    const quads = chunkQuads(doc, data, r, 2, 0, 0)
    expect(quads).toHaveLength(2)
    expect(quads.map((q) => q.slot).sort()).toEqual([0, 1])
    const below = quads.find((q) => q.slot === 0)!
    expect(below.y + below.h).toBe(7)
  })
})

describe('collision and meaning', () => {
  it('merges blocked cells into few rectangles', () => {
    const w = 6
    const mask = new Uint8Array(w * 4)
    for (let y = 0; y < 3; y++) for (let x = 1; x < 5; x++) mask[y * w + x] = 1
    expect(mergeRects(mask, w, 4)).toEqual([{ x: 1, y: 0, w: 4, h: 3 }])
    mask[3 * w + 1] = 1
    expect(mergeRects(mask, w, 4)).toHaveLength(2)
  })

  it('knows walls, water, bridges, one-way platforms and ladders', () => {
    const { doc, data } = blank(20, 20)
    data.set(0, 1, 1, terrainValue(doc, 'water'))
    data.set(0, 2, 1, terrainValue(doc, 'water'))
    data.set(1, 2, 1, terrainValue(doc, 'bridge'))
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] })
    expect(cellInfo(doc, data, r, 1, 1)).toMatchObject({ blocks: true, water: true, surface: 'water' })
    expect(cellInfo(doc, data, r, 2, 1)).toMatchObject({ blocks: false, surface: 'wood' })
    const side = blank(20, 20, 'side')
    for (let x = 0; x < 6; x++) side.data.set(1, x, 10, terrainValue(side.doc, 'platform'))
    side.data.set(2, 8, 5, terrainValue(side.doc, 'ladder'))
    side.data.set(2, 8, 6, terrainValue(side.doc, 'ladder'))
    const rs = new MapResolver(side.doc, { atlases: [builtinAtlas('classic', 'side')] })
    const shapes = chunkShapes(side.doc, side.data, rs, 0, 0)
    expect(shapes.oneWay).toEqual([{ x: 0, y: 10, w: 6, h: 1 }])
    expect(shapes.ladder).toEqual([{ x: 8, y: 5, w: 1, h: 2 }])
    expect(shapes.solid).toEqual([])
  })
})

describe('path finding', () => {
  it('goes around walls without cutting corners, and gives up when shut in', () => {
    const { doc, data } = blank(12, 12)
    applyOps(doc, data, [{ op: 'fill', terrain: 'grass', all: true }, { op: 'fill', terrain: 'stone-wall', rect: [5, 0, 1, 10] }])
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] })
    const grid = WalkGrid.build(doc, data, r)
    const path = findPath(grid, 2, 2, 8, 2)!
    expect(path.at(-1)).toEqual([8, 2])
    expect(path.some(([, y]) => y >= 10)).toBe(true)
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1]!
      const [bx, by] = path[i]!
      if (ax !== bx && ay !== by) expect(grid.walkable(bx, ay) && grid.walkable(ax, by)).toBe(true)
    }
    applyOps(doc, data, [{ op: 'fill', terrain: 'stone-wall', rect: [5, 10, 1, 2] }])
    expect(findPath(WalkGrid.build(doc, data, r), 2, 2, 8, 2)).toBeNull()
  })

  it('prefers roads', () => {
    const { doc, data } = blank(30, 10)
    applyOps(doc, data, [{ op: 'fill', terrain: 'tall-grass', all: true }, { op: 'fill', terrain: 'path', rect: [0, 8, 30, 1] }])
    const r = new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] })
    const path = findPath(WalkGrid.build(doc, data, r), 0, 7, 29, 7, { diagonal: false })!
    expect(path.filter(([, y]) => y === 8).length).toBeGreaterThan(20)
  })
})

describe('edit operations', () => {
  it('builds rooms with doors, text grids and wandering paths', () => {
    const { doc, data } = blank(40, 30)
    const r = applyOps(doc, data, [
      { op: 'fill', terrain: 'grass', all: true },
      { op: 'room', rect: [2, 2, 10, 8], floor: 'wood-floor', doors: [[6, 9]] },
      { op: 'grid', at: [20, 2], rows: ['~~~', '~s~'], legend: { '~': 'water', s: 'sand' } },
      { op: 'path', terrain: 'path', points: [[0, 20], [39, 22]], width: 2 },
    ])
    expect(r.lines).toHaveLength(4)
    const wall = doc.terrains.findIndex((t) => t.id === 'stone-wall') + 1
    expect(data.get(2, 2, 2)).toBe(wall)
    expect(data.get(2, 6, 9)).toBe(0) // the door
    expect(data.get(2, 6, 6)).toBe(0) // inside
    expect(doc.terrains[data.get(0, 21, 3) - 1]!.id).toBe('sand')
    let path = 0
    for (let x = 0; x < 40; x++) for (let y = 15; y < 28; y++) if (doc.terrains[data.get(0, x, y) - 1]?.id === 'path') path++
    expect(path).toBeGreaterThan(60)
  })

  it('adds a tileset terrain once however often it is painted (by its full name or its short one)', () => {
    const { doc, data } = blank(20, 10, 'side')
    applyOps(doc, data, [{ op: 'fill', terrain: 'art/tiles/meadow.tileset.json#meadow', rect: [0, 5, 10, 5] }])
    applyOps(doc, data, [{ op: 'fill', terrain: 'art/tiles/meadow.tileset.json#meadow', rect: [10, 6, 10, 4] }, { op: 'stamp', terrain: 'meadow', at: [[3, 4]] }])
    expect(doc.terrains).toEqual([{ id: 'meadow', source: 'art/tiles/meadow.tileset.json#meadow' }])
    // A different set with the same short name still gets its own.
    expect(terrainValue(doc, 'art/other.tileset.json#meadow')).toBe(2)
    expect(doc.terrains[1]).toEqual({ id: 'meadow-2', source: 'art/other.tileset.json#meadow' })
  })

  it('makes an outside ground tileset solid in side view (not seen from above), unless it says otherwise', () => {
    const sheet = { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) }
    const tiles = BLOB_MASKS.map((mask, id) => ({ id, mask }))
    const file = TilesetFileSchema.parse({ type: 'autotile', rule: 'blob47', tileSize: [8, 8], image: 'g.png', columns: 8, tiles })
    const spec = (f: typeof file, view: 'top' | 'side') => [...importedAtlas('art/g.tileset.json', sheet, f, { tile: 8, look: 'classic', view }).terrains.values()][0]!.spec
    expect(spec(file, 'side').blocks).toBe(true)
    expect(spec(file, 'top').blocks).toBe(false)
    expect(spec({ ...file, oneWay: true }, 'side').blocks).toBe(false)
    expect(spec({ ...file, blocks: false }, 'side').blocks).toBe(false)
  })

  it('draws the whole tiles of an outside set by its pattern, else a variant per cell (never only the first)', () => {
    const sheet = { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) }
    const tiles = BLOB_MASKS.map((mask, id) => ({ id, mask }))
    const full = tiles.find((t) => t.mask === 255)!.id
    const plain = TilesetFileSchema.parse({ type: 'autotile', rule: 'blob47', tileSize: [8, 8], image: 'g.png', columns: 8, tiles, variants: { [full]: [50, 51, 52] } })
    const pics = (f: typeof plain) => [...importedAtlas('art/g.tileset.json', sheet, f, { tile: 8, look: 'classic', view: 'top' }).terrains.values()][0]!
    expect(pics(plain)).toMatchObject({ period: 1, full: [full, 50, 51, 52] })
    const pattern = { size: 2, tiles: [full, 50, 51, 52] }
    expect(pics({ ...plain, pattern })).toMatchObject({ period: 2, full: [full, 50, 51, 52] })
    // A pattern that does not fit the sheet is left out.
    expect(pics({ ...plain, pattern: { size: 2, tiles: [full, 50, 51, 99] } }).period).toBe(1)
  })

  it('names the terrains it knows when one is unknown', () => {
    const { doc, data } = blank()
    expect(() => applyOps(doc, data, [{ op: 'fill', terrain: 'lava-grass', all: true }])).toThrow(/grass/)
  })
})

describe('starting maps', () => {
  it('makes every starting map, detailed and with a player start, the same for a seed', () => {
    for (const s of STARTS) {
      const a = generateMap({ start: s.id, seed: 5 })
      const b = generateMap({ start: s.id, seed: 5 })
      expect(a.doc.places.some((p) => p.kind === 'player-start'), s.id).toBe(true)
      expect(a.doc.terrains.length, s.id).toBeGreaterThan(0)
      expect(JSON.stringify([...a.data.counts(0)]), s.id).toBe(JSON.stringify([...b.data.counts(0)]))
      if (s.id !== 'blank') expect(a.doc.terrains.length, `${s.id} is varied`).toBeGreaterThan(3)
    }
  }, 60_000)

  it('draws a village with buildings plots marked', () => {
    const { doc, data } = generateMap({ start: 'village', seed: 3, size: [128, 96] })
    expect(doc.places.filter((p) => p.kind === 'building').length).toBeGreaterThanOrEqual(6)
    const img = renderMap(doc, data, new MapResolver(doc, { atlases: [builtinAtlas('classic', 'top')] }), { cell: 2 })
    expect(img.width).toBe(256)
  })

  it.each([[112, 80, 7], [56, 40, 19], [80, 60, 31], [224, 160, 81]])(
    'opens a farm by its well, on a clear walk from the farmhouse to the first field at %ix%i, seed %i',
    (w, h, seed) => {
      const { doc, data } = generateMap({ start: 'farm', size: [w, h], seed })
      const start = doc.places.find(p => p.kind === 'player-start')!
      const door = doc.places.find(p => p.kind === 'door' && p.tags?.includes('farmhouse'))!
      const well = doc.places.find(p => p.kind === 'prop' && p.tags?.includes('well'))!
      const fields = doc.places.filter(p => p.kind === 'field')
      const walls = doc.layers.findIndex(l => l.id === 'walls')
      const details = doc.layers.findIndex(l => l.id === 'details')
      expect(Math.hypot(start.x - door.x, start.y - door.y)).toBeLessThan(3)
      expect(Math.hypot(start.x - well.x, start.y - well.y)).toBeLessThan(4)
      expect(data.get(walls, well.x, well.y)).toBe(0)
      for (const verge of doc.places.filter(p => p.kind === 'path')) {
        const xs = verge.points!.map(([x]) => x)
        expect(Math.max(...xs) < door.x - 5 || Math.min(...xs) > door.x + 8).toBe(true)
      }
      const gate = fields[0]!.y - 1
      for (const x of [door.x, door.x + 1]) for (let y = door.y; y <= gate; y++) {
        expect(doc.terrains[data.get(0, x, y) - 1]?.id).toBe('path')
        expect(data.get(walls, x, y)).toBe(0)
      }
      for (const x of [door.x - 1, door.x + 2]) expect(doc.terrains[data.get(walls, x, gate) - 1]?.id).toBe('fence')
      // A generated crop should never have another crop painted under it.
      for (const p of fields) for (let x = p.x; x < p.x + p.w!; x++) for (let y = p.y; y < p.y + p.h!; y++) {
        expect(doc.terrains[data.get(0, x, y) - 1]?.id).toBe('farmland')
        expect(data.get(details, x, y)).toBe(0)
        expect(data.get(walls, x, y)).toBe(0)
      }
    },
  )

  it.each([
    [80, 60, 7], // Populate's brick house at (23, 41), across the street from the first lot.
    [150, 150, 7], // Plots on both sides of the north-south road.
    [106, 121, 89], // A roadside lamp used to stand in the middle of a walk.
    [64, 34, 1], // Little clearance between the last row of houses and the map edge.
  ])('connects every visible village door to the square at %ix%i, seed %i', (w, h, seed) => {
    const { doc, data } = generateMap({ start: 'village', size: [w, h], seed })
    const streets = new WalkGrid(w, h)
    const walls = doc.layers.findIndex((l) => l.id === 'walls')
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ground = doc.terrains[data.get(0, x, y) - 1]?.id
      if ((ground === 'path' || ground === 'stone-floor') && !data.get(walls, x, y)) streets.cost[y * w + x] = 1
    }
    for (const p of doc.places) {
      if (!['building', 'prop', 'field', 'yard'].includes(p.kind)) continue
      for (let y = p.y; y < p.y + (p.h ?? 1); y++) for (let x = p.x; x < p.x + (p.w ?? 1); x++) {
        if (p.kind === 'yard') expect(streets.walkable(x, y), p.id).toBe(false)
        streets.cost[y * w + x] = 0
      }
    }
    const plots = doc.places.filter((p) => p.kind === 'building')
    const doors = doc.places.filter((p) => p.kind === 'door')
    expect(plots.length).toBeGreaterThan(0)
    expect(doors).toHaveLength(plots.length)
    if (w === 80) expect(doors).toContainEqual(expect.objectContaining({ x: 23, y: 41, tags: ['house'] }))
    for (const p of plots) {
      const x = p.x + Math.floor(p.w! / 2), y = p.y + p.h!
      expect(doors).toContainEqual(expect.objectContaining({ x, y, facing: 'down' }))
      expect(streets.walkable(x, y), p.id).toBe(true)
      expect(findPath(streets, x, y, Math.round(w / 2) - 1, Math.round(h / 2), { diagonal: false }), p.id).not.toBeNull()
    }
  })
})

describe('starting maps save', () => {
  it('writes every starting map as a valid file at two sizes', () => {
    for (const s of STARTS) for (const k of [0.5, 2]) {
      const { doc } = generateMap({ start: s.id, seed: 11, size: [Math.round(s.size[0] * k), Math.round(s.size[1] * k)] })
      expect(() => serializeTilemapDoc(doc), `${s.id} x${k}`).not.toThrow()
    }
  }, 60_000)
})

describe('built-in atlas versions', () => {
  it('keeps painted foam between water and its bank, including on a restored atlas', () => {
    const previous = activePalette()
    try {
      setActivePalette(presetDoc('storybook'))
      const atlas = builtinAtlas('classic', 'top')
      const restored = atlasFromData(atlasToData(atlas, ATLAS_VERSION), ATLAS_VERSION)!
      expect([atlas.width, atlas.height]).toEqual([2048, 1024])
      const { doc, data } = blank(10, 10)
      const ids = ['grass', 'grass', 'water', 'deep-water', 'sand', 'sand', 'dirt', 'path', 'grass', 'grass']
      ids.forEach((id, x) => {
        const value = terrainValue(doc, id)
        for (let y = 0; y < 10; y++) data.set(0, x, y, value)
      })
      const r = new MapResolver(doc, { atlases: [restored] })
      const quads = chunkQuads(doc, data, r, 0, 0, 0)
      expect(quads).toEqual(chunkQuads(doc, data, new MapResolver(doc, { atlases: [atlas] }), 0, 0, 0))
      const at = (x: number, y: number) => quads.filter(q => q.x === x && q.y === y)
      const grass = restored.terrains.get('grass')!
      const foam = new Set(grass.foam!.flat())
      for (const x of [1, 4]) {
        const edge = at(x, 3)
        expect(edge).toHaveLength(3)
        expect(restored.pics[edge[0]!.pic]!.frames).toHaveLength(4)
        expect(foam.has(edge[1]!.pic)).toBe(true)
      }
      expect(quads.filter(q => foam.has(q.pic)).every(q => q.x === 1 || q.x === 4)).toBe(true)
      // Explicit gaps must stay transparent, even right beside a shoreline.
      data.set(0, 1, 4, 0)
      expect(chunkQuads(doc, data, r, 0, 0, 0).some(q => q.x === 1 && q.y === 3 && foam.has(q.pic))).toBe(false)
      // A custom tile marked water is not one of the built-in water pictures.
      data.set(0, 1, 4, terrainValue(doc, 'grass'))
      r.byId.get('water')!.atlas = 1
      expect(chunkQuads(doc, data, r, 0, 0, 0).some(q => q.x === 1 && foam.has(q.pic))).toBe(false)
      // A path cut through a bare patch must never get the thickest clump
      // at the edge, and a lush patch must never pick the barest one.
      const cover = grass.edgeDensity!
      expect(cover).toContain(0)
      expect(cover).toContain(1)
      for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) data.set(0, x, y, terrainValue(doc, 'grass'))
      for (const target of [0, 1]) {
        const index = cover.indexOf(target)
        const x = index % grass.period
        const y = Math.floor(index / grass.period)
        const beside = x ? x - 1 : x + 1
        data.set(0, beside, y, terrainValue(doc, 'path'))
        const edge = chunkQuads(doc, data, r, 0, 0, 0).filter(q => q.x === x && q.y === y)
        expect(edge).toHaveLength(2)
        expect(grass.blobs[target ? 0 : 2]!.includes(edge[1]!.pic)).toBe(false)
        data.set(0, beside, y, terrainValue(doc, 'grass'))
      }
    } finally {
      setActivePalette(previous)
    }
  }, 60_000)

  // Atlases are kept between sessions by ATLAS_VERSION. When the art changes, these fingerprints
  // change: bump ATLAS_VERSION in art/atlas.ts and record the new ones here (under the new version).
  const FINGERPRINTS: Record<number, Record<string, string>> = {
    7: { 'classic-top': '6d3539d1', 'classic-side': 'f7ecded1', 'rich-top': '27fd0764', 'rich-side': 'adbe3ad8' },
    // 8: side-view ground drawn to the cell's edges (matches its colliders), side trees on the ground. Top-down unchanged.
    8: { 'classic-top': '6d3539d1', 'classic-side': 'c1e80384', 'rich-top': '27fd0764', 'rich-side': 'd293fbc8' },
    // 9: side view: slopes in the ground's texture with crest and foot lips, flat-topped water filling to walls,
    // ragged boundaries between natural grounds, arched windows in back walls. Top-down unchanged.
    9: { 'classic-top': '6d3539d1', 'classic-side': 'c28b400b', 'rich-top': '27fd0764', 'rich-side': '44b6dd0b' },
    // 10: shores and field-matched grass for painted top-down palettes only. Kit colors stay unchanged.
    10: { 'classic-top': '6d3539d1', 'classic-side': 'c28b400b', 'rich-top': '27fd0764', 'rich-side': '44b6dd0b' },
  }

  it('the art matches its version (bump ATLAS_VERSION when the pictures change)', () => {
    const now: Record<string, string> = {}
    for (const look of ['classic', 'rich'] as const) for (const view of ['top', 'side'] as const) now[`${look}-${view}`] = atlasFingerprint(builtinAtlas(look, view))
    expect(now).toEqual(FINGERPRINTS[ATLAS_VERSION])
  }, 120_000)

  it('an atlas survives being kept as data, and another version is refused', () => {
    const atlas = builtinAtlas('classic', 'top')
    const data = atlasToData(atlas, ATLAS_VERSION)
    const back = atlasFromData(data, ATLAS_VERSION)!
    expect(back).not.toBeNull()
    expect(atlasFingerprint(back)).toBe(atlasFingerprint(atlas))
    expect(back.terrains.get('grass')!.blobs.length).toBe(atlas.terrains.get('grass')!.blobs.length)
    expect(Array.from(back.terrains.get('path')!.blob)).toEqual(Array.from(atlas.terrains.get('path')!.blob))
    expect(atlasFromData(data, ATLAS_VERSION + 1)).toBeNull()
  }, 60_000)
})

describe('starting maps have something to look at', () => {
  it('side views name their enemies and set out coins and props; castle windows open the back wall', () => {
    for (const start of ['hills', 'cave-run', 'castle', 'floating-islands'] as const) {
      const { doc } = generateMap({ start, seed: 3 })
      const kinds = new Set(doc.places.map((p) => p.kind))
      expect(kinds.has('player-start'), start).toBe(true)
      expect(doc.places.some((p) => p.kind === 'item' || p.kind === 'chest'), start).toBe(true)
      if (start === 'cave-run' || start === 'castle') {
        expect(doc.places.filter((p) => p.kind === 'enemy').every((p) => p.tags?.length), start).toBe(true)
        expect(doc.places.some((p) => p.kind === 'prop'), start).toBe(true)
      }
    }
    const castle = generateMap({ start: 'castle', seed: 3 })
    const back = castle.doc.layers.findIndex((l) => l.id === 'back')
    let holes = 0
    for (let y = 6; y < castle.doc.size[1] - 8; y++) for (let x = 0; x < castle.doc.size[0]; x++) if (!castle.data.get(back, x, y)) holes++
    expect(holes).toBeGreaterThan(50)
  }, 60_000)

  it('top-down ground has no single-cell spurs of soft ground left by the generators', () => {
    const { doc, data } = generateMap({ start: 'meadow', seed: 4 })
    const soft = new Set(['grass', 'tall-grass', 'dirt-light'].map((id) => doc.terrains.findIndex((t) => t.id === id) + 1))
    let spurs = 0
    for (let y = 1; y < doc.size[1] - 1; y++) for (let x = 1; x < doc.size[0] - 1; x++) {
      const v = data.get(0, x, y)
      if (!soft.has(v)) continue
      const same = [data.get(0, x - 1, y), data.get(0, x + 1, y), data.get(0, x, y - 1), data.get(0, x, y + 1)].filter((n) => n === v).length
      if (same === 0) spurs++
    }
    expect(spurs).toBeLessThan(10)
  }, 60_000)
})
