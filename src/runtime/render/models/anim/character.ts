/**
 * The character animator: plain intent in, a moving character out. No
 * graph: game code says how the character moves and what it does, and this
 * picks the clips (assigned automatically from the model's clips, with the
 * `<model>.animator.json` overrides; src/shared/animator), blends them and
 * layers them.
 *
 *   animator.move(forward, right)   local ground velocity in m/s (every frame)
 *   animator.grounded = character.grounded
 *   animator.verticalSpeed = vy
 *   animator.crouching / swimming
 *   animator.jump()                 the character took off (plays the jump from its push-off)
 *   animator.do('attack')           an action: attack (variants in turn), roll, cast, interact, your own
 *   animator.hold('block', on)      an action held at its pose while on (a raised guard), finished when released
 *   animator.hit() / hit({ heavy }) a flinch that keeps the legs going, or a full-body hit
 *   animator.die() / revive()
 *
 * Situations (base layer): standing → walking → running → sprinting is a
 * blend by ground speed, the clips placed at the speeds their feet move and
 * synchronized, played faster or slower so planted feet don't slide;
 * backward without a backward clip plays the walk in reverse; strafing uses
 * side clips when there are any. In the air: the jump from its push-off,
 * then the fall loop; landing from its contact, cut short when moving.
 * Actions play on an "action" layer over the whole body; when the character
 * moves, its legs go back to the locomotion (an attack on the upper body
 * while running). Light hits are additive on the upper body.
 *
 * Priorities: death 9, heavy hit 4, roll 3, attack and cast 2, others 1. A
 * lower action asked while a higher one plays is remembered for 0.3 s and
 * starts when it ends (input buffering); the same attack asked in the last
 * half of the previous one continues the combo.
 */
import type { AnimatorFile, Assignment, ClipCandidate, SituationId } from '@shared/animator'
import { assignClips } from '@shared/animator'
import type { ModelView } from '../view'
import { BlendSpace2D, gaitBlend } from './blendspace'
import type { AnimationLayer, AnimationStack } from './stack'

export type CharacterState = 'idle' | 'walk' | 'run' | 'sprint' | 'crouch' | 'sneak' | 'jump' | 'fall' | 'land' | 'swim' | 'dead'

export interface ActionOptions {
  /** Playback speed. */
  speed?: number
  /** Override where it plays: 'auto', 'upper' or 'full'. */
  body?: 'auto' | 'upper' | 'full'
  /** Called when it ends (not when interrupted). */
  onEnd?: () => void
}

interface ActionDef {
  clips: string[]
  body: 'auto' | 'upper' | 'full'
  lock: boolean
  priority: number
  speed: number
  rootMotion: boolean
}

const ACTION_DEFAULTS: Record<string, Omit<ActionDef, 'clips'>> = {
  attack: { body: 'auto', lock: false, priority: 2, speed: 1, rootMotion: false },
  cast: { body: 'auto', lock: false, priority: 2, speed: 1, rootMotion: false },
  roll: { body: 'full', lock: true, priority: 3, speed: 1, rootMotion: false },
  interact: { body: 'full', lock: true, priority: 1, speed: 1, rootMotion: false },
}
const CUSTOM_DEFAULTS: Omit<ActionDef, 'clips'> = { body: 'auto', lock: false, priority: 1, speed: 1, rootMotion: false }

/** Default ground speeds (m/s) when a clip's feet can't be measured. */
const FALLBACK_SPEED = { walk: 1.4, run: 4.5, sprint: 7 }

/** Seconds an action holds its last frame before the body goes back to moving (a quick second press continues from it). */
const ACTION_HOLD = 0.15

const GAIT2: { at: number; duration: number }[] = []
const LOCO_NAMES: string[] = []
const LOCO_WEIGHTS: number[] = []

export interface CharacterAnimatorOptions {
  /** Meters per model unit right now (the model's fit scale times the entity's world scale). Default: the fit scale. */
  unitScale?: () => number
  /** The `<model>.animator.json` overrides (null: everything automatic). */
  file?: AnimatorFile | null
}

export class CharacterAnimator {
  /** Ground velocity in the character's own frame, m/s: forward (+) and right (+). */
  forward = 0
  right = 0
  /** Standing on something. */
  grounded = true
  /** Up (+) / down (-) speed in m/s (decides between jumping and falling). */
  verticalSpeed = 0
  crouching = false
  swimming = false

