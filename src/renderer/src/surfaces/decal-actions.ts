/**
 * Making decals by hand: Add > Decal puts one on the surface in the middle
 * of the view (aligned to it), and an image dropped on a surface with Shift
 * held becomes a decal there. One undo step each; the new decal is selected.
 */
import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import { DecalComponentSchema, DECAL_INFO, NEW_DECAL_SCALE, builtinDecalName } from '@shared/surface/decal'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { Vec3 } from '@shared/scene'
import { sceneStore } from '@/store/scene'
import { worldViewport } from '@/world/viewport-tools'

const UP = new Vector3(0, 1, 0)

/** Rotation (XYZ degrees) that turns a decal's down axis into a surface (its +Y along the surface normal). */
export function decalRotation(normal: Vec3): Vec3 {
  const n = new Vector3(normal[0], normal[1], normal[2]).normalize()
  const q = new Quaternion().setFromUnitVectors(UP, n.lengthSq() > 0 ? n : UP)
  const e = new Euler().setFromQuaternion(q, 'XYZ')
  const round = (v: number) => Math.round(MathUtils.radToDeg(v) * 100) / 100
  return [round(e.x), round(e.y), round(e.z)]
}

function nameFor(image: string): string {
  const builtin = builtinDecalName(image)
  if (builtin) return DECAL_INFO[builtin].label
  const base = image.slice(image.lastIndexOf('/') + 1).replace(/\.[a-z0-9]+$/i, '')
  return base ? `${base.charAt(0).toUpperCase()}${base.slice(1)} decal` : 'Decal'
}

/** Adds a decal on the surface at a viewport point (default: the middle of the view). Returns its id. */
export function addDecal(options: { image?: string; material?: string; at?: { x: number; y: number }; place?: { position: Vec3; normal: Vec3 }; size?: number } = {}): string | null {
  const store = sceneStore.getState()
  if (!store.doc || store.doc.mode === '2d') return null
  // `place`: a point of the world and its surface's direction (a drop on the paused game).
  const place = options.place ?? worldViewport()?.placePoint(options.at) ?? { position: [0, 0, 0] as Vec3, normal: [0, 1, 0] as Vec3 }
  const image = options.image ?? 'builtin:puddle'
  const builtin = builtinDecalName(image)
  const [width, length] = options.size ? [options.size, options.size] : ((builtin ? DECAL_INFO[builtin].size : undefined) ?? [NEW_DECAL_SCALE[0], NEW_DECAL_SCALE[2]])
  const entity = createEntity('empty', {
    name: nameFor(image),
    transform: { position: place.position, rotation: decalRotation(place.normal), scale: [width, NEW_DECAL_SCALE[1], length] },
    components: { decal: DecalComponentSchema.parse({ image, ...(options.material ? { material: options.material } : {}) }) },
  })
  store.commit(`Add ${entity.name.toLowerCase()}`, (doc) => addEntity(doc, entity))
  sceneStore.getState().select(entity.id, 'replace')
  return entity.id
}
