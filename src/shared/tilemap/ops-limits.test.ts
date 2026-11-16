import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './format'
import { TilemapData } from './data'
import { applyOps, checkTilemapOps, TilemapOpSchema, TILEMAP_OP_LIMITS, type TilemapOp } from './ops'

function blank(w = 40, h = 30): { doc: TilemapDoc; data: TilemapData } {
  const doc: TilemapDoc = { format: 'foliage.tilemap', version: 1, size: [w, h], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [], tiles: [], places: [], seed: 1 }
  return { doc, data: TilemapData.forDoc(doc) }
}

describe('tilemap operation limits', () => {
  it('refuses coordinates and sizes far outside any map', () => {
    expect(TilemapOpSchema.safeParse({ op: 'room', rect: [0, 0, 1e9, 1e9] }).success).toBe(false)
    expect(TilemapOpSchema.safeParse({ op: 'path', terrain: 'path', points: [[0, 0], [1e9, 0]] }).success).toBe(false)
    expect(TilemapOpSchema.safeParse({ op: 'fill', terrain: 'grass', circle: [0, 0, 1e7] }).success).toBe(false)
    expect(TilemapOpSchema.safeParse({ op: 'room', rect: [-10, -10, 100, 100] }).success).toBe(true)
  })

  it('refuses an operation that would touch too many cells, saying the limit, before changing anything', () => {
    const { doc, data } = blank(4096, 4096)
    const ops: TilemapOp[] = [{ op: 'fill', terrain: 'grass', rect: [0, 0, 4, 4] }, { op: 'erase', all: true }]
    expect(() => applyOps(doc, data, ops)).toThrow(`limit is ${TILEMAP_OP_LIMITS.cellsPerOp.toLocaleString('en-US')} cells per operation`)
    expect(data.usedChunks().size).toBe(0)
    expect(doc.terrains).toEqual([])
    // A long, wide path across a big map many times over.
    const zigzag = Array.from({ length: 100 }, (_, i) => [i % 2 ? 8000 : 0, i * 40] as [number, number])
    expect(() => checkTilemapOps(doc, data, [{ op: 'path', terrain: 'path', points: zigzag, width: 40 }])).toThrow(/make the path shorter or narrower/)
    // Many big operations together.
    const layerFill: TilemapOp = { op: 'fill', terrain: 'grass', all: true }
    expect(() => checkTilemapOps(doc, data, [layerFill, layerFill, layerFill])).toThrow(/cells per call/)
  })

  it('allows real level edits', () => {
    const { doc, data } = blank(1024, 1024)
    expect(() => checkTilemapOps(doc, data, [
      { op: 'fill', terrain: 'grass', all: true },
      { op: 'erase', all: true },
      { op: 'path', terrain: 'path', points: [[0, 0], [1023, 1023]], width: 6 },
      { op: 'room', rect: [10, 10, 200, 100] },
    ])).not.toThrow()
  })

  it('a room partly off the map paints only its cells on the map, the same as before', () => {
    const { doc, data } = blank(20, 20)
    applyOps(doc, data, [{ op: 'room', rect: [-5, -5, 15, 15], floor: 'dirt' }])
    let walls = 0
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) for (let l = 0; l < doc.layers.length; l++) if (data.get(l, x, y)) walls++
    expect(walls).toBeGreaterThan(0)
    // Nothing beyond the room's far corner.
    for (let l = 0; l < doc.layers.length; l++) expect(data.get(l, 12, 12)).toBe(0)
  })

  it('scatter keeps its spacing quickly on a big area', () => {
    const { doc, data } = blank(1024, 1024)
    const started = performance.now()
    const result = applyOps(doc, data, [{ op: 'scatter', terrain: 'oak', all: true, count: 20000, spacing: 3, seed: 7 }])
    expect(performance.now() - started).toBeLessThan(5000)
    expect(result.lines[0]).toMatch(/scatter oak: \d+ placed/)
    const placed: [number, number][] = []
    for (let l = 0; l < doc.layers.length; l++) for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if (data.get(l, x, y)) placed.push([x, y])
    let crowded = 0
    for (const [i, [ax, ay]] of placed.entries()) for (const [bx, by] of placed.slice(i + 1)) if (Math.abs(ax - bx) < 3 && Math.abs(ay - by) < 3) crowded++
    expect(placed.length).toBeGreaterThan(100)
    expect(crowded).toBe(0)
  })
})
