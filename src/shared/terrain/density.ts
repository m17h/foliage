/**
 * How many scattered things are drawn (and collide) at a scatter type's
 * `density` (format.ts), and how far ground cover may go per Quality.
 * Shared by the view, the physics and the editor, so what you see is what
 * you bump into, and the editor can say when Quality limits a slider.
 */
import type { Quality } from '../look/schema'
import type { ScatterType } from './format'
import { hash2 } from './noise'

/** Whether a placed object is drawn at its type's density (below 1: a stable share; the same ones stay as it changes). */
export function keptAtDensity(type: Pick<ScatterType, 'density'>, x: number, z: number): boolean {
  const d = type.density
  return d === undefined || d >= 1 || hash2(Math.round(x * 8), Math.round(z * 8), 977) < d
}

/**
 * The most ground cover drawn, as a multiple of what is painted, per Quality:
 * a meadow at 4× costs about four times the grass. A higher density is
 * stored but drawn at the cap.
 */
export const COVER_DENSITY_CAP: Record<Quality, number> = { low: 1, medium: 2, high: 4 }
