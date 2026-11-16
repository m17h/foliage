/**
 * The per-frame inputs of the splat system, from the scene's look: which
 * tone curve to undo, the exposure, and the mood's light relative to a clear
 * day (so a splat that follows the mood is as captured on a clear day and
 * darkens and tints with dusk, night or storms like the meshes around it).
 */
import type { Camera, WebGLRenderer } from 'three'
import type { WorldLook } from '../world/world-look'
import { TONE_MAPPING_INDEX } from '../world/settings'
import type { SplatFrame } from './system'
import type { SplatQualityName } from './layout'

/**
 * Luminance of `WorldLook.groundLight` under the Clear day mood at its own
 * time of day (measured in the editor on November 15: 0.762, 0.758, 0.742 linear
 * RGB): the light level at which a splat that follows the mood shows its
 * captured colours.
 */
export const CLEAR_DAY_GROUND_LIGHT = 0.757

/** Light ratio limits: night never goes fully black, a blazing sun never washes a splat out. */
const MIN_MOOD = 0.035
const MAX_MOOD = 1.6

export function moodRatio(look: WorldLook | null): [number, number, number] {
  if (!look?.hasGroundLight) return [1, 1, 1]
  const g = look.groundLight
  const lum = 0.2126 * g.r + 0.7152 * g.g + 0.0722 * g.b
  if (!(lum > 0)) return [MIN_MOOD, MIN_MOOD, MIN_MOOD]
  const k = Math.min(MAX_MOOD, Math.max(MIN_MOOD, lum / CLEAR_DAY_GROUND_LIGHT))
  // Colour of the light (luminance 1), toned down halfway so a warm sunset warms without turning orange.
  const tint = (v: number) => 0.5 + 0.5 * (v / lum)
  return [k * tint(g.r), k * tint(g.g), k * tint(g.b)]
}

export function splatFrame(look: WorldLook | null, quality: SplatQualityName, time: number, renderer: WebGLRenderer, _camera?: Camera): SplatFrame {
  const info = look?.splatLook()
  const toneRow = info?.usesPost ? (TONE_MAPPING_INDEX[info.toneMapping as keyof typeof TONE_MAPPING_INDEX] ?? 0) : -1
  return {
    quality,
    toneRow,
    exposure: info?.exposure ?? 1,
    mood: moodRatio(look),
    time,
    viewportHeight: renderer.domElement.height || 1,
  }
}
