/** 2D scenes and sprites in the runtime: planar physics with real Rapier, sprite colliders, the sprite API. */
import { Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { defineBehavior } from './behaviors'
import type { SpriteAssetIO } from './render/sprites'
import { createTestGame, type TestGame } from './testing'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

/** Files for the fake loader: text for sheets, sizes for images. */
function io(files: Record<string, string | { width: number; height: number }>): SpriteAssetIO {
  return {
    async fetchText(url) {
      const file = files[url.split('?')[0]!]
      if (typeof file !== 'string') throw new Error('file not found')
      return file
    },
    async loadImage(url) {
      const file = files[url.split('?')[0]!]
      if (!file || typeof file === 'string') throw new Error('file not found')
      return file
    },
  }
}

const HERO = {
  'hero.sprite.json': JSON.stringify({
    image: 'hero.png',
    pixelsPerUnit: 16,
    filter: 'pixel',
    pivot: [0.5, 0],
    frames: { type: 'grid', frameWidth: 16, frameHeight: 24 },
    animations: { idle: { frames: [0, 1], fps: 4 }, run: { frames: [2, 3, 4, 5], fps: 10 }, hit: { frames: [6, 7], fps: 10, loop: false } },
  }),
  'hero.png': { width: 128, height: 24 },
}

const scene2d = (entities: unknown[], extra: Record<string, unknown> = {}) => ({ mode: '2d', entities, ...extra })
const ground = { id: 'ground', transform: { position: [0, -0.5, -2], scale: [20, 1, 1] }, components: { collider: { shape: 'box' } } }

describe('2D physics', () => {
  it('keeps dynamic bodies on the plane: no motion along Z, rotation only around Z, Z kept for drawing', async () => {
    t = await createTestGame(
      scene2d([ground, { id: 'crate', transform: { position: [0, 2, 0.7] }, components: { body: { mass: 1 }, collider: { shape: 'box' } } }]),
    )
    const crate = t.world.getEntity('crate')!
    crate.body!.velocity.set(2, 0, 5)
    crate.body!.angularVelocity.set(3, 3, 1)
    t.step(90)
    expect(crate.position.z).toBeCloseTo(0.7, 6)
    // Landed on the ground even though the ground's Z is -2: collisions happen on the plane.
    expect(crate.position.y).toBeGreaterThan(0.3)
    expect(crate.position.y).toBeLessThan(0.7)
    expect(crate.position.x).toBeGreaterThan(0.5)
    expect(Math.abs(crate.rotation.x)).toBeLessThan(1e-4)
    expect(Math.abs(crate.rotation.y)).toBeLessThan(1e-4)
    expect(crate.body!.raw.translation().z).toBeCloseTo(0, 6)
  })

  it('takes gravity from the scene (top-down scenes use [0, 0, 0])', async () => {
    t = await createTestGame(scene2d([{ id: 'ball', components: { body: {}, collider: { shape: 'sphere' } } }], { gravity: [0, 0, 0] }))
    t.step(60)
    expect(t.world.getEntity('ball')!.position.y).toBeCloseTo(0, 6)
    expect(t.physics.gravity.toArray()).toEqual([0, 0, 0])
  })

  it('moves characters in the plane', async () => {
    t = await createTestGame(scene2d([ground, { id: 'hero', transform: { position: [0, 1, 0.25] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.4, 0.6] } } }]))
    const hero = t.world.getEntity('hero')!
    const character = t.physics.addCharacter(hero)
    const v = new Vector3()
    for (let i = 0; i < 60; i++) {
      v.set(3, character.grounded ? -1 : -10, 4)
      character.move(v, 1 / 60)
      t.step(1)
    }
    expect(character.grounded).toBe(true)
    expect(hero.position.x).toBeGreaterThan(2.5)
    expect(hero.position.z).toBeCloseTo(0.25, 6)
    expect(hero.position.y).toBeCloseTo(0.72, 1)
  })

  it('projects queries onto the plane and finds colliders under a point', async () => {
    t = await createTestGame(scene2d([ground, { id: 'wall', transform: { position: [5, 1, 3] }, components: { collider: { shape: 'box' } } }]))
    t.step(1)
    const hit = t.physics.raycast(new Vector3(0, 1, 10), new Vector3(1, 0, -1))!
    expect(hit.entity.id).toBe('wall')
    expect(hit.distance).toBeCloseTo(4.5, 3)
    expect(hit.point.z).toBe(10)
    expect(() => t!.physics.raycast(new Vector3(), new Vector3(0, 0, -1))).toThrow(/X or Y/)
    expect(t.physics.overlapPoint(new Vector3(5.2, 1.3, -7)).map((e) => e.id)).toEqual(['wall'])
    expect(t.physics.overlapSphere(new Vector3(0, -0.5, 50), 0.1).map((e) => e.id)).toEqual(['ground'])
  })
})