  /** Overrides given in code (undefined: the model's `.animator.json`). */
  private file: AnimatorFile | null | undefined
  private cfg: AnimatorFile | null = null
  private readonly unitScale: () => number
  private template: unknown = null
  private assignment: Assignment | null = null
  private actions = new Map<string, ActionDef>()
  private speeds = { walk: 0, run: 0, sprint: 0, sneak: 0, swim: 0, back: 0, side: 0 }
  private _state: CharacterState = 'idle'
  private airTime = 0
  private wasAirborne = 0
  private jumpAsked = false
  private jumpTime = 0
  private landTime = -1
  private smoothSpeed = 0
  private dead = false
  // action
  private actionName = ''
  private action: ActionDef | null = null
  private actionPriority = 0
  private actionClip = ''
  private actionIndex = 0
  private actionElapsed = 0
  private actionDuration = 0
  private actionEnd: (() => void) | null = null
  private lastAction = ''
  private lastActionEnded = -1
  private clock = 0
  private buffered: { name: string; options: ActionOptions; at: number } | null = null
  private hitIndex = 0
  private legShare = 1
  private directional: BlendSpace2D | null = null
  private directionalNames: string[] = []
  private readonly directionalWeights: number[] = []
  private readonly weights1 = new Float32Array(4)
  private readonly weights2 = new Float32Array(2)
  private readonly points1: { at: number; name: string; duration: number }[] = []

  constructor(
    readonly view: ModelView,
    options: CharacterAnimatorOptions = {},
  ) {
    this.file = options.file
    this.unitScale = options.unitScale ?? (() => view.fit.scale)
    view.driver = this
    // The stack drives the bones from now on.
    void view.stack
  }

  get stack(): AnimationStack {
    return this.view.stack
  }

  // --- configuration -------------------------------------------------------------------------

  /** Uses these overrides instead of the model's `.animator.json` (undefined goes back to the file). */
  configure(file: AnimatorFile | null | undefined): void {
    this.file = file
    this.template = null
  }

  /** Looks at the model's clips now (tens of milliseconds for a big library, once) instead of in its first frame. */
  prepare(): void {
    this.refresh()
  }

  /** Which clip plays in each situation, how it was chosen, and plain warnings (null until the model loads). */
  get setup(): Assignment | null {
    this.refresh()
    return this.assignment
  }

  /** Ground speeds in m/s at which the feet of walk, run and sprint don't slide (0 when the character has none). */
  speedOf(situation: 'walk' | 'run' | 'sprint' | 'sneak' | 'swim'): number {
    this.refresh()
    return this.speeds[situation] * this.unitScale()
  }

  /** The clips the model can play, with what is known about them. */
  static candidates(view: ModelView): ClipCandidate[] {
    const template = view.model
    if (!template) return []
    const facts = new Map<string, ClipCandidate>()
    for (const lib of template.motion?.libraries ?? []) {
      if (!lib.source) continue
      try {
        for (const f of lib.facts()) if (template.motion!.sourceOf(f.name) === lib) facts.set(f.name, { ...f, available: true, source: lib.path })
      } catch {
        // Facts are a nicety; names still work.
      }
    }
    return template.clipInfo.map((c) => facts.get(c.name) ?? { name: c.name, duration: c.duration, available: true })
  }

