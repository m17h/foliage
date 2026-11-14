/**
 * How wet the world is (0 dry .. 1 soaked), driven by the weather: it rises
 * while it rains, dries slowly after, and is 0 in scenes without rain. A
 * scene that opens in rain is already wet, in the editor and in Play alike;
 * changes while playing take time (about 30 s to soak, 2 min to dry).
 *
 * How surfaces look when wet belongs to the materials (render/surfaces);
 * this module only decides the amount (and how hard it rains, for the rings
 * on standing water) and hands it to them through `setSurfaceWetness`.
 */
import type { Weather } from '@shared/effects/weather'
import { setSurfaceWetness } from '../render/surfaces/wetness'

/** The current wetness, for anything that wants to read it. */
export const sceneWetness = { value: 0 }

/** How hard it rains right now (0..1): drops ring the puddles. */
let rainNow = 0

type WetnessSink = (amount: number, rain: number) => void
let sink: WetnessSink | null = (amount, rain) => setSurfaceWetness(amount, { rain })

/** Where wetness goes (render/surfaces' setSurfaceWetness by default; tests replace it). */
export function setWetnessSink(fn: WetnessSink | null): void {
  sink = fn
  fn?.(sceneWetness.value, rainNow)
}

function applyWetness(value: number, force = false): void {
  if (!force && Math.abs(value - sceneWetness.value) < 1e-4 && value !== 0) return
  sceneWetness.value = value
  sink?.(value, rainNow)
}

/** How hard the weather rains (0 without rain): rings on standing water. */
export function rainIntensity(weather: Weather | null, mode: '2d' | '3d'): number {
  if (!weather || mode !== '3d') return 0
  if (weather.kind === 'heavy-rain') return 1
  if (weather.kind === 'rain') return Math.min(1, 0.35 + weather.amount * 0.65)
  return 0
}

/** How wet the weather makes things when it has rained a while. */
export function wetnessTarget(weather: Weather | null, mode: '2d' | '3d'): number {
  if (!weather || mode !== '3d' || !weather.wet) return 0
  if (weather.kind === 'heavy-rain') return Math.min(1, 0.55 + weather.amount * 0.45)
  if (weather.kind === 'rain') return Math.min(1, 0.3 + weather.amount * 0.6)
  return 0
}

export class WetnessDriver {
  private target = 0
  private started = false

  /** The weather changed. `snap`: take the new level at once (a scene opening, the editor). */
  set(weather: Weather | null, mode: '2d' | '3d', snap: boolean): void {
    this.target = wetnessTarget(weather, mode)
    const rain = this.target > 0 ? rainIntensity(weather, mode) : 0
    const rainChanged = rain !== rainNow
    rainNow = rain
    if (snap || !this.started) {
      this.started = true
      applyWetness(this.target, true)
    } else if (rainChanged) applyWetness(sceneWetness.value, true)
  }

  /** Game time passes. */
  step(dt: number): void {
    const current = sceneWetness.value
    if (current === this.target || !(dt > 0)) return
    const rate = this.target > current ? 1 / 30 : 1 / 120
    const next = this.target > current ? Math.min(this.target, current + rate * dt) : Math.max(this.target, current - rate * dt)
    applyWetness(next)
  }

  /** The scene closed: dry. */
  reset(): void {
    this.started = false
    this.target = 0
    rainNow = 0
    applyWetness(0, true)
  }
}
