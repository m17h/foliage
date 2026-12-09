/**
 * What game code sees of 2D water (`game.water`, `entity.water`).
 * Positions are world meters (y up). Side-view water has a surface that
 * waves; seen from above, water is a region (no surface height).
 *
 *   const y = game.water.surfaceAt(boat.position.x, boat.position.y)   // bob on the waves
 *   if (game.water.contains(p.x, p.y)) ...                               // swimming
 *   game.water.splash(rock.position.x, rock.position.y, 1)               // a big splash, waves spread
 *   lake.water?.set({ reflect: false })                                  // change its settings while playing
 */

/** The settings of one body of water (shared/water/format.ts), all filled in. */
export interface WaterLook {
  reflect: boolean
  strength: number
  waves: number
  color: string
  clearness: number
  ripple: number
  fade: number
  wobble: number
  shimmer: number
  splash: string
  sky: boolean
}

export interface SplashOptions {
  /** Play the water's splash effect (default true), or this effect instead. */
  effect?: boolean | string
}

export interface Water {
  /**
   * World height of the surface over `x`, waves included (side view), or null where there is no
   * surface. With `y`, the surface of the water nearest to that height (ponds above caves).
   */
  surfaceAt(x: number, y?: number): number | null
  /** How deep a world point is under the water (m, waves included), or -1 when it is not in water. */
  depthAt(x: number, y: number): number
  /** True when a world point is in water. */
  contains(x: number, y: number): boolean
  /**
   * Something hits the water at x (and near y): waves spread from there; `strength` 0..2 (default
   * 0.5); plays the water's splash effect (or `options.effect`) at the surface. False where there is
   * no surface.
   */
  splash(x: number, y?: number, strength?: number, options?: SplashOptions): boolean
  /** A gentle push of the surface without an effect: `velocity` m/s (negative pushes it down), over `radius` m (default 0.4). */
  wave(x: number, y: number | undefined, velocity: number, radius?: number): boolean
}

/** The water of one object (a Water area, or a tile map with living water): `entity.water`. */
export interface WaterBodyApi extends Water {
  /** 'side' (a surface on top) or 'top' (seen from above). */
  readonly view: 'side' | 'top'
  /** Its settings now. */
  readonly settings: WaterLook
  /** Changes settings while playing (not saved): `set({ strength: 0.8, color: '#2b6' })`. */
  set(settings: Partial<WaterLook>): void
  /** Still water again (waves stop). */
  calm(): void
}
