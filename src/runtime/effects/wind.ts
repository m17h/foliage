/**
 * The scene-wide wind, one value for everything that moves in it: effect
 * particles (their `forces.wind`), weather, and the terrain's grass and
 * trees (scatter-view.ts reads `sceneWindUniform`: xy the direction, z the
 * strength 0..1). With no weather the wind is zero and foliage sways exactly
 * as it always did.
 */
import { Vector3 } from 'three'
import { windVector, type Weather } from '@shared/effects/weather'

/** Shared by every foliage material: (direction x, direction z, strength 0..1). */
export const sceneWindUniform = { value: new Vector3(0, 0, 0) }

export interface SceneWind {
  /** m/s, world. */
  x: number
  z: number
  /** 0..1. */
  strength: number
}

/** Sets the wind from a scene's weather (null: calm). Returns it in m/s. */
export function setSceneWind(weather: Weather | undefined | null): SceneWind {
  const [x, z] = windVector(weather ?? undefined)
  const strength = weather ? weather.wind : 0
  const len = Math.hypot(x, z)
  sceneWindUniform.value.set(len > 0 ? x / len : 0, len > 0 ? z / len : 0, strength)
  return { x, z, strength }
}

/** Wind with gusts at time `t` (seconds): what particles feel. */
export function gustyWind(wind: SceneWind, t: number): [number, number] {
  if (wind.strength <= 0) return [0, 0]
  const gust = 0.75 + 0.25 * Math.sin(t * 0.7) + 0.12 * Math.sin(t * 2.3 + 1.3)
  return [wind.x * gust, wind.z * gust]
}
