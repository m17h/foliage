/**
 * How big an effect is on the player's screen, from the scene's camera: the
 * workbench's "Game size" and the cell of view_effect's contact sheet drawn at
 * that size. Pure and unit tested.
 *
 *   - 2D with a pixel-perfect camera: whole screen pixels per art pixel, as
 *     the game picks them (the camera's height shows at least `orthoSize`
 *     each way); other 2D cameras: the window's height over the view's.
 *   - 3D: the camera's field of view at its distance from the effect (the
 *     object playing it, or the camera's offset from what it follows; 8 m
 *     when neither is known).
 *
 * Measured for a window 1080 pixels high, the most common game window.
 */
import { CameraComponentSchema, type CameraComponent, type SceneDoc } from '@shared/scene'

export const GAME_HEIGHT = 1080
const DEFAULT_DISTANCE = 8

export interface GameSize {
  /** Screen pixels per meter in the game. */
  pxPerMeter: number
  /** Art pixels per meter (2D pixel art), else 0. */
  pixelsPerUnit: number
  /** Screen pixels per art pixel (2D pixel art), else 0. */
  zoom: number
  /** In plain words: "in the game: 6× pixels at 1080p". */
  label: string
}

type SceneLike = Pick<SceneDoc, 'entities' | 'mode'>

function mainCamera(scene: SceneLike): { camera: CameraComponent; id: string; parent: string | null; position: readonly number[] } | null {
  const withCamera = scene.entities.filter((e) => e.components.camera)
  const pick = withCamera.find((e) => e.enabled !== false) ?? withCamera[0]
  if (!pick) return null
  const parsed = CameraComponentSchema.safeParse(pick.components.camera)
  return parsed.success ? { camera: parsed.data, id: pick.id, parent: pick.parent ?? null, position: pick.transform.position } : null
}

const round1 = (v: number) => Math.round(v * 10) / 10

/** The effect's size in the game for an effect at `entityId` (or anywhere) in `scene`; `pixel` asks for the 2D pixel art answer. */
export function gameSize(scene: SceneLike | null | undefined, options: { entityId?: string | null; pixel: boolean; pixelsPerUnit?: number }): GameSize {
  const found = scene ? mainCamera(scene) : null
  const camera = found?.camera ?? CameraComponentSchema.parse({ projection: options.pixel ? 'orthographic' : 'perspective', pixelPerfect: options.pixel })
  if (options.pixel) {
    const ppu = options.pixelsPerUnit ?? (camera.pixelPerfect ? camera.pixelsPerUnit : 16)
    const ortho = camera.projection === 'orthographic' ? camera.orthoSize : 5
    if (camera.pixelPerfect || !found) {
      const zoom = Math.max(1, Math.floor(GAME_HEIGHT / (2 * ortho * camera.pixelsPerUnit)))
      // The camera's zoom counts its own pixels per meter; the effect's art may be finer or coarser.
      const pxPerMeter = camera.pixelsPerUnit * zoom
      const effectZoom = Math.max(1, Math.round(pxPerMeter / ppu))
      return { pxPerMeter: ppu * effectZoom, pixelsPerUnit: ppu, zoom: effectZoom, label: `in the game: ${effectZoom}× pixels at ${GAME_HEIGHT}p` }
    }
    const pxPerMeter = GAME_HEIGHT / (2 * ortho)
    const zoom = Math.max(1, Math.round(pxPerMeter / ppu))
    return { pxPerMeter: ppu * zoom, pixelsPerUnit: ppu, zoom, label: `in the game: ${zoom}× pixels at ${GAME_HEIGHT}p` }
  }
  let distance = DEFAULT_DISTANCE
  if (found) {
    const at = options.entityId ? scene!.entities.find((e) => e.id === options.entityId) : null
    if (found.parent) {
      // A camera that follows something: its offset from it.
      const d = Math.hypot(found.position[0] ?? 0, found.position[1] ?? 0, found.position[2] ?? 0)
      if (d > 0.5) distance = d
    } else if (at && !at.parent) {
      const p = at.transform.position
      const d = Math.hypot((p[0] ?? 0) - (found.position[0] ?? 0), (p[1] ?? 0) - (found.position[1] ?? 0), (p[2] ?? 0) - (found.position[2] ?? 0))
      if (d > 0.5) distance = d
    }
  }
  if (camera.projection === 'orthographic') {
    const pxPerMeter = GAME_HEIGHT / (2 * camera.orthoSize)
    return { pxPerMeter, pixelsPerUnit: 0, zoom: 0, label: `in the game at ${GAME_HEIGHT}p` }
  }
  const pxPerMeter = GAME_HEIGHT / (2 * distance * Math.tan((camera.fov * Math.PI) / 360))
  return { pxPerMeter, pixelsPerUnit: 0, zoom: 0, label: `in the game: camera ${round1(distance)} m away, ${GAME_HEIGHT}p` }
}
