import { afterEach, describe, expect, it } from 'vitest'
import { TerrainData } from '@shared/terrain/data'
import { keptAtDensity } from '@shared/terrain/density'
import { serializeTerrainDoc, TerrainDocSchema, type TerrainDoc } from '@shared/terrain/format'
import { allTiles } from '@shared/terrain/tiles'
import { createTestGame, type TestGame } from '../testing'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

const PATH = 'terrains/t.terrain.json'

async function game(density: number | undefined) {
  const doc: TerrainDoc = TerrainDocSchema.parse({ size: 128, resolution: 128, scatter: [{ id: 'rock', name: 'Rock', source: 'rock', collider: true, spacing: 0, ...(density === undefined ? {} : { density }) }] })
  const data = TerrainData.forDoc(doc)
  for (let i = 0; i < 200; i++) data.addObject({ type: 'rock', x: -50 + (i % 20) * 5, z: -50 + Math.floor(i / 20) * 5, rot: 0, scale: 1 })
  const files = new Map<string, Uint8Array>([[PATH, new TextEncoder().encode(serializeTerrainDoc(doc))]])
  for (const w of allTiles(PATH, doc, data)) if (w.bytes) files.set(w.path, w.bytes)
  current = await createTestGame({ entities: [{ id: 'land', name: 'Land', components: { terrain: { file: PATH } } }] }, [], { files })
  current.step(1)
  const terrain = current.world.getEntity('land')!.terrain!
  const objects = () => (terrain as unknown as { physics: { counts(): { objects: number } } }).physics.counts().objects
  const assets = (current.world.services as unknown as { terrains: { get(p: string): { doc: TerrainDoc } | null; setDescription(p: string, d: TerrainDoc, live?: boolean): void; settle(): void } }).terrains
  return { objects, assets, doc }
}

describe('scatter density and colliders', () => {
  it('keeps a stable share of objects', () => {
    const kept = Array.from({ length: 2000 }, (_, i) => keptAtDensity({ density: 0.3 }, i * 0.37, i * 1.13)).filter(Boolean).length
    expect(kept / 2000).toBeGreaterThan(0.25)
    expect(kept / 2000).toBeLessThan(0.35)
    // Lower densities keep a subset of what higher ones keep (the same ones stay as it moves).
    for (let i = 0; i < 300; i++) if (keptAtDensity({ density: 0.2 }, i, -i)) expect(keptAtDensity({ density: 0.6 }, i, -i)).toBe(true)
  })

  it('gives only the objects drawn a collider, from Play start and once a drag ends', async () => {
    const all = await game(undefined)
    expect(all.objects()).toBe(200)
    all.assets.settle()
    current!.dispose()

    const { objects, assets, doc } = await game(0.3)
    const start = objects()
    expect(start).toBeGreaterThan(40)
    expect(start).toBeLessThan(80)
    // During a drag (live) the colliders wait...
    const full = { ...doc, scatter: doc.scatter.map((t) => ({ ...t, density: 1 })) }
    assets.setDescription(PATH, full, true)
    expect(objects()).toBe(start)
    // ...and follow when it ends.
    assets.settle()
    expect(objects()).toBe(200)
    // A settled change applies at once.
    assets.setDescription(PATH, { ...full, scatter: full.scatter.map((t) => ({ ...t, density: 0 })) }, false)
    expect(objects()).toBe(0)
  })
})
