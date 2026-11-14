import { describe, expect, it } from 'vitest'
import { TerrainData } from './data'
import { defaultLayers, defaultScatter, parseTerrainDoc, serializeTerrainDoc, TerrainDocSchema, tilePath, parseTilePath } from './format'
import { TerrainEdit, redoPatch, undoPatch } from './history'
import { allTiles, decodeTile, loadTerrainData, takeDirtyTiles, TileError } from './tiles'
import { generateTerrain } from './generate'

function sampleDoc() {
  return TerrainDocSchema.parse({ size: 256, resolution: 256, layers: defaultLayers(), scatter: defaultScatter() })
}

/** An in-memory project folder. */
function memoryIO(files: Map<string, Uint8Array>) {
  return { read: async (path: string) => files.get(path) ?? null }
}

describe('terrain description', () => {
  it('round-trips through JSON and rejects bad documents', () => {
    const doc = sampleDoc()
    const parsed = parseTerrainDoc(serializeTerrainDoc(doc))
    expect(parsed.ok && parsed.doc).toEqual(doc)
    expect(parseTerrainDoc('{"resolution": 300}').ok).toBe(false)
    expect(parseTerrainDoc('{"heightRange": [10, 5]}').ok).toBe(false)
    expect(parseTerrainDoc('{"layers": [{"id":"a","name":"A"},{"id":"a","name":"B"}]}').ok).toBe(false)
    expect(parseTerrainDoc('not json').ok).toBe(false)
  })

  it('names tile files and parses them back', () => {
    const path = tilePath('terrains/island.terrain.json', 'h', 2, 3)
    expect(path).toBe('terrains/island.terrain/h-2-3.bin')
    expect(parseTilePath('terrains/island.terrain.json', path)).toEqual({ kind: 'h', tx: 2, tz: 3 })
    expect(parseTilePath('terrains/island.terrain.json', 'terrains/other.terrain/h-0-0.bin')).toBeNull()
  })
})

describe('terrain tiles', () => {
  it('round-trips heights (within 16-bit precision), paint, cover and objects', async () => {
    const { doc, data } = generateTerrain({ start: 'hills', size: 256, resolution: 256, seed: 4 })
    const files = new Map<string, Uint8Array>()
    for (const write of allTiles('t.terrain.json', doc, data)) if (write.bytes) files.set(write.path, write.bytes)
    const { data: loaded, problems } = await loadTerrainData('t.terrain.json', doc, memoryIO(files))
    expect(problems).toEqual([])
    const step = (doc.heightRange[1] - doc.heightRange[0]) / 65535
    let maxError = 0
    for (let i = 0; i < data.count; i++) maxError = Math.max(maxError, Math.abs(loaded.heights[i]! - data.heights[i]!))
    expect(maxError).toBeLessThanOrEqual(step)
    expect(loaded.paint).toEqual(data.paint)
    expect(loaded.cover).toEqual(data.cover)
    expect(loaded.objectCount()).toBe(data.objectCount())
    const a = data.allObjects()[10]!
    const b = loaded.allObjects().find((o) => Math.abs(o.x - a.x) < 0.01 && Math.abs(o.z - a.z) < 0.01)!
    expect(b.type).toBe(a.type)
    expect(b.scale).toBeCloseTo(a.scale, 2)
    // Smooth heights compress well: far below the raw 2 bytes per sample.
    const heightBytes = [...files].filter(([p]) => p.includes('/h-')).reduce((n, [, b]) => n + b.length, 0)
    expect(heightBytes).toBeLessThan(data.count * 2 * 0.7)
  })

  it('saves only the tiles a change touched', () => {
    const doc = TerrainDocSchema.parse({ size: 512, resolution: 512 })
    const data = TerrainData.forDoc(doc)
    data.heights[10 * data.n + 10] = 5
    data.touch('h', { x0: 10, z0: 10, x1: 11, z1: 11 })
    const writes = takeDirtyTiles('t.terrain.json', doc, data)
    expect(writes.map((w) => w.path)).toEqual(['t.terrain/h-0-0.bin'])
    expect(takeDirtyTiles('t.terrain.json', doc, data)).toEqual([])
    // A border sample also touches the neighbors (their normals change).
    data.touch('h', { x0: 128, z0: 5, x1: 129, z1: 6 })
    expect(takeDirtyTiles('t.terrain.json', doc, data).map((w) => w.path).sort()).toEqual(['t.terrain/h-0-0.bin', 't.terrain/h-1-0.bin'])
  })

  it('detects damaged tiles and keeps loading the rest', async () => {
    const { doc, data } = generateTerrain({ start: 'hills', size: 256, resolution: 256, seed: 2, scatter: false })
    const files = new Map<string, Uint8Array>()
    for (const write of allTiles('t.terrain.json', doc, data)) if (write.bytes) files.set(write.path, write.bytes)
    const victim = 't.terrain/h-1-1.bin'
    const bytes = files.get(victim)!.slice()
    bytes[bytes.length - 5] = bytes[bytes.length - 5]! ^ 0xff
    files.set(victim, bytes)
    files.set('t.terrain/p-0-0.bin', new Uint8Array([1, 2, 3]))
    const { data: loaded, problems } = await loadTerrainData('t.terrain.json', doc, memoryIO(files))
    expect(problems.map((p) => p.path).sort()).toEqual(['t.terrain/h-1-1.bin', 't.terrain/p-0-0.bin'])
    // The damaged tile is flat; its neighbors loaded.
    expect(loaded.heights[130 * loaded.n + 130]).toBe(0)
    expect(Math.abs(loaded.heights[10 * loaded.n + 10]! - data.heights[10 * data.n + 10]!)).toBeLessThan(0.05)
    expect(() => decodeTile(loaded, 'h', 0, 0, new Uint8Array(30))).toThrow(TileError)
  })
})

describe('terrain undo', () => {
  it('restores exactly what an edit changed, and redoes it', () => {
    const data = new TerrainData(256, 256)
    const edit = new TerrainEdit(data, 'Raise')
    edit.capture('h', { x0: 100, z0: 100, x1: 140, z1: 140 })
    for (let z = 100; z < 140; z++) for (let x = 100; x < 140; x++) data.heights[z * data.n + x] = 3
    edit.captureObjects([0])
    data.addObject({ type: 'pine', x: -120, z: -120, rot: 0, scale: 1 })
    const patch = edit.finish()!
    undoPatch(data, patch)
    expect(data.heights.every((h) => h === 0)).toBe(true)
    expect(data.objectCount()).toBe(0)
    redoPatch(data, patch)
    expect(data.heights[120 * data.n + 120]).toBe(3)
    expect(data.objectCount()).toBe(1)
    // The edit touched 4 tiles: it holds those (before and after), not the whole terrain.
    expect(patch.bytes).toBeLessThanOrEqual(4 * 128 * 128 * 4 * 2 + 1000)
  })
})
