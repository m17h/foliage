/**
 * Bending parts (`distort` on a part of an effect file): instead of drawing
 * color, each particle of the part bends the picture behind it. Heat haze
 * over fire and lava, a shockwave ring that pushes the picture outward, a
 * swirl around a portal, slow wobbling waves under water or in a dream.
 *
 * The part's usual settings still shape it: `size` (and size over life) is
 * how big each bend is, `opacity` (fade) is how strong it is over its life,
 * speed, gravity and the rest move it. 2D pixel art moves whole art pixels
 * (never smeared); 3D and painted 2D bend smoothly. The pass that draws them
 * costs nothing while no bending particle is alive
 * (runtime/effects/distortion.ts).
 */
import { z } from 'zod'

export const DISTORT_KINDS = ['haze', 'shockwave', 'swirl', 'wobble'] as const
export type DistortKind = (typeof DISTORT_KINDS)[number]

export const DISTORT_KIND_LABELS: Record<DistortKind, string> = {
  haze: 'Heat haze',
  shockwave: 'Shockwave',
  swirl: 'Swirl',
  wobble: 'Wobble',
}

export const DistortSchema = z.strictObject({
  /** `haze` rising shimmer (fire, lava, hot sand); `shockwave` a ring that pushes the picture outward; `swirl` a twist round the middle (portals); `wobble` slow waves (underwater, dreams). */
  kind: z.enum(DISTORT_KINDS).default('haze'),
  /** How far the picture moves at most (meters), times the part's fade over life. 2D pixel art moves whole art pixels: at 16 px a meter 0.07 is one pixel. */
  strength: z.number().min(0).max(10).default(0.08),
  /** Haze and wobble: how big the ripples are (meters). */
  scale: z.number().min(0.01).max(100).default(0.3),
  /** How fast the ripples move (haze, wobble) or the swirl turns. */
  speed: z.number().min(0).max(20).default(1),
  /** Shockwave: how wide the ring is, as a share of its radius. */
  ring: z.number().min(0.02).max(1).default(0.3),
  /** How softly it fades out toward its edge (0 a hard edge, 1 from the middle). */
  soft: z.number().min(0).max(1).default(0.5),
  /** Colors split apart where it bends (0 none .. 1 strong): a shockwave's rainbow edge. */
  split: z.number().min(0).max(1).default(0),
})
export type Distort = z.infer<typeof DistortSchema>

/**
 * How much of a bend shows at the player's "Shaking and flashing" setting (`scale`: full 1, less 0.3,
 * off 0). Strong ones that fill much of the screen move the whole picture, which is what that setting
 * is for: shockwaves, and any bend covering more than a third of the view. Small shimmers (haze over a
 * torch) and swirls stay as they are.
 */
export function distortCalm(kind: DistortKind, coverage: number, scale: number): number {
  const k = Math.max(0, Math.min(1, scale))
  if (k >= 1) return 1
  const strong = kind === 'shockwave' || coverage > 0.34
  return strong ? k : 1
}
