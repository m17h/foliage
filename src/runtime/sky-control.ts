/**
 * `game.sky`: the running world's time of day and quality, for game code
 * (day-night cycles, a graphics menu). Setting the time turns the sun light
 * like the inspector's time-of-day slider does; the sky, fog and light
 * follow on the next frame.
 */
import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import type { Quality } from '@shared/look/schema'
import { QUALITY_LEVELS } from '@shared/look/schema'
import { sunRotationForTime, timeForSunDirection } from '@shared/look/sun'
import type { GameRenderer } from './render/renderer'
import { findSunLight } from './render/world/world-look'

export interface SkyControl {
  /** Hour of the day, 0-24. Setting it turns the sun light (and with it the sky, fog and shadows). */
  timeOfDay: number
  /** Rendering quality for this computer: 'low' | 'medium' | 'high' (the scene's choice until set). */
  quality: Quality
}

const _q = new Quaternion()
const _v = new Vector3()

export class SkyControlImpl implements SkyControl {
  private hours: number | null = null

  constructor(
    private readonly view: GameRenderer,
    private readonly environment: () => { sky?: { timeOfDay: number; heading: number; sun?: string }; quality?: Quality } | null,
  ) {}

  /** A new scene started: its own time of day applies again. */
  reset(): void {
    this.hours = null
  }

  get timeOfDay(): number {
    if (this.hours !== null) return this.hours
    const env = this.environment()
    const sun = findSunLight(this.view.scene, env?.sky?.sun)
    if (!sun) return env?.sky?.timeOfDay ?? 14
    sun.getWorldQuaternion(_q)
    const light = _v.set(0, 0, -1).applyQuaternion(_q)
    return timeForSunDirection([-light.x, -light.y, -light.z], env?.sky?.heading ?? 0)
  }

  set timeOfDay(value: number) {
    if (!Number.isFinite(value)) throw new TypeError('game.sky.timeOfDay must be a number of hours (0-24).')
    const hours = ((value % 24) + 24) % 24
    this.hours = hours
    const env = this.environment()
    const sun = findSunLight(this.view.scene, env?.sky?.sun)
    const holder = sun?.parent
    if (!sun || !holder) return
    const r = sunRotationForTime(hours, env?.sky?.heading ?? 0)
    // The light shines along its entity's -Z: turn the entity (in its parent's space).
    _q.setFromEuler(new Euler(MathUtils.degToRad(r[0]), MathUtils.degToRad(r[1]), MathUtils.degToRad(r[2]), 'XYZ'))
    if (holder.parent) {
      const parentWorld = holder.parent.getWorldQuaternion(new Quaternion())
      _q.premultiply(parentWorld.invert())
    }
    holder.quaternion.copy(_q)
    holder.updateMatrixWorld(true)
  }

  get quality(): Quality {
    return this.view.look.quality
  }

  set quality(value: Quality) {
    if (!(QUALITY_LEVELS as readonly string[]).includes(value)) throw new TypeError(`game.sky.quality must be one of ${QUALITY_LEVELS.join(', ')}.`)
    this.view.look.setQuality(value)
    this.view.applyQuality?.()
  }
}
