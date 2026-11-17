/**
 * The 2D camera and the player it follows start together: when a camera
 * starts following a player (or its saved start is so far away the player
 * would not be in view), it is moved to where FollowCamera2D puts it on the
 * first frame of play. 2D layers measure parallax from the camera's saved
 * start, so this keeps the editor's picture and the first frame of play the
 * same (backdrops where they were laid out). Pure, for the same commit.
 */
import { cameraStart } from '@shared/character2d/camera-start'
import type { SceneDoc } from '@shared/scene'

export interface CameraOnPlayer {
  doc: SceneDoc
  /** Where the camera was moved (null: it stayed). */
  moved: [number, number] | null
}

/**
 * When `newlyFollowing`, or the player is out of its view, moves `cameraId`
 * to its first-frame position at the player (inside its level edges, so give
 * it the map's edges first: withMapCameraBounds).
 */
export function cameraOnPlayer(doc: SceneDoc, playerId: string, cameraId: string | null, newlyFollowing: boolean): CameraOnPlayer {
  if (!cameraId) return { doc, moved: null }
  const player = doc.entities.find((e) => e.id === playerId)
  const camera = doc.entities.find((e) => e.id === cameraId)
  if (!player || !camera?.components.camera || camera.components.camera.projection !== 'orthographic') return { doc, moved: null }
  const at = cameraStart(camera, [player.transform.position[0], player.transform.position[1]])
  const [cx, cy] = camera.transform.position
  const view = camera.components.camera.orthoSize
  const far = Math.abs(cx - at[0]) > view * 1.5 || Math.abs(cy - at[1]) > view
  if (!newlyFollowing && !far) return { doc, moved: null }
  if (Math.abs(cx - at[0]) < 1e-3 && Math.abs(cy - at[1]) < 1e-3) return { doc, moved: null }
  return {
    doc: { ...doc, entities: doc.entities.map((e) => (e.id === cameraId ? { ...e, transform: { ...e.transform, position: [at[0], at[1], e.transform.position[2]] } } : e)) },
    moved: at,
  }
}
