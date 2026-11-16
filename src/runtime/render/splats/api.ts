/**
 * `entity.splat`: what game code can do with an object's Gaussian splat.
 *
 *   entity.splat.opacity = 0.5
 *   await entity.splat.fadeOut(1)            // then entity.splat.visible is still true; opacity is 0
 *   entity.splat.tint = '#ffd9a0'; entity.splat.brightness = 1.3
 *   entity.splat.file = 'assets/splats/room-night.spz'   // swap the capture
 *   entity.splat.dissolve(0.3)               // 0 gone .. 1 whole (a cheap "materialise" effect)
 *   entity.splat.reveal([0, 1, 0], 6)        // only what is within 6 m of a point shows
 *   entity.splat.wind(0.5)                   // gentle sway above the base (foliage-like scans)
 *   entity.splat.clearEffect()
 *   await entity.splat.ready                 // resolves once the file has loaded
 */
export type Vec3Like = [number, number, number] | { x: number; y: number; z: number }

export interface SplatPlayer {
  /** True once the file has loaded (a coarse first look counts). */
  readonly loaded: boolean
  /** Resolves once loaded (rejects with a clear message when the file cannot be read). */
  readonly ready: Promise<void>
  /** Shown or hidden (the object stays). */
  visible: boolean
  /** 0..1 (the component's value times any fade). */
  opacity: number
  /** 1 = as captured. */
  brightness: number
  /** Multiplied colour, "#rrggbb". */
  tint: string
  /** 1 = as captured, 0 = grey. */
  saturation: number
  /** The scene's mood light tints it (on by default). */
  followMood: boolean
  /** Project path of the splat file; setting it swaps the capture (loads in the background). */
  file: string
  /** Fades opacity to 1 / 0 over `seconds` (default 0.6); resolves when done. */
  fadeIn(seconds?: number): Promise<void>
  fadeOut(seconds?: number): Promise<void>
  fadeTo(opacity: number, seconds?: number): Promise<void>
  /** Shows only part of the splats, scattered: 0 none, 1 all (animate it for a "materialise" effect). */
  dissolve(amount: number): void
  /** Shows only what is within `radius` metres of a world point (soft edge). */
  reveal(center: Vec3Like, radius: number): void
  /** Sways splats above the object's base, `strength` 0..2. */
  wind(strength: number): void
  clearEffect(): void
  /** World bounds of the splat (floaters ignored), or null until loaded. */
  bounds(): { min: [number, number, number]; max: [number, number, number] } | null
  /** Number of splats in the (edited) file, 0 until loaded. */
  readonly count: number
}
