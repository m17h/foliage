/**
 * `auto` colliders on sprites in a running game: a 2D kit hero gets the
 * kit's capsule (not its animation frame), the built-in sprout the box
 * around what it draws; a collider given a size keeps it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from './testing'

let game: TestGame | null = null
afterEach(() => {
  game?.dispose()
  game = null
})

const scene = (entities: unknown[]) => ({ format: 'foliage.scene', version: 1, name: 't', mode: '2d', entities })
const sprite = (id: string, image: string, collider: Record<string, unknown>) => ({
  id, name: id, parent: null, transform: { position: [0, 0, 0] },
  components: { sprite: { image, animation: 'idle' }, body: { kind: 'kinematic' }, collider },
})

describe('auto colliders on sprites in play', () => {
  it('a kit hero: the kit capsule; the sprout: its drawn box; an explicit box: unchanged', async () => {
    game = await createTestGame(scene([
      sprite('hero', 'builtin:kit/classic/side/adventurer', {}),
      sprite('sprout', 'builtin:sprout', { shape: 'auto' }),
      sprite('boxed', 'builtin:kit/classic/side/adventurer', { shape: 'box', size: [3, 2, 1], offset: [0, 1, 0] }),
    ]))
    game.step(1)
    const hero = game.world.getEntity('hero')!
    const frame = hero.spriteBox()!
    // The adventurer's frame is far bigger than the drawn hero.
    expect(frame.width).toBeGreaterThan(2)
    expect(hero.collider!.shape).toBe('capsule')
    const shape = hero.body!.collider!.raw.shape as unknown as { halfHeight: number; radius: number }
    expect(shape.radius).toBeCloseTo(0.25, 5)
    expect(shape.halfHeight).toBeCloseTo(0.5, 5)
    expect(hero.body!.collider!.raw.translation().y).toBeCloseTo(0.75, 5)

    const sprout = game.world.getEntity('sprout')!
    const box = sprout.body!.collider!.raw.shape as unknown as { halfExtents: { x: number; y: number } }
    const quad = sprout.spriteBox()!
    expect(box.halfExtents.x * 2).toBeLessThan(quad.width)
    expect(box.halfExtents.y * 2).toBeLessThanOrEqual(quad.height)
    // It stands on its drawn feet: the box bottom is at or just above the origin.
    const bottom = sprout.body!.collider!.raw.translation().y - box.halfExtents.y
    expect(bottom).toBeGreaterThanOrEqual(-1e-6)
    expect(bottom).toBeLessThan(0.15)

    const boxed = game.world.getEntity('boxed')!
    const b = boxed.body!.collider!.raw.shape as unknown as { halfExtents: { x: number; y: number } }
    expect([b.halfExtents.x, b.halfExtents.y]).toEqual([1.5, 1])
  })
})
