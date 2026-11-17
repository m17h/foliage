/**
 * B12: a terrain whose file was removed (deleted elsewhere, or an undo of
 * Claude's changes took it away) must disappear from the viewport at once,
 * even while the scene still has the object.
 */
import { describe, expect, it, vi } from 'vitest'
import { Group, Object3D } from 'three'
import type { OpenTerrainLike, TerrainSource } from './terrain-views'

const made: FakeView[] = []
class FakeView {
  readonly object = new Object3D()
  readonly ground = new Object3D()
  terrain: unknown = null
  disposed = false
  constructor() { made.push(this) }
  setTerrain(doc: unknown): void { this.terrain = doc }
  setShadows(): void {}
  reloadFile(): void {}
  get terrainDoc(): unknown { return this.terrain }
  dispose(): void {
    this.disposed = true
    this.object.removeFromParent()
  }
}
vi.mock('@runtime/terrain/view', () => ({ TerrainView: FakeView }))

const { EditorTerrains } = await import('./terrain-views')

function fakeSource() {
  const open = new Map<string, OpenTerrainLike>()
  const listeners = new Set<() => void>()
  const source: TerrainSource = {
    open: async (path) => open.get(path) ?? null,
    get: (path) => open.get(path) ?? null,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  return { source, open, changed: () => { for (const fn of listeners) fn() } }
}
const component = { file: 'terrains/hills.terrain.json', castShadow: true, receiveShadow: true } as never

describe('B12: removed terrains leave the viewport', () => {
  it('stops drawing a terrain whose file is gone, while the object stays in the scene', async () => {
    made.length = 0
    const { source, open, changed } = fakeSource()
    open.set('terrains/hills.terrain.json', { path: 'terrains/hills.terrain.json', doc: { name: 'hills' } as never, data: {} as never })
    const terrains = new EditorTerrains({ url: (p) => p, models: {} as never, onChange: () => undefined, source })
    const group = new Group()
    terrains.apply('ground', group, component)
    await vi.waitFor(() => expect(made[0]!.terrain).toEqual({ name: 'hills' }))
    // The file is removed: the store closes the terrain and tells the views.
    open.delete('terrains/hills.terrain.json')
    changed()
    await vi.waitFor(() => expect(made[0]!.disposed).toBe(true))
    // An empty view stands in (nothing drawn), in the same place.
    expect(terrains.size).toBe(1)
    expect(made[1]!.terrain).toBeNull()
    expect(group.children).toEqual([made[1]!.object])
    expect(terrains.view('ground')).toBe(made[1])
  })

  it('a terrain reloaded from scratch (same file) is shown again', async () => {
    made.length = 0
    const { source, open, changed } = fakeSource()
    const path = 'terrains/hills.terrain.json'
    open.set(path, { path, doc: { name: 'v1' } as never, data: {} as never })
    const terrains = new EditorTerrains({ url: (p) => p, models: {} as never, onChange: () => undefined, source })
    terrains.apply('ground', new Group(), component)
    await vi.waitFor(() => expect(made[0]!.terrain).toEqual({ name: 'v1' }))
    const reloaded = { path, doc: { name: 'v2' } as never, data: {} as never }
    // Closed for a moment, then open again by the time the view asks.
    let first = true
    source.get = (p) => (first ? ((first = false), null) : p === path ? reloaded : null)
    source.open = async () => reloaded
    changed()
    await vi.waitFor(() => expect(made[0]!.terrain).toEqual({ name: 'v2' }))
    expect(made[0]!.disposed).toBe(false)
  })
})