describe('sprites in the runtime', () => {
  it('fits auto colliders to the sprite frame and its pivot', async () => {
    t = await createTestGame(
      scene2d([ground, { id: 'hero', transform: { position: [0, 3, 0] }, components: { sprite: { image: 'hero.sprite.json' }, body: { lockRotation: true }, collider: {} } }]),
      [],
      { spriteIO: io(HERO) },
    )
    const hero = t.world.getEntity('hero')!
    expect(hero.sprite!.ready).toBe(true)
    const shape = hero.collider!.raw.shape as unknown as { halfExtents: { x: number; y: number; z: number } }
    expect(shape.halfExtents.x).toBeCloseTo(0.5)
    expect(shape.halfExtents.y).toBeCloseTo(0.75)
    t.step(120)
    // Pivot at the feet: the entity rests with its origin on the ground's top (y = 0).
    expect(hero.position.y).toBeCloseTo(0, 1)
  })

  it('plays animations on game time and exposes a small API', async () => {
    let finished = 0
    const Hero = defineBehavior({
      name: 'Hero',
      setup: ({ entity }) => ({
        start() {
          entity.sprite!.play('run')
        },
        hit() {
          entity.sprite!.play('hit', { onFinish: () => finished++ })
        },
      }),
    })
    t = await createTestGame(
      scene2d([{ id: 'hero', components: { sprite: { image: 'hero.sprite.json', animation: 'idle' }, behaviors: { Hero: {} } } }]),
      [{ path: 'behaviors/Hero.ts', exports: { default: Hero } }],
      { spriteIO: io(HERO) },
    )
    const sprite = t.world.getEntity('hero')!.sprite!
    expect(sprite.animation).toBe('run')
    expect(sprite.animations).toEqual(['idle', 'run', 'hit'])
    expect(sprite.frameCount).toBe(8)
    expect(sprite.width).toBe(1)
    expect(sprite.height).toBe(1.5)
    expect(sprite.frame).toBe(2)
    t.step(6) // 0.1 s at 10 fps
    expect(sprite.frame).toBe(3)
    // Time scale 0 freezes animations.
    t.clock.scale = 0
    t.frames(60, 30)
    expect(sprite.frame).toBe(3)
    t.clock.scale = 1

    t.world.getEntity('hero')!.get('Hero')!.hit()
    expect(sprite.frame).toBe(6)
    t.step(13)
    expect(sprite.finished).toBe(true)
    expect(sprite.playing).toBe(false)
    expect(finished).toBe(1)
    expect(sprite.frame).toBe(7)

    sprite.flipX = true
    sprite.color = '#ff0000'
    sprite.frame = 1
    expect(sprite.playing).toBe(false)
    expect(sprite.frame).toBe(1)
    expect(() => (sprite.color = 'red')).toThrow(/hex color/)
    expect(t.errors).toEqual([])
  })

  it('keeps sprite changes on clones and spawns sprites at runtime', async () => {
    t = await createTestGame(scene2d([{ id: 'hero', components: { sprite: { image: 'hero.sprite.json' } } }]), [], { spriteIO: io(HERO) })
    const hero = t.world.getEntity('hero')!
    hero.sprite!.flipX = true
    hero.sprite!.play('run')
    const copy = hero.clone()
    expect(copy.sprite!.flipX).toBe(true)
    expect(copy.sprite!.ready).toBe(true)
    expect(copy.sprite!.animation).toBe('run')
    const spawned = t.world.spawn({ name: 'Coin', components: { sprite: { image: 'hero.sprite.json', frame: 5 } } })
    expect(spawned.sprite!.frame).toBe(5)
    spawned.destroy()
    expect(spawned.sprite!.object.parent).toBeNull()
  })

  it('reports missing images as warnings and still runs', async () => {
    t = await createTestGame(scene2d([{ id: 'ghost', components: { sprite: { image: 'nope.png' }, collider: {} } }]))
    const ghost = t.world.getEntity('ghost')!
    expect(ghost.sprite!.ready).toBe(false)
    expect(ghost.sprite!.error).toContain('Image "nope.png" could not be loaded')
    expect(t.warnings.some((w) => w.includes('nope.png'))).toBe(true)
    // Without a loaded frame, auto falls back to a box of `size`.
    expect(ghost.collider!.shape).toBe('box')
    t.step(5)
  })
})
