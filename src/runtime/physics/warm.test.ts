import { expect, it } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { initPhysics, warmPhysics } from './world'

it('physics is used once, whole, before the game needs it', async () => {
  expect(warmPhysics()).toBe(false)
  await initPhysics()
  expect(warmPhysics()).toBe(true)
  expect(warmPhysics()).toBe(false)
  // Nothing of it is left in the way of a world made after.
  const world = new RAPIER.World({ x: 0, y: -10, z: 0 })
  world.step()
  expect(world.bodies.len()).toBe(0)
  world.free()
})
