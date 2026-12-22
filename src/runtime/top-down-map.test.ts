/** Walk a real tile map from above (src/test-projects/top-down-map) with real input and physics:
 * two chunks, a wall over their shared edge and a shore, crates that stay taken. */
import { expect, it } from 'vitest'
import TakeCrates from '../test-projects/top-down-map/behaviors/TakeCrates'
import scene from '../test-projects/top-down-map/scenes/main.scene.json'
import { createTestGame } from './testing'

const root = '../test-projects/top-down-map/'
const text = import.meta.glob<string>([
  '../test-projects/top-down-map/tilemaps/**/*',
  '../test-projects/top-down-map/ui/*.json',
], { query: '?raw', import: 'default', eager: true })
const files = new Map(Object.entries(text).map(([path, source]) => [path.slice(root.length), new TextEncoder().encode(source)]))

async function open(save?: string | null) {
  // The art is not under test: keep the map, its colliders and the crates.
  const doc = structuredClone(scene) as { entities: { components: Record<string, unknown> }[] }
  for (const e of doc.entities) delete e.components.sprite
  const t = await createTestGame(doc, [{ path: 'behaviors/TakeCrates.ts', exports: { default: TakeCrates } }], { tilemaps: true, files, save })
  // Read anew each time: Continue builds the scene again.
  const at = () => t.world.getEntity('player')!.position
  const press = (code: string, frames: number) => {
    t.input.applySynthetic([{ kind: 'key', code, down: true }])
    t.step(frames)
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.step(24)
  }
  const walk = (to: number, axis: 'x' | 'y' = 'x') => {
    const delta = to - at()[axis]
    press(axis === 'x' ? delta > 0 ? 'KeyD' : 'KeyA' : delta > 0 ? 'KeyW' : 'KeyS', Math.round(Math.abs(delta) * 15))
    expect(at()[axis], axis + ' = ' + to).toBeCloseTo(to, 0)
  }
  t.step(60)
  press('Enter', 9)
  // Continue loads the saved scene.
  await new Promise((resolve) => setTimeout(resolve, 0))
  t.step(60)
  expect(t.errors).toEqual([])
  expect(t.warnings).toEqual([])
  return { t, at, press, walk }
}

it('a top-down map walks across its chunk edge, with walls and shore solid in both chunks', async () => {
  const { t, at, press, walk } = await open()
  try {
    expect(t.world.getEntity('map')!.tilemap).toBeTruthy()
    // The chunk edge is at x 8. The wall covers x 4 to 12, north of the path.
    for (const x of [6.5, 8, 9.5]) {
      walk(x)
      press('KeyW', 100)
      expect(at().y, 'the wall at x ' + x).toBeGreaterThan(1.5)
      expect(at().y, 'the wall at x ' + x).toBeLessThan(3)
      walk(-0.8, 'y')
    }
    // The water starts at x 18 in the second chunk.
    press('KeyD', 300)
    expect(at().x).toBeGreaterThan(16.5)
    expect(at().x).toBeLessThan(18)
    expect(t.errors).toEqual([])
  } finally {
    t.dispose()
  }
})

it('a taken crate and the checkpoint come back with the save, in either chunk', async () => {
  let save: string | null
  const first = await open()
  try {
    first.walk(11.5)
    first.press('KeyE', 9)
    expect(first.t.world.getEntity('crate-3')!.enabled).toBe(false)
    expect(first.t.errors).toEqual([])
    save = first.t.saved.text
    expect(save).toBeTruthy()
  } finally {
    first.t.dispose()
  }
  const { t, at } = await open(save)
  try {
    expect(t.world.getEntity('crate-3')!.enabled).toBe(false)
    expect(t.world.getEntity('crate-1')!.enabled).toBe(true)
    expect(at().x).toBeCloseTo(11.5, 0)
  } finally {
    t.dispose()
  }
})
