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
import { livePhase } from './live-phase'
import type { InputState } from './input'
import type { PhysicsWorld } from './physics/world'
import type { Timers } from './scope'
import type { Tweens } from './tween'
import type { Sequences } from './sequence'
import type { SceneWorld } from './world'
import { frameProfile, STAGE } from './perf/profile'

export interface FrameParts {
  clock: GameClock
  input: InputState
  world: SceneWorld
  physics: PhysicsWorld
  timers: Timers
  /** `game.tween`s (optional for callers that have none). */
  tweens?: Tweens
  /** Sequences playing (`game.sequence`): bodies in the physics steps, the rest after lateUpdate. */
  sequences?: Sequences
  /** UI documents showing (`game.screens`): their values and the menus' keys, once a frame (paused too). */
  screens?: { frame(realDelta: number): void }
}

/** Runs a planned frame. Returns false when `stop()` became true midway (a scene change began). */
export function runFrame(parts: FrameParts, plan: FramePlan, stop: () => boolean = () => false): boolean {
  const { clock, input, world, physics, timers, tweens, sequences } = parts
  if (clock.held) return runPausedFrame(parts, stop)
  // Live numbers (Play in the editor): values read from here on are read as the game plays.
  livePhase.frame++
  // Where the time goes (perf/profile.ts): physics, game code, animation.
  const profile = frameProfile
  input.beginFrame(clock.unscaledDelta)
  let t = performance.now()
  physics.restorePoses()
  for (let i = 0; i < plan.steps; i++) {
    input.beginFixedStep()
    physics.beginStepPoses()
    let u = performance.now()
    profile.add(STAGE.physics, u - t)
    // Tweens that move bodies go first, like a behavior moving a platform (riders are carried).
    tweens?.fixedStep(FIXED_DELTA)
    sequences?.fixedStep(FIXED_DELTA)
    world.fixedUpdate(FIXED_DELTA)
    t = performance.now()
    profile.add(STAGE.scripts, t - u)
    const events = physics.step(world.root, FIXED_DELTA)
    u = performance.now()
    profile.add(STAGE.physics, u - t)
    world.dispatchCollisions(events)
    t = performance.now()
    profile.add(STAGE.scripts, t - u)
    physics.endStepPoses()
    input.endFixedStep()
    if (stop()) return false
  }
  physics.showInterpolated(clock.alpha)
  let u = performance.now()
  profile.add(STAGE.physics, u - t)
  timers.advance(clock.elapsed)
  tweens?.frame(plan.delta, clock.unscaledDelta)
  world.update(plan.delta)
  t = performance.now()
  profile.add(STAGE.scripts, t - u)
  world.animateSprites(plan.delta)
  world.animateModels(plan.delta)
  world.animateEffects(plan.delta)
  u = performance.now()
  profile.add(STAGE.animation, u - t)
  world.lateUpdate(plan.delta)
  // Sequences last: a camera they drive wins over follow cameras; their cues run once a frame.
  sequences?.frame(plan.delta)
  parts.screens?.frame(clock.unscaledDelta)
  profile.add(STAGE.scripts, performance.now() - u)
  input.endFrame()
  return !stop()
}

/**
 * A frame while the game has paused itself (`game.pause()`): no physics, no
 * timers, no `update`, nothing animates; only `pausedUpdate` hooks run (a
 * pause menu), with real seconds. Every key pressed meanwhile is forgotten
 * when the frame ends, so the key that closes the menu doesn't also jump.
 */
export function runPausedFrame(parts: FrameParts, stop: () => boolean = () => false): boolean {
  const { clock, input, world, tweens } = parts
  input.beginFrame(clock.unscaledDelta)
  const t = performance.now()
  // Real-time tweens (`unscaled`: menus) go on.
  tweens?.pausedFrame(clock.unscaledDelta)
  world.pausedUpdate(clock.unscaledDelta)
  parts.screens?.frame(clock.unscaledDelta)
  frameProfile.add(STAGE.scripts, performance.now() - t)
  input.endFrame()
  input.forgetEdges()
  return !stop()
}