  private refresh(): void {
    const template = this.view.model
    if (template === this.template && this.assignment) return
    this.template = template
    if (!template) {
      this.assignment = null
      return
    }
    this.cfg = this.file === undefined ? template.animatorFile : this.file
    const a = assignClips(CharacterAnimator.candidates(this.view), this.cfg)
    this.assignment = a
    this.actions.clear()
    for (const id of ['attack', 'roll', 'cast', 'interact'] as const) {
      const set = this.cfg?.actions?.[id]
      const clips = a.clips[id].length ? a.clips[id] : id === 'cast' && a.fallbacks.cast ? a.clips[a.fallbacks.cast] : []
      this.actions.set(id, { ...ACTION_DEFAULTS[id]!, ...strip(set), clips })
    }
    for (const [name, def] of Object.entries(a.actions)) {
      if (this.actions.has(name)) continue
      this.actions.set(name, { ...CUSTOM_DEFAULTS, ...strip(def), clips: def.clips })
    }
    const stack = this.stack
    for (const [clip, events] of Object.entries(this.cfg?.events ?? {})) for (const [name, at] of Object.entries(events)) stack.addEvent(clip, name, at)
    const measured = (id: SituationId): number => {
      const name = a.clips[id][0]
      if (!name) return 0
      const an = stack.analysis(name)
      if (an && an.speed > 0) return an.speed
      const f = a.picked[name]?.speed ?? 0
      // Facts are in the library's meters; convert to model units roughly with the fit scale.
      return f > 0 ? f / Math.max(1e-3, this.view.fit.scale) : 0
    }
    const scale = Math.max(1e-6, this.view.fit.scale)
    const fromFile = (key: 'walk' | 'run' | 'sprint') => (this.cfg?.speeds?.[key] ? this.cfg.speeds[key]! / scale : 0)
    const walk = fromFile('walk') || measured('walk') || (a.clips.walk.length ? FALLBACK_SPEED.walk / scale : 0)
    const run = fromFile('run') || measured('run') || (a.clips.run.length ? FALLBACK_SPEED.run / scale : 0)
    const sprint = fromFile('sprint') || measured('sprint') || (a.clips.sprint.length ? FALLBACK_SPEED.sprint / scale : 0)
    this.speeds = {
      walk,
      run,
      sprint,
      sneak: measured('sneak') || walk * 0.6,
      swim: measured('swim') || walk,
      back: measured('walkBack') || walk,
      side: measured('strafeLeft') || measured('strafeRight') || walk,
    }
    // Directional clips: a 2D space with forward gaits, backward and sides.
    this.directional = null
    if (a.clips.walkBack.length || a.clips.strafeLeft.length || a.clips.strafeRight.length) {
      const names: string[] = []
      const pts: { forward: number; right: number }[] = []
      const add = (id: SituationId, forward: number, right: number) => {
        const n = a.clips[id][0]
        if (!n || names.includes(n)) return
        names.push(n)
        pts.push({ forward, right })
      }
      add('idle', 0, 0)
      add('walk', this.speeds.walk, 0)
      add('run', this.speeds.run, 0)
      add('sprint', this.speeds.sprint, 0)
      add('walkBack', -this.speeds.back, 0)
      add('strafeLeft', 0, -this.speeds.side)
      add('strafeRight', 0, this.speeds.side)
      this.directional = new BlendSpace2D(pts)
      this.directionalNames = names
      this.directionalWeights.length = names.length
    }
    // Forward gaits along one axis.
    this.points1.length = 0
    const p = (id: SituationId, at: number) => {
      const n = a.clips[id][0] ?? (a.fallbacks[id] ? a.clips[a.fallbacks[id]!][0] : undefined)
      if (n && !this.points1.some((x) => x.name === n)) this.points1.push({ name: n, at, duration: this.durationOf(n) })
    }
    if (a.clips.idle.length) p('idle', 0)
    if (walk) p('walk', walk)
    if (run && run > walk) p('run', run)
    if (sprint && sprint > Math.max(walk, run)) p('sprint', sprint)
  }

  // --- intent --------------------------------------------------------------------------------

  /** Ground velocity in the character's frame (m/s): forward (+) and right (+). */
  move(forward: number, right = 0): void {
    this.forward = Number.isFinite(forward) ? forward : 0
    this.right = Number.isFinite(right) ? right : 0
  }

  /** The character took off: the jump plays from its push-off. */
  jump(): void {
    if (this.dead) return
    this.jumpAsked = true
  }

  /**
   * Starts an action ("attack", "roll", "cast", "interact" or one of the
   * file's). False when the character has no clip for it, is dead, or a
   * more important action plays (it is then remembered for 0.3 s).
   */
  do(name: string, options: ActionOptions = {}): boolean {
    this.refresh()
    if (this.dead) return false
    const def = this.actions.get(name)
    if (!def || def.clips.length === 0) return false
    const priority = def.priority
    if (this.action) {
      const share = this.actionDuration > 0 ? this.actionElapsed / this.actionDuration : 1
      const combo = name === this.actionName && def.clips.length > 1
      if (priority < this.actionPriority || (priority === this.actionPriority && !(combo && share > 0.5) && share < 0.7)) {
        this.buffered = { name, options, at: this.clock }
        return false
      }
    }
    let index = 0
    if (def.clips.length > 1 && name === this.lastAction && (this.action ? this.actionName === name : this.clock - this.lastActionEnded < 0.45)) index = (this.actionIndex + 1) % def.clips.length
    this.start(name, def, index, options)
    return true
  }

