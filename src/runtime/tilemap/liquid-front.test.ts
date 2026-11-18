/**
 * Side-view water and lava draw over what is in them (a hero wading in a pond is under its surface):
 * whole behind characters as before, and again see-through in front of them, at the map's
 * `liquidFront`. Top-down water is ground and stays under everything; 0 turns it off.
 */
import { describe, expect, it } from 'vitest'
import type { Mesh, MeshBasicMaterial } from 'three'
import { builtinAtlas } from '@shared/tilemap/art/atlas'
import { TilemapData } from '@shared/tilemap/data'
import { DEFAULT_LIQUID_FRONT, defaultLayers, liquidFrontOf, TilemapDocSchema, type TilemapDoc } from '@shared/tilemap/format'
import { terrainValue } from '@shared/tilemap/ops'
import { TILE_ABOVE_ORDER, TILE_BELOW_ORDER, TilemapView } from './view'

function pond(view: 'side' | 'top', extra: Partial<TilemapDoc> = {}): { doc: TilemapDoc; data: TilemapData } {
  const water = view === 'side' ? 'side-water' : 'water'
  const ground = view === 'side' ? 'side-grass' : 'grass'
  const doc = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [24, 16], view, look: 'rich', layers: defaultLayers(view), terrains: [{ id: ground }, { id: water }], ...extra })
  const data = new TilemapData(24, 16, doc.layers.length)
  const g = terrainValue(doc, ground)
  const w = terrainValue(doc, water)
  const groundLayer = doc.layers.findIndex((l) => l.id === 'ground')
  const detailLayer = doc.layers.findIndex((l) => l.id === 'details')
  for (let x = 0; x < 24; x++) for (let y = 10; y < 16; y++) data.set(groundLayer, x, y, g)
  // A pond 6 wide and 2 deep in the ground.
  for (let x = 9; x < 15; x++) for (let y = 10; y < 12; y++) {
    data.set(groundLayer, x, y, 0)
    data.set(detailLayer, x, y, w)
  }
  return { doc, data }
}

function meshes(doc: TilemapDoc, data: TilemapData): Mesh[] {
  builtinAtlas(doc.look, doc.view)
  const view = new TilemapView()
  view.setMap(doc, data)
  view.prepare(null, 0, 1000)
  const out: Mesh[] = []
  view.object.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh)
  })
  view.dispose()
  return out
}

describe('side-view water over what is in it', () => {
  it('draws the pond whole behind characters and again see-through in front of them', () => {
    const { doc, data } = pond('side')
    expect(liquidFrontOf(doc)).toBe(DEFAULT_LIQUID_FRONT)
    const all = meshes(doc, data)
    const front = all.filter((m) => m.userData.liquidFront)
    expect(front.length).toBeGreaterThan(0)
    for (const m of front) {
      expect(m.renderOrder).toBeGreaterThanOrEqual(TILE_ABOVE_ORDER)
      expect(m.userData.sort2d).toBe('above')
      expect((m.material as MeshBasicMaterial).opacity).toBeCloseTo(DEFAULT_LIQUID_FRONT, 2)
      // Only the water's own pictures: 6 x 2 cells.
      expect((m.geometry.userData.quads as unknown[]).length).toBe(12)
    }
    // Behind, the water is still there in full (the pond looks the same where nothing is in it).
    const behind = all.filter((m) => !m.userData.liquidFront && m.renderOrder < 0)
    expect(behind.every((m) => m.renderOrder >= TILE_BELOW_ORDER)).toBe(true)
    const waterBehind = behind.reduce((n, m) => n + (m.geometry.userData.quads as { liquid?: true }[]).filter((q) => q.liquid).length, 0)
    expect(waterBehind).toBe(12)
  })

  it('follows the map setting (0: only behind, as before) and never touches top-down maps', () => {
    const tuned = pond('side', { liquidFront: 0.8 })
    const front = meshes(tuned.doc, tuned.data).filter((m) => m.userData.liquidFront)
    expect(front.length).toBeGreaterThan(0)
    for (const m of front) expect((m.material as MeshBasicMaterial).opacity).toBeCloseTo(0.8, 2)
    const off = pond('side', { liquidFront: 0 })
    expect(meshes(off.doc, off.data).filter((m) => m.userData.liquidFront)).toEqual([])
    const top = pond('top')
    expect(liquidFrontOf(top.doc)).toBe(0)
    expect(meshes(top.doc, top.data).filter((m) => m.userData.liquidFront)).toEqual([])
    expect(meshes(top.doc, top.data).every((m) => m.renderOrder < 0)).toBe(true)
  })
})
