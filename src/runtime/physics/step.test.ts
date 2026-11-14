import { describe, expect, it } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { initPhysics, stepWorld } from './world'

function scene(): { world: RAPIER.World; ball: RAPIER.RigidBody } {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  for (let i = 0; i < 50; i++) {
    const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(i * 2, 0, 0))
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5), fixed)
  }
  const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(4, 3, 0.2))
  world.createCollider(RAPIER.ColliderDesc.ball(0.5).setRestitution(0.3), ball)
  return { world, ball }
}

describe('stepWorld', () => {
  it('steps the pipeline directly (no walk over every collider) and simulates exactly as World.step', async () => {
    await initPhysics()
    const a = scene()
    const b = scene()
    const pipeline = (a.world as unknown as { physicsPipeline: { step: { length: number } } }).physicsPipeline
    // The direct path is taken with the Rapier version installed (update stepWorld if this changes).
    expect(pipeline.step.length).toBe(13)
    expect('softBodies' in a.world).toBe(true)
    const qa = new RAPIER.EventQueue(true)
    const qb = new RAPIER.EventQueue(true)
    for (let i = 0; i < 120; i++) {
      a.world.step(qa)
      stepWorld(b.world, qb)
    }
    expect(b.ball.translation()).toEqual(a.ball.translation())
    expect(b.ball.linvel()).toEqual(a.ball.linvel())
    // Bodies and colliders made later are still known to the world.
    const late = b.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic())
    const collider = b.world.createCollider(RAPIER.ColliderDesc.ball(0.2), late)
    stepWorld(b.world, qb)
    expect(b.world.getCollider(collider.handle)).toBe(collider)
    b.world.removeRigidBody(late)
    stepWorld(b.world, qb)
    expect(b.world.getCollider(collider.handle)).toBeFalsy()
  })
})
