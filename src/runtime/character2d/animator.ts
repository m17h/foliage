/**
 * Plays the right animation of a 2D character's sprite (sheet or layered
 * character) for what it is doing, with no wiring: the animation of each
 * situation is chosen by name (shared/character2d/animations), the user's
 * choices from the behavior's "Which animation plays when" settings win,
 * walks and runs play at the speed that keeps the feet from sliding
 * (`sprite.speedOf`), and the sprite faces where the character goes:
 * mirrored in side view; in top-down view turned with the sheet's own
 * directions ("walk@down") or the directions its names carry ("walk_up",
 * "walk-side"), else mirrored. A sprite without animations still turns.
 */
import type { Entity } from '../api'
import { airPose, clipForFacing, facingFromVector, planAnimations, type AnimationPlan, type Situation2D } from '@shared/character2d/animations'

export interface ShowOptions {
  /** Side view: faces left. */
  left?: boolean
  /** Top-down: the direction faced (x right, y up). */
  facing?: { x: number; y: number }
  /** Ground speed (m/s) for walks, runs and climbs: the animation keeps pace. */
  speed?: number
  /** The speed the animation is drawn for when the art doesn't say (its `speed`): plays at speed / this. */
  drawnFor?: number
  /** Start the animation over even if it is playing. */
  restart?: boolean
  /** Play this clip of the sheet instead of the situation's own (a combo's next swing). */
  clip?: string
  /** Plays a one-shot so it lasts this many seconds (an attack fitted to its swing time). */
  fit?: number
}

export class SpriteAnimator2D {
  private key = ''
  private plan: AnimationPlan | null = null
  private directional = false
  private names: readonly string[] = []
  /** The situation shown last and the clip that plays for it. */
  situation: Situation2D | null = null
  clip = ''
  /** The clip shown is another situation's frame held still (no jump or fall art). */
  held = false

  constructor(
    private readonly entity: Entity,
    /** The user's choices (situation -> animation name; '' automatic, '-' none). */
    private readonly choices: () => Partial<Record<Situation2D, string>>,
    /** 8 facings for top-down art that names them (else 4). */
    private readonly eight = true,
  ) {}

  /** What plays in each situation for the sprite as it is now (recomputed when the art or the choices change). */
  current(): AnimationPlan | null {
    const sprite = this.entity.sprite
    if (!sprite) return null
    const choices = this.choices()
    const animations = sprite.animations
    const key = `${sprite.image}|${animations.length}|${sprite.ready}|${Object.entries(choices)
      .map(([k, v]) => `${k}=${v}`)
      .join(',')}`
    if (key !== this.key || !this.plan) {
      this.key = key
      this.names = animations
      this.directional = sprite.directions.length > 0
      this.plan = planAnimations(animations, { directions: sprite.directions, choices })
    }
    return this.plan
  }

  /** Shows a situation. Returns the clip playing ('' when the art has nothing for it). */
  show(situation: Situation2D, options: ShowOptions = {}): string {
    const sprite = this.entity.sprite
    const plan = this.current()
    if (!sprite || !plan) return ''
    let entry = plan[situation]
    // In the air with no jump or fall art: a run (or walk) frame held still, not the standing pose.
    let hold = -1
    if (situation === 'jump' || situation === 'fall' || situation === 'wallSlide') {
      const pose = airPose(plan, situation)
      if (pose) {
        entry = plan[pose.from]
        hold = pose.at
      }
    }
    if (!entry.animation && situation !== 'idle') entry = plan.idle
    // Top-down art turned by the sheet's directions: an animation drawn only from the side (no "@down") shows its walk or stand instead.
    if (options.facing && this.directional && entry.animation && !this.turns(entry.animation)) {
      const instead = [plan.walk, plan.idle].find((p) => p.animation && this.turns(p.animation))
      if (instead && (situation === 'run' || situation === 'walk' || situation === 'idle' || situation === 'dash' || situation === 'interact')) entry = instead
    }

    let clip = entry.animation
    let flip: boolean | null = null
    if (options.facing) {
      const f = options.facing
      const moving = Math.abs(f.x) > 1e-3 || Math.abs(f.y) > 1e-3
      if (this.directional) {
        if (moving) sprite.face(f.x, f.y)
      } else if (entry.facings) {
        const choice = clipForFacing(entry.facings, facingFromVector(f.x, f.y, this.eight))
        if (choice) {
          clip = choice.clip
          flip = choice.flip
        }
      } else if (Math.abs(f.x) > 1e-3) flip = f.x < 0
    } else {
      const left = !!options.left
      if (entry.facings) {
        const choice = clipForFacing(entry.facings, left ? 'left' : 'right')
        if (choice) {
          clip = choice.clip
          flip = choice.flip
        }
      } else flip = left
    }
    if (flip !== null && sprite.flipX !== flip) sprite.flipX = flip

    if (options.clip) clip = options.clip
    this.situation = situation
    this.held = false
    if (!clip || !this.names.length) {
      this.clip = ''
      return ''
    }
    // Feet keep pace with the ground: the art's own speed, else the speed it is drawn for.
    let rate = 1
    if (options.speed !== undefined && (situation === 'walk' || situation === 'run' || situation === 'climb')) {
      const drawn = sprite.speed > 0 ? sprite.speedOf(clip) / sprite.speed : 0
      if (drawn > 0) rate = clamp(options.speed / drawn, 0.3, 3)
      else if (options.drawnFor) rate = clamp(options.speed / options.drawnFor, 0.5, 1.5)
    }
    if (options.fit && options.fit > 0) {
      const length = sprite.durationOf(clip)
      if (length > 0) rate = clamp(length / options.fit, 0.2, 5)
    }
    if (hold >= 0) rate = 0
    if (Math.abs(sprite.speed - rate) > 1e-3) sprite.speed = rate
    if (sprite.animation !== clip || options.restart || (!sprite.playing && sprite.animation !== clip)) {
      if (this.names.includes(clip) || this.directional) sprite.play(clip, { restart: options.restart })
    }
    if (hold >= 0 && sprite.animation === clip) {
      // A hair past the frame's start so rounding never shows the one before.
      const time = sprite.durationOf(clip) * hold + 1e-3
      if (Math.abs(sprite.time - time) > 1e-4) sprite.time = time
    }
    this.held = hold >= 0
    this.clip = clip
    return clip
  }

  /** The sheet has facing clips of this animation ("walk@down"...). */
  private turns(animation: string): boolean {
    const prefix = `${animation}@`
    return this.names.some((n) => n.startsWith(prefix))
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}