  /**
   * Holds an action at its pose while `on` (a raised guard: "block"): starts it,
   * stops it `at` of the way through, and lets it play out when released.
   * Does nothing when the character has no such action.
   */
  hold(name: string, on: boolean, at = 0.35): void {
    const layer = this.actionLayer
    if (!on) {
      if (this.actionName === name && layer.speed === 0) layer.speed = this.action?.speed || 1
      return
    }
    if (this.actionName !== name && !this.do(name)) return
    if (this.actionName === name && layer.speed !== 0 && layer.time >= layer.duration * at) layer.speed = 0
  }

  private start(name: string, def: ActionDef, index: number, options: ActionOptions): void {
    const clip = def.clips[index]!
    const layer = this.actionLayer
    const speed = (options.speed ?? def.speed) || 1
    const fade = this.cfg?.fade !== undefined ? Math.min(this.cfg.fade, 0.15) : 0.1
    const ok = layer.play(clip, { fade, loop: false, speed, restart: true, then: 'return', fadeOut: 0.2, hold: ACTION_HOLD, rootMotion: def.rootMotion, onFinish: () => this.finishAction(clip) })
    if (!ok) return
    this.actionName = name
    this.action = { ...def, body: options.body ?? def.body }
    this.actionPriority = def.priority
    this.actionClip = clip
    this.actionIndex = index
    this.actionElapsed = 0
    this.actionDuration = (layer.duration || 0.5) / Math.abs(speed)
    this.actionEnd = options.onEnd ?? null
    this.lastAction = name
    this.buffered = null
  }

  private finishAction(clip: string): void {
    if (clip !== this.actionClip) return
    const end = this.actionEnd
    this.action = null
    this.actionName = ''
    this.actionPriority = 0
    this.actionEnd = null
    this.lastActionEnded = this.clock
    if (end) this.stack.call(end)
  }

  /** A hit: by default a flinch over the upper body that keeps the legs going; `heavy` stops everything for a full-body reaction. */
  hit(options: { heavy?: boolean } = {}): boolean {
    this.refresh()
    const a = this.assignment
    if (this.dead || !a || a.clips.hit.length === 0) return false
    const clips = a.clips.hit
    const clip = clips[this.hitIndex++ % clips.length]!
    if (options.heavy) {
      this.actionLayer.play(clip, { fade: 0.08, loop: false, restart: true, then: 'return', fadeOut: 0.25, onFinish: () => this.finishAction(clip) })
      this.actionName = 'hit'
      this.action = { clips, body: 'full', lock: true, priority: 4, speed: 1, rootMotion: false }
      this.actionPriority = 4
      this.actionClip = clip
      this.actionElapsed = 0
      this.actionDuration = this.actionLayer.duration
      this.actionEnd = null
      return true
    }
    const flinch = this.stack.layer('flinch', { mode: 'additive', mask: 'upperBody' })
    return flinch.play(clip, { fade: 0.05, loop: false, restart: true, then: 'return', fadeOut: 0.15 })
  }

  /** Plays the death and ignores everything until `revive()`. */
  die(): void {
    this.refresh()
    if (this.dead) return
    this.dead = true
    this.action = null
    this.actionName = ''
    this.actionPriority = 9
    this.buffered = null
    this.actionLayer.stop(0.15)
    this.stack.layer('flinch').stop(0.1)
    const clip = this.assignment?.clips.death[0]
    if (clip) this.stack.base.play(clip, { fade: 0.15, loop: false, then: 'hold', restart: true })
    else this.stack.base.speed = 0
    this._state = 'dead'
  }

  /** Back on its feet. */
  revive(): void {
    if (!this.dead) return
    this.dead = false
    this.actionPriority = 0
    this._state = 'idle'
    this.smoothSpeed = 0
  }

  // --- state ---------------------------------------------------------------------------------

  get state(): CharacterState {
    return this._state
  }

  /** The action playing ('' when none). */
  get currentAction(): string {
    return this.actionName
  }

  /** An action that does not let the character steer plays (rolls, heavy hits, using things), or it is dead. */
  get locked(): boolean {
    return this.dead || (!!this.action && this.action.lock)
  }

  get isDead(): boolean {
    return this.dead
  }

  /** Clip weights now (base and layers), heaviest first, for checking what shows. */
  weights(limit = 6): { clip: string; layer: string; weight: number }[] {
    const out: { clip: string; layer: string; weight: number }[] = []
    for (const layer of this.stack.layers) layer.forEachWeight((clip, weight) => out.push({ clip, layer: layer.name, weight: Math.round(weight * 100) / 100 }))
    return out.sort((x, y) => y.weight - x.weight).slice(0, limit)
  }

