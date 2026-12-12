/** Walk the actual island and its shoreline colliders. The UI run checks both
 * orders. Here, also approach the orchard and field from the west. */
import { expect, it } from 'vitest'
import ClearView from '../demos/honeybell-farm/behaviors/ClearView'
import FarmDay from '../demos/honeybell-farm/behaviors/FarmDay'
import farm from '../demos/honeybell-farm/scenes/main.scene.json'
import { createTestGame } from './testing'

const text = import.meta.glob<string>([
  '../demos/honeybell-farm/tilemaps/**/*',
  '../demos/honeybell-farm/ui/*.json',
], { query: '?raw', import: 'default', eager: true })

it('the roof and apple tree reveal the farmer behind them and become solid again on the path', async () => {
  // Only bake the two sprites we measure. Keep the whole island for physics.
  const scene = structuredClone(farm)
  for (const e of scene.entities) if (e.id !== 'home' && e.id !== 'apple-tree-1') delete e.components.sprite
  const t = await createTestGame(scene, [
    { path: 'behaviors/ClearView.ts', exports: { default: ClearView } },
    { path: 'behaviors/FarmDay.ts', exports: { default: FarmDay } },
  ], {
    tilemaps: true,
    files: new Map(Object.entries(text).map(([path, source]) => [
      path.slice('../demos/honeybell-farm/'.length), new TextEncoder().encode(source),
    ])),
  })
  try {
    const roof = t.world.getEntity('home')!.sprite!
    const tree = t.world.getEntity('apple-tree-1')!.sprite!
    const player = t.world.getEntity('player')!
    const press = (code: string, frames: number) => {
      t.input.applySynthetic([{ kind: 'key', code, down: true }])
      t.step(frames)
      t.input.applySynthetic([{ kind: 'release-all' }])
      t.step(24)
    }
    const walk = (to: number, axis: 'x' | 'y' = 'x') => {
      const delta = to - player.position[axis]
      const key = axis === 'x' ? delta > 0 ? 'KeyD' : 'KeyA' : delta > 0 ? 'KeyW' : 'KeyS'
      press(key, Math.round(Math.abs(delta) * 15))
      expect(player.position[axis], axis + ' = ' + to).toBeCloseTo(to, 0)
    }
    t.step(60)
    press('Enter', 9)
    t.step(60)
    expect(t.errors).toEqual([])
    expect(t.warnings).toEqual([])
    expect(t.world.getEntity('island')!.tilemap).toBeTruthy()
    expect(roof.opacity).toBe(1)
    walk(-12.85)
    walk(2, 'y')
    expect(tree.opacity).toBeLessThan(0.5)
    walk(5, 'y')
    walk(-8.5)
    expect(tree.opacity).toBe(1)
    expect(roof.opacity).toBeLessThan(0.5)
    walk(-12.85)
    walk(-0.8, 'y')
    walk(-2)
    expect(roof.opacity).toBe(1)
    expect(tree.opacity).toBe(1)
    walk(-4.5, 'y')
    expect(t.errors).toEqual([])
  } finally {
    t.dispose()
  }
})
