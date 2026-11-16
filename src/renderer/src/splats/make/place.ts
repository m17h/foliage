/**
 * The one place that knows how a made splat is put in a scene: the `splat`
 * component's fields for a file this code wrote (src/shared/splat/component.ts).
 */
import type { SplatComponentInput } from '@shared/splat/component'

/** Where made splats go in a project. */
export const SPLAT_DIR = 'assets/splats'

/**
 * A splat made from the project's own content: written in metres, Y up,
 * its base centre at its origin, light already the scene's own (so the mood
 * does not tint it again; fog still applies).
 */
export function madeSplatComponent(file: string): SplatComponentInput {
  return { file, fix: { up: 'y', turn: 0, mirror: false, scale: 1, offset: [0, 0, 0] }, followMood: false }
}

/** A splat that came from outside (photos, a world generator): captured light, follows the mood. */
export function capturedSplatComponent(file: string, fix?: SplatComponentInput['fix']): SplatComponentInput {
  return { file, ...(fix ? { fix } : {}) }
}