  private get actionLayer(): AnimationLayer {
    return this.stack.layer('action')
  }

  // --- per frame -----------------------------------------------------------------------------

  update(dt: number): void {
    this.clock += dt
    this.refresh()
    const a = this.assignment
    if (!a) return
    const scale = Math.max(1e-6, this.unitScale())
    // Ground speed in model units per second (what the clip speeds are measured in).
    const fwd = this.forward / scale
    const side = this.right / scale
    const speed = Math.hypot(fwd, side)
    this.smoothSpeed += (speed - this.smoothSpeed) * (1 - Math.exp(-12 * dt))
    const fade = this.cfg?.fade ?? 0.2

    // Actions: time, buffered input, and how much the legs follow.
    if (this.action) this.actionElapsed += dt
    if (this.buffered && !this.action) {
      const b = this.buffered
      this.buffered = null
      if (this.clock - b.at < 0.3) this.do(b.name, b.options)
    }
    const walkSpeed = this.speeds.walk || this.speeds.run || 1
    const moving = Math.min(1, this.smoothSpeed / (walkSpeed * 0.6))
    const body = this.action?.body ?? 'auto'
    const legsTarget = body === 'full' ? 1 : body === 'upper' ? 0 : 1 - moving
    this.legShare += (legsTarget - this.legShare) * (1 - Math.exp(-10 * dt))
    const layer = this.actionLayer
    layer.lowerBody = this.legShare
    if (this.dead) return

    const base = this.stack.base
    // In the air.
    if (!this.grounded && !this.swimming) {
      this.airTime += dt
      if (this.jumpAsked || (this.verticalSpeed > 1.5 && this.airTime < 0.1 && this._state !== 'jump')) {
        this.jumpAsked = false
        const clip = a.clips.jump[0] ?? (a.fallbacks.jump ? a.clips[a.fallbacks.jump][0] : undefined)
        if (clip && a.clips.jump.length) {
          const an = this.stack.analysis(clip)
          const from = an?.takeoff != null ? Math.max(0, an.takeoff - 0.08) : 0
          base.play(clip, { fade: 0.08, loop: false, from, then: 'hold', restart: true })
        } else if (clip) base.play(clip, { fade: 0.15 })
        this._state = 'jump'
        this.jumpTime = 0
        this.stack.emit('jump', clip ?? '', 'base')
      } else if (this._state === 'jump') {
        this.jumpTime += dt
        const clip = a.clips.jump[0]
        const an = clip ? this.stack.analysis(clip) : null
        const apex = an?.takeoff != null && an.touchdown != null ? (an.takeoff + an.touchdown) / 2 : base.duration * 0.5
        if (this.verticalSpeed < -0.5 || (clip && base.clip === clip && base.time >= apex) || base.finished) this.toFall(a, 0.3)
      } else if (this._state !== 'fall' && this.airTime > 0.15) this.toFall(a, 0.3)
      this.wasAirborne = this.airTime
      return
    }
    this.jumpAsked = false
    // Landing.
    if (this.wasAirborne > 0.25 && !this.swimming) {
      this.wasAirborne = 0
      this.airTime = 0
      this.stack.emit('land', '', 'base')
      const clip = a.clips.land[0]
      if (clip) {
        const an = this.stack.analysis(clip)
        base.play(clip, { fade: 0.06, loop: false, from: an?.touchdown ?? 0, then: 'hold', restart: true })
        this._state = 'land'
        this.landTime = 0
        return
      }
    }
    this.wasAirborne = 0
    this.airTime = 0
    if (this._state === 'land') {
      this.landTime += dt
      const left = base.duration - base.time
      const done = this.smoothSpeed > walkSpeed * 0.3 ? this.landTime > 0.15 : this.landTime > 0.55 || left < fade || base.finished
      if (!done) return
    }

    // Swimming.
    if (this.swimming) {
      this.gait(a.clips.swimIdle[0] ?? a.clips.idle[0], a.clips.swim[0] ?? a.clips.walk[0], this.speeds.swim, speed, fade, 'swim')
      return
    }
    // Crouching.
    if (this.crouching && (a.clips.crouch.length || a.clips.sneak.length)) {
      this.gait(a.clips.crouch[0] ?? a.clips.idle[0], a.clips.sneak[0] ?? a.clips.walk[0], this.speeds.sneak, speed, fade, 'crouch')
      return
    }
    // Directional clips (strafing) when the character has them.
    if (this.directional && (Math.abs(side) > 0.2 * Math.max(speed, 1e-6) || fwd < -0.1 * speed)) {
      this.directional.weights(fwd, side, this.directionalWeights)
      let natural = 0
      const pts = this.directional.points
      for (let i = 0; i < pts.length; i++) natural += this.directionalWeights[i]! * Math.hypot(pts[i]!.forward, pts[i]!.right)
      base.blendClips(this.directionalNames, this.directionalWeights, { fade, speed: natural > 0.05 * walkSpeed ? clamp(speed / natural, 0.5, 2) : 1 })
      this._state = speed < 0.1 * walkSpeed ? 'idle' : 'walk'
      return
    }
    // Forward gaits by speed (backward: the same in reverse).
    const pts = this.points1
    if (pts.length === 0) return
    const backward = !this.directional && fwd < -0.25 * speed && speed > 0.1 * walkSpeed
    const w = this.weights1
    // One gait at a time, faster or slower, so planted feet keep up; blends only where two gaits meet.
    const rate = clamp(gaitBlend(pts, this.smoothSpeed, w), 0.25, 2.5)
    LOCO_NAMES.length = 0
    LOCO_WEIGHTS.length = 0
    let top = 0
    for (let i = 0; i < pts.length; i++) {
      LOCO_NAMES.push(pts[i]!.name)
      LOCO_WEIGHTS.push(w[i]!)
      if (w[i]! > w[top]!) top = i
    }
    base.blendClips(LOCO_NAMES, LOCO_WEIGHTS, { fade: this._state === 'land' ? 0.2 : fade, speed: backward ? -rate : rate })
    const name = pts[top]!.name
    this._state = name === a.clips.sprint[0] ? 'sprint' : name === a.clips.run[0] ? 'run' : name === a.clips.walk[0] ? 'walk' : 'idle'
  }

