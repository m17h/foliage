import { describe, expect, it } from 'vitest'
import { TilemapDocSchema } from './format'
import { TilemapData } from './data'
import { MapResolver } from './autotile'
import { importedAtlas, type TilesetFile, TilesetFileSchema } from './imported'
import { renderMap } from './render'
import { BLOB_MASKS, E, N, NE, NW, S, SE, SW, W } from './art/shapes'
import { diagonalOf } from './diagonals'

const T = 16
/** A plain set: red ground with a 1 px dark outline where a side is open. */
function sheet(): { image: { width: number; height: number; data: Uint8ClampedArray }; tiles: TilesetFile['tiles'] } {
  const cols = 8
  const rows = Math.ceil(BLOB_MASKS.length / cols)
  const image = { width: cols * T, height: rows * T, data: new Uint8ClampedArray(cols * T * rows * T * 4) }
  BLOB_MASKS.forEach((m, id) => {
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const line = (y === 0 && !(m & N)) || (y === T - 1 && !(m & S)) || (x === 0 && !(m & W)) || (x === T - 1 && !(m & E))
      image.data.set(line ? [40, 0, 0, 255] : [200, 0, 0, 255], ((Math.floor(id / cols) * T + y) * image.width + (id % cols) * T + x) * 4)
    }
  })
  return { image, tiles: BLOB_MASKS.map((mask, id) => ({ id, mask })) }
}

function draw(diagonals: { file?: boolean; map?: boolean }) {
  const { image, tiles } = sheet()
  const file = TilesetFileSchema.parse({ type: 'autotile', rule: 'blob47', tileSize: [T, T], image: 'p.png', columns: 8, tiles, ...(diagonals.file ? { diagonals: true } : {}) })
  const atlas = importedAtlas('p.tileset.json', image, file, { tile: T, look: 'classic', view: 'top' })
  const doc = TilemapDocSchema.parse({ size: [8, 8], look: 'classic', view: 'top', layers: [{ id: 'ground', name: 'Ground' }], terrains: [{ id: 'p', source: 'p.tileset.json#p', ...(diagonals.map !== undefined ? { diagonals: diagonals.map } : {}) }] })
  const data = TilemapData.forDoc(doc)
  for (let y = 0; y < 8; y++) for (let x = 0; x <= y; x++) data.set(0, x, y, 1)
  const resolver = new MapResolver(doc, { atlases: [atlas, atlas], importedTerrain: () => ({ atlas: 1, pics: [...atlas.terrains.values()][0]! }) })
  const img = renderMap(doc, data, resolver, { cell: T, background: [0, 0, 255] })
  return (x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)]
}

describe('straight diagonals', () => {
  it('a staircase corner takes a cut; a plain corner, an end and an inside do not; a longer step is cut half', () => {
    expect(diagonalOf(S | W | NW | SE)).toBeGreaterThanOrEqual(0)
    expect(diagonalOf(S | W | NW | SE | SW)).toBe(diagonalOf(S | W | NW | SE) + 1)
    expect(diagonalOf(S | W | SW)).toBe(-1)
    expect(diagonalOf(S | W | SW | NW)).toBe(diagonalOf(S | W | SW | NW | SE) + 2)
    expect(diagonalOf(255)).toBe(-1)
    expect(diagonalOf(N | E | NW | SE | NE)).toBeGreaterThanOrEqual(0)
  })

  it('cuts the steps along the diagonal and dresses the cut with the set’s own outline', () => {
    const at = draw({ file: true })
    for (const cell of [2, 3, 4]) {
      const px = (dx: number, dy: number) => at(cell * T + dx, cell * T + dy)
      expect(px(12, 3)).toEqual([0, 0, 255])
      expect(px(3, 12)).toEqual([200, 0, 0])
      expect(px(8, 8)).toEqual([40, 0, 0])
    }
  })

  it('sets without it stay as they were; a map can turn it on or off for its terrain', () => {
    const corner = (at: ReturnType<typeof draw>) => at(3 * T + 12, 3 * T + 3)
    expect(corner(draw({}))).toEqual([200, 0, 0])
    expect(corner(draw({ map: true }))).toEqual([0, 0, 255])
    expect(corner(draw({ file: true, map: false }))).toEqual([200, 0, 0])
  })
})
void [NE]
