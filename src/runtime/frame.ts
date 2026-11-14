/**
 * One frame of the game loop, shared by the running game and the tests (no
 * DOM, no WebGL), so tests exercise exactly what players get.
 *
 *   1. input for this frame
 *   2. restore simulation poses (keeping transform writes made by game code)
 *   3. 0..5 fixed steps: fixedUpdate -> physics -> collision hooks
 *      (game code sees the simulation state)
 *   4. show interpolated poses of physics bodies (smooth at any refresh rate)
 *   5. timers, update, sprite and model animations, lateUpdate (game code sees what
 *      will be drawn)
 *   6. the caller renders
 */
import type { FramePlan, GameClock } from './clock'
import { FIXED_DELTA } from './clock'
import type { InputState } from './input'
import type { PhysicsWorld } from './physics/world'
import type { Timers } from './scope'
import type { SceneWorld } from './world'

export interface FrameParts {
  clock: GameClock
  input: InputState
  world: SceneWorld
  physics: PhysicsWorld
  timers: Timers
}

/** Runs a planned frame. Returns false when `stop()` became true midway (a scene change began). */
export function runFrame(parts: FrameParts, plan: FramePlan, stop: () => boolean = () => false): boolean {
  const { clock, input, world, physics, timers } = parts
  input.beginFrame(clock.unscaledDelta)
  physics.restorePoses()
  for (let i = 0; i < plan.steps; i++) {
    input.beginFixedStep()
    physics.beginStepPoses()
    world.fixedUpdate(FIXED_DELTA)
    world.dispatchCollisions(physics.step(world.root, FIXED_DELTA))
    physics.endStepPoses()
    input.endFixedStep()
    if (stop()) return false
  }
  physics.showInterpolated(clock.alpha)
  timers.advance(clock.elapsed)
  world.update(plan.delta)
  world.animateSprites(plan.delta)
  world.animateModels(plan.delta)
  world.lateUpdate(plan.delta)
  input.endFrame()
  return !stop()
}