  private toFall(a: Assignment, fade: number): void {
    const clip = a.clips.fall[0] ?? (a.fallbacks.fall ? a.clips[a.fallbacks.fall][0] : undefined)
    if (clip && a.clips.fall.length) this.stack.base.play(clip, { fade })
    else if (clip && this._state !== 'jump') this.stack.base.play(clip, { fade, loop: a.fallbacks.fall === 'idle' })
    this._state = 'fall'
  }

  /** Two-clip gait (crouch, swim): still ↔ moving by speed, synchronized. */
  private gait(still: string | undefined, moving: string | undefined, natural: number, speed: number, fade: number, state: CharacterState): void {
    LOCO_NAMES.length = 0
    LOCO_WEIGHTS.length = 0
    const pts = GAIT2
    pts.length = 0
    if (still) pts.push({ at: 0, duration: this.durationOf(still) })
    if (moving && moving !== still) pts.push({ at: natural > 0 ? natural : speed > 0 ? speed : 1, duration: this.durationOf(moving) })
    if (pts.length === 0) return
    const w = this.weights2
    const rate = clamp(gaitBlend(pts, this.smoothSpeed, w), 0.25, 2.5)
    for (let i = 0; i < pts.length; i++) {
      LOCO_NAMES.push(i === 0 && still ? still : moving!)
      LOCO_WEIGHTS.push(w[i]!)
    }
    const t = LOCO_WEIGHTS[LOCO_WEIGHTS.length - 1]!
    this.stack.base.blendClips(LOCO_NAMES, LOCO_WEIGHTS, { fade, speed: rate })
    this._state = t > 0.5 && state === 'crouch' ? 'sneak' : state
  }

  /** Seconds per cycle of a clip on this model (0 when unknown). */
  private durationOf(name: string): number {
    return this.stack.analysis(name)?.duration ?? this.view.model?.clipInfo.find((c) => c.name === name)?.duration ?? 0
  }

  /** Stops driving the model (the stack keeps its last pose until released). */
  dispose(): void {
    if (this.view.driver === this) this.view.driver = null
  }
}

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v
}

function strip<T extends object>(value: T | undefined): Partial<T> {
  const out: Partial<T> = {}
  if (!value) return out
  for (const [k, v] of Object.entries(value)) if (v !== undefined && k !== 'clips') (out as Record<string, unknown>)[k] = v
  return out
}
