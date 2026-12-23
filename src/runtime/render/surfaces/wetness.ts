/**
 * The weather's wetness on every surface the engine draws: built-in and
 * layered materials, Shapes' plain materials, models and terrain layers.
 * At 0 nothing changes; as it rises surfaces darken (porous ones most) and
 * turn glossy, and above about 0.3 water stands in the low parts of flat
 * ground first (cracks, mortar, the hollows between cobbles, dips) and
 * spreads. With `rain` above 0, rings from drops move on standing water and
 * on puddle decals.
 *
 *   import { setSurfaceWetness } from '@runtime/render/surfaces/wetness'
 *   setSurfaceWetness(0.8, { rain: 1 })   // a downpour
 *   setSurfaceWetness(0.4)                // after the rain: damp, a few puddles
 *
 * One value per page (the editor's viewport and a running game each have
 * their own). Changing it costs nothing; only the very first time anything
 * gets wet, the shaders with it are made in the background (extras.ts).
 */
import type { Vector4 } from 'three'
import { needExtra } from '../extras'
import { sharedSurfaceUniforms } from './features'

const weather = () => sharedSurfaceUniforms.uSurfWeather!.value as Vector4

/** How wet every surface looks, 0 (dry) .. 1 (soaked, puddles spread). `rain` 0..1 moves rings on standing water. */
export function setSurfaceWetness(amount: number, options: { rain?: number } = {}): void {
  const w = weather()
  w.x = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0))
  if (w.x > 0) needExtra('wet')
  if (options.rain !== undefined) w.z = Math.min(1, Math.max(0, Number.isFinite(options.rain) ? options.rain : 0))
}

/** The current wetness and rain. */
export function surfaceWetness(): { amount: number; rain: number } {
  const w = weather()
  return { amount: w.x, rain: w.z }
}

/** Advances the ripples' clock (the SurfaceSystem calls it each frame it prepares). */
export function tickSurfaceWeather(seconds: number): void {
  weather().y = seconds % 1000
}
