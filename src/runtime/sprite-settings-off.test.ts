/**
 * Optional sprite settings turned off in game code stay off for copies: clone(), spawned
 * copies and the entity's own component data no longer carry them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { SpriteAssetIO } from './render/sprites'
import { createTestGame, type TestGame } from './testing'

const sheet = JSON.stringify({ image: 'bush.png', pixelsPerUnit: 16, filter: 'pixel', frames: { type: 'grid', frameWidth: 16, frameHeight: 16 } })
const io: SpriteAssetIO = {
  async fetchText(url) {
    if (url.replace(/\?reload=\d+$/, '') === 'assets/bush.sprite.json') return sheet
    throw new Error('file not found')
  },
  async loadImage() {
    return { width: 16, height: 16 } as never
  },
}

const scene = {
  format: 'foliage.scene', version: 1, name: 'Settings off', mode: '2d',
  entities: [
    {
      id: 'bush', name: 'bush', parent: null, enabled: true,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      components: {
        sprite: {
          image: 'assets/bush.sprite.json',
          sway: { amount: 0.8, anchor: 'bottom' },
          occluder: { shape: 'box', size: [1, 1] },
          dissolve: { amount: 0.3 },
          cycles: [{ name: 'shine', colors: ['#ff0000', '#00ff00'], fps: 4 }],
          shadow: { mode: 'drop' },
          glow: { color: '#ffcc00' },
          sort: 'feet',
          reflect: false,
        },
      },
    },
  ],
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

describe('sprite settings turned off', () => {
  it('stay off in the entity data and in clones', async () => {
    t = await createTestGame(scene, [], { spriteIO: io })
    const bush = t.world.getEntity('bush')!
    const sprite = bush.sprite!
    expect(sprite.sway).not.toBeNull()
    expect(sprite.occluder).not.toBeNull()

    sprite.sway = null
    sprite.occluder = false
    const data = bush.components.sprite as Record<string, unknown>
    expect('sway' in data).toBe(false)
    expect('occluder' in data).toBe(false)
    // Other settings are untouched.
    expect(data.dissolve).toBeTruthy()

    const copy = bush.clone()
    expect(copy.sprite!.sway).toBeNull()
    expect(copy.sprite!.occluder).toBeNull()
    expect(copy.sprite!.dissolve).toBeCloseTo(0.3)
    // A later change on the original (which syncs again) does not bring them back either.
    sprite.color = '#ff8800'
    expect('sway' in data).toBe(false)
    expect(bush.clone().sprite!.sway).toBeNull()
  })

  it('editor edits during Play that remove a setting remove it from copies too', async () => {
    t = await createTestGame(scene, [], { spriteIO: io })
    const bush = t.world.getEntity('bush')!
    const impl = bush.sprite as unknown as { applyEdit(c: Record<string, unknown>): void }
    impl.applyEdit({ shadow: undefined, glow: undefined, cycles: undefined, dissolve: undefined, sort: undefined, reflect: undefined })
    const data = bush.components.sprite as Record<string, unknown>
    for (const key of ['shadow', 'glow', 'cycles', 'dissolve', 'sort', 'reflect']) expect(key in data, key).toBe(false)
    const copy = (bush.clone() as unknown as { components: { sprite: Record<string, unknown> } }).components.sprite
    for (const key of ['shadow', 'glow', 'cycles', 'dissolve', 'sort', 'reflect']) expect(key in copy, key).toBe(false)
    expect(copy.sway).toBeTruthy()
  })

  it('the dissolve tween from the guides runs as written', async () => {
    t = await createTestGame(scene, [], { spriteIO: io })
    const sprite = t.world.getEntity('bush')!.sprite!
    // engine_reference("effects") and the API comment: game.tween(enemy.sprite, { dissolve: 1 }, { seconds: 0.8 }).
    t.game.tween(sprite, { dissolve: 1 }, { seconds: 0.8 })
    t.step(30)
    expect(sprite.dissolve).toBeGreaterThan(0.3)
    expect(sprite.dissolve).toBeLessThan(1)
    t.step(30)
    expect(sprite.dissolve).toBe(1)
    // A bare number of seconds is refused with a message saying what to give.
    expect(() => t!.game.tween(sprite, { dissolve: 0 }, 0.8 as never)).toThrow(/third argument is the options, e\.g\. \{ seconds/)
  })
})
