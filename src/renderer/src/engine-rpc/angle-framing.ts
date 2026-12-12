import type { Entity } from '@shared/scene'

/** For a new AngleCamera at 45 degrees, a standing actor's vertical axis
 * projects to height * cos(45). Aim for roughly one tenth of the frame
 * (28 pixels at the default 270), keeping room for nearby gameplay.
 * Report an estimate, not a measurement of an animated silhouette. */
export function angleFraming(actor: Entity, boundsHeight: number, artHeight: number | undefined, current?: Record<string, unknown>) {
  if (!artHeight || actor.parent || actor.transform.rotation[0] || actor.transform.rotation[2]) return
  const tall = (actor.components.model?.height || boundsHeight) * Math.abs(actor.transform.scale[1])
  if (!Number.isFinite(tall) || tall <= 0) return
  const pitch = typeof current?.pitch === 'number' ? current.pitch : 45
  if (pitch < 10 || pitch > 65) return
  const projected = tall * Math.cos(pitch * Math.PI / 180)
  const desired = Math.max(6, Math.min(12, Math.round(projected * 19) / 2))
  const height = current ? (typeof current.height === 'number' ? current.height : 12) : desired
  if (height <= 0) return
  const pixels = Math.round(projected * artHeight / height)
  return { height, pixels, desired }
}
