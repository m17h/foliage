/**
 * What game code sees of effects (exported from 'engine'):
 *
 *   entity.effect?.play()            // the object's `effect` component
 *   entity.effect?.stop()            // stop emitting; particles alive finish
 *   entity.effect?.burst(30)         // a puff right now
 *   game.effects.spawn('explosion', position)              // one-shot, cleans itself up
 *   game.effects.spawn('builtin:torch', { attach: hero, bone: 'hand_r' })
 *   game.effects.spawn('lightning', { from: wizard, to: enemy })   // a beam between two things
 *   game.effects.wind = { strength: 0.8, direction: 90 }   // gusts for a storm
 */
import type { Vector3 } from 'three'

/** Where an effect's beams go: an object (followed as it moves), its id or name, or a world point. */
export type EffectTarget = { object3D: import('three').Object3D } | import('three').Object3D | Vector3 | [number, number, number] | string

export interface EffectPlayer {
  /** The effect it plays: `builtin:<id>` or a project `*.effect.json`. */
  readonly name: string
  /** Emitting now. */
  readonly playing: boolean
  /** Particles alive. */
  readonly particles: number
  /** Starts (again from the beginning of its cycle). */
  play(): void
  /** Stops emitting; particles already alive finish their lives. */
  stop(): void
  /** Removes every particle at once. */
  clear(): void
  /** Emits `count` particles from every emitter right now (on top of the rate). */
  burst(count?: number): void
  /** Particles per second multiplier (the component's amount). */
  amount: number
  /** Time multiplier. */
  speed: number
  /** Where its beams go (an object, its id or name, or a world point); null: each beam's own `to`. */
  target: EffectTarget | null
}

export interface SpawnEffectOptions {
  /** World position (default: the attached object's position, else the origin). */
  position?: Vector3 | [number, number, number]
  /** Where it starts: an object (it follows it, like `attach`) or a world point (like `position`). */
  from?: { object3D: import('three').Object3D; model?: unknown } | Vector3 | [number, number, number]
  /** Where its beams go: an object (followed), its id or name, or a world point. */
  to?: EffectTarget
  /** Turns the effect (radians, XYZ) - e.g. a muzzle flash along a gun. */
  rotation?: [number, number, number]
  /** Follows this object (and its `bone` when it has a model). */
  attach?: { object3D: import('three').Object3D; model?: unknown } | null
  /** Bone of the attached object's model to follow (e.g. "hand_r"). */
  bone?: string
  size?: number
  amount?: number
  speed?: number
  /** Recolors the effect around this color. */
  color?: string
  /** Seconds before it stops emitting. Without it (and without `loop` or `attach`) a looping effect plays one cycle, like a one-shot. */
  duration?: number
  /** Override looping: `true` keeps a spawned effect going until it is stopped or destroyed. */
  loop?: boolean
  /** Its light (default true). */
  light?: boolean
  seed?: number
  /**
   * The object whose picture its picture parts (`shape: "picture"`) break into pieces, as it looks now:
   * `game.effects.spawn('pixel-burst', { source: enemy })` before `enemy.destroy()`. Without it, an
   * attached effect breaks the object it is attached to.
   */
  source?: { object3D: import('three').Object3D } | import('three').Object3D
}

export interface SpawnedEffect extends EffectPlayer {
  /** Ends it now and removes it. */
  destroy(): void
  readonly destroyed: boolean
}

export interface WindSettings {
  /** 0 calm .. 1 gale. */
  strength: number
  /** Compass degrees the wind blows toward (0 north, -Z; 90 east, +X). */
  direction: number
}

export interface Effects {
  /** Plays an effect once (or for `duration` seconds when it loops) and removes it when done. */
  spawn(effect: string, positionOrOptions?: Vector3 | [number, number, number] | SpawnEffectOptions, options?: SpawnEffectOptions): SpawnedEffect
  /** Names of the built-in effects (`builtin:<id>`). */
  readonly builtins: readonly string[]
  /** The scene's wind (from its weather); set it to change it while playing. */
  wind: WindSettings
  /** Effects playing right now (components and spawned). */
  readonly count: number
}
