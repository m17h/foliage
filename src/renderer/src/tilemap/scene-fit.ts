/**
 * How a scene fits a new tile map (pure, no editor state): gravity for its
 * view, the player at the marked start, the scene's camera looking at it.
 */
import type { SceneDoc } from '@shared/scene'
import { cameraStart, sceneCameraOf } from '@shared/character2d/camera-start'
import { starterGroundBox } from '@shared/character2d/ground'
import { tilePixels, type TilemapDoc } from '@shared/tilemap/format'

/**
 * The scene around a new map: gravity for its view (none seen from above),
 * the player moved to the marked start, the scene's camera (the first one)
 * moved to look at it whether or not it follows the player yet, a following
 * camera kept inside the map. A map replaces the one-click character's
 * starter ground strip where it overlaps the map (left there, it is a solid
 * slab cutting through the level, or a wall across a top-down map); a strip
 * changed by hand stays. `moved` says what was moved (player names, the camera's id)
 * and `removed` what was taken out, for tool text.
 */
export function fitSceneToMap(d: SceneDoc, doc: TilemapDoc, position: readonly [number, number, number], moved: { player: string[]; camera: string | null; removed?: string[] } = { player: [], camera: null }): SceneDoc {
  const [sx, sy] = startPoint(doc, position)
  // The farmhouse is over six tiles tall. Give its yard the same room as
  // Honeybell Farm so the first frame includes the well and the gate.
  const openingSize = doc.view === 'side' ? 6 : doc.start?.startsWith('farm ') ? 6.5 : 4.5
  const gravity: [number, number, number] = doc.view === 'top' ? [0, 0, 0] : Math.abs(d.gravity[1]) > 0.01 ? d.gravity : [0, -9.81, 0]
  const bounds = { useBounds: true, minX: position[0], maxX: position[0] + doc.size[0], minY: position[1] - doc.size[1], maxY: position[1] }
  const sceneCamera = sceneCameraOf(d.entities)?.id
  moved.player.length = 0
  moved.camera = null
  moved.removed = []
  const mapBox = { minX: position[0], maxX: position[0] + doc.size[0], minY: position[1] - doc.size[1], maxY: position[1] }
  const parents = new Set(d.entities.map((e) => e.parent).filter((p): p is string => !!p))
  const replaced = new Set<string>()
  if (d.mode === '2d') {
    for (const e of d.entities) {
      const box = starterGroundBox(e, parents.has(e.id))
      if (box && box.minX < mapBox.maxX && box.maxX > mapBox.minX && box.minY < mapBox.maxY && box.maxY > mapBox.minY) {
        replaced.add(e.id)
        moved.removed.push(e.name)
      }
    }
  }
  return {
    ...d,
    gravity,
    // Top-down: things sort by where they stand (the Gameplay kit's sorter); tile layers keep their slots.
    ...(doc.view === 'top' ? { sort2d: 'feet' } : {}),
    entities: d.entities.filter((e) => !replaced.has(e.id)).map((e) => {
      const b = e.components.behaviors as Record<string, Record<string, unknown>> | undefined
      // A pixel-perfect camera draws the map's tiles at their own pixel size (rich: 32 pixels per meter).
      const cam = e.components.camera
      // Keep a framing chosen by hand.
      if (cam?.projection === 'orthographic' && cam.pixelPerfect && (cam.pixelsPerUnit !== tilePixels(doc.look) || isTemplateFraming(cam.orthoSize))) e = { ...e, components: { ...e.components, camera: { ...cam, pixelsPerUnit: tilePixels(doc.look), orthoSize: isTemplateFraming(cam.orthoSize) ? openingSize : cam.orthoSize } } }
      if (b?.PlatformerCharacter || b?.TopDownCharacter) {
        moved.player.push(e.name)
        return { ...e, transform: { ...e.transform, position: [sx, sy, e.transform.position[2]] } }
      }
      const follow = b?.FollowCamera2D
      // A following camera, or the scene's own 2D (orthographic) camera even before anything follows the player.
      if (follow || (e.id === sceneCamera && cam?.projection === 'orthographic')) {
        // Where the camera looks on the first frame of play: the start plus the follow aim, inside the map.
        const at = cameraStart(e, [sx, sy], bounds)
        moved.camera ??= e.id
        const next = { ...e, transform: { ...e.transform, position: [at[0], at[1], e.transform.position[2]] as [number, number, number] } }
        return follow ? { ...next, components: { ...next.components, behaviors: { ...b, FollowCamera2D: { ...follow, ...bounds } } } } : next
      }
      return e
    }),
  }
}

/** Ortho sizes the 2D template and older maps start with: changed to suit the map; anything else was set by hand. */
function isTemplateFraming(size: number): boolean {
  return [5, 5.625, 6, 7, 7.5, 8, 10].includes(Math.round(size * 1000) / 1000)
}

/** The world point (feet) where the player starts: the showcase spot when there is one, else the player start. */
export function startPoint(doc: TilemapDoc, position: readonly [number, number, number]): [number, number] {
  const p = doc.places.find((q) => q.kind === 'player-start')
  if (!p) return [position[0] + doc.size[0] / 2, position[1] - doc.size[1] / 2]
  return [position[0] + p.x + 0.5, position[1] - p.y - (doc.view === 'side' ? 1 : 0.5)]
}

