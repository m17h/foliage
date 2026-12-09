/**
 * Clicking particles in the paused game (edit/particles.ts, edit/pick.ts): an object's own effect
 * stands for the object; an effect game code spawned is a hit of its own, made while playing, with
 * what spawned it. 3D (perspective) and 2D (orthographic) cameras.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { OrthographicCamera, PerspectiveCamera, Raycaster, Vector2, Vector3, type Camera } from 'three'
import { EffectAssets } from '../effects/assets'
import { EffectsHost } from '../effects/host'
import { EffectImpl, EffectsManager, type EffectContext } from '../effects/runtime'
import type { EffectView } from '../effects/view'
import { lut, PARTICLE, PARTICLE_STRIDE } from '../effects/sim'
import { createTestGame, type TestGame } from '../testing'
import { pickParticles } from './particles'
import { pickHitOf, pickWorld } from './pick'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

async function setup() {
  const t = (current = await createTestGame({ entities: [{ id: 'torch', name: 'Torch', transform: { position: [-3, 0, 0] }, components: {} }] }))
  const root = t.world.root
  const context: EffectContext = {
    assets: new EffectAssets({ url: (p) => p, read: async () => null }),
    host: new EffectsHost(root),
    pixelsPerUnit: () => 0,
    warn: () => {},
  }
  const effects = new EffectsManager(context, () => root)
  effects.originOf = () => ({ by: { entityId: 'torch', entityName: 'Torch', behavior: 'Pickup' }, param: 'effect' })
  const run = (seconds: number, camera: Camera) => {
    for (let s = 0; s < seconds; s += 1 / 30) {
      root.updateMatrixWorld(true)
      context.host.step(1 / 30)
      effects.update(1 / 30)
    }
    root.updateMatrixWorld(true)
    // Drawing works out what is alive and where (bounds).
    for (const view of context.host.views()) view.prepare(camera)
  }
  return { t, root, context, effects, run }
}

const perspective = () => {
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 1, 10)
  camera.updateMatrixWorld(true)
  return camera
}

/** The ray through a world point from the camera (as a click on it). */
function rayAt(camera: Camera, point: Vector3) {
  const ndc = point.clone().project(camera)
  const raycaster = new Raycaster()
  raycaster.setFromCamera(new Vector2(ndc.x, ndc.y), camera)
  return { ray: raycaster.ray, ndc }
}

describe('clicking particles in the paused game', () => {
  it('finds a spawned effect under its particles, and nothing beside them', async () => {
    const { root, effects, run } = await setup()
    const camera = perspective()
    effects.spawn('campfire', [0, 0, 0], { loop: true })
    run(1, camera)
    const { ray } = rayAt(camera, new Vector3(0, 0.4, 0))
    const hits = pickParticles(root, camera, ray, 600)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ ref: 'builtin:campfire', spawned: true })
    expect(hits[0]!.distance).toBeGreaterThan(8)
    expect(pickParticles(root, camera, rayAt(camera, new Vector3(4, 4, 0)).ray, 600)).toEqual([])
  })

  it("an object's own effect stands for the object; a spawned one is made while playing, by what spawned it", async () => {
    const { t, effects, context, run } = await setup()
    const camera = perspective()
    const torch = t.world.getEntity('torch')!
    torch.effect = new EffectImpl(torch.object3D, { effect: 'builtin:torch' }, context, () => null)
    effects.spawn('campfire', [2, 0, 0], { loop: true })
    run(1, camera)
    const own = rayAt(camera, new Vector3(-3, 0.3, 0)).ndc
    const [onTorch] = pickWorld(t.world, camera, own.x, own.y, { max: 4 })
    expect(onTorch?.entity?.id).toBe('torch')
    expect(pickHitOf(onTorch!, t.world)).toMatchObject({ id: 'torch', inScene: true, effect: 'builtin:torch' })
    const fire = rayAt(camera, new Vector3(2, 0.4, 0)).ndc
    const [spawned] = pickWorld(t.world, camera, fire.x, fire.y, { max: 4 })
    expect(spawned?.entity).toBeNull()
    const hit = pickHitOf(spawned!, t.world)
    expect(hit).toMatchObject({ kind: 'Effect', name: 'Campfire', inScene: false, effect: 'builtin:campfire', madeBy: { by: { entityName: 'Torch', behavior: 'Pickup' }, param: 'effect' } })
    expect(hit.id).toMatch(/^effect-\d+$/)
    expect(hit.pose.bounds).not.toBeNull()
    // A campfire is not a backdrop; fireflies all around the camera are (clicked through like the sky).
    expect(pickWorld(t.world, camera, fire.x, fire.y, { max: 4, backdrops: true })[0]).toMatchObject({ backdrop: false })
    const around = effects.spawn('fireflies', [0, 1, 8], { loop: true, size: 6 })
    run(2, camera)
    let covered = 0
    const grid = Array.from({ length: 21 * 21 }, (_, i) => [((i % 21) / 10) - 1, (Math.floor(i / 21) / 10) - 1])
    // Fireflies are few, random and fade in and out: look again a little later when none is under the grid.
    for (let look = 0; look < 8 && covered === 0; look++) {
      if (look) run(0.5, camera)
      for (const [x, y] of grid) {
        if (covered >= 3) break
        const hits = pickWorld(t.world, camera, x!, y!, { max: 8, backdrops: true }).filter((h) => h.effect?.spawned && h.effect.ref === 'builtin:fireflies')
        if (hits.length) {
          expect(hits[0]!.backdropWhy).toBe('cover')
          covered++
        }
      }
    }
    expect(covered).toBeGreaterThan(0)
    around.destroy()
    // Locked objects are passed over with their effects.
    expect(pickWorld(t.world, camera, own.x, own.y, { max: 4, locked: new Set(['torch']) }).map((h) => h.entity?.id)).not.toContain('torch')
  })

  it('works with a 2D camera, and a tiny spark is still clickable', async () => {
    const { root, effects, run } = await setup()
    const camera = new OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 100)
    camera.position.set(0, 0, 10)
    camera.updateMatrixWorld(true)
    const spawned = effects.spawn('magic-sparkle', [1, 1, 0], { loop: true, size: 0.2 })
    run(0.8, camera)
    expect(spawned.particles).toBeGreaterThan(0)
    // Aim at a particle that shows (sparkles are small: well under the click size at this zoom).
    const view = (spawned as unknown as { view: EffectView }).view
    const at = new Vector3()
    for (const sim of view.sim.emitters) {
      for (let i = 0; i < sim.count && at.lengthSq() === 0; i++) {
        const o = i * PARTICLE_STRIDE
        if (lut(sim.opacityLut, sim.data[o + PARTICLE.LIVED]! / sim.data[o + PARTICLE.LIFE]!) < 0.3) continue
        at.set(sim.data[o]!, sim.data[o + 1]!, sim.data[o + 2]!)
        if (sim.local) at.applyMatrix4(view.object.parent!.matrixWorld)
      }
    }
    expect(at.lengthSq()).toBeGreaterThan(0)
    // A few pixels off still hits it.
    const hits = pickParticles(root, camera, rayAt(camera, at.clone().add(new Vector3(0.03, 0, 0))).ray, 540)
    expect(hits[0]?.ref).toBe('builtin:magic-sparkle')
  })
})
