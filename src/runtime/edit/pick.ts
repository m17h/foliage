/**
 * What is under a point of the paused game: a ray from the camera the game
 * draws with, against what is visible of the running world, front to back.
 * The click rules are the editor viewport's (pick-math.ts): sprites only
 * where their image shows, the one drawn on top at equal depth. Terrain is
 * hit through its own height data; 2D objects where their layer draws them
 * (parallax), never on hidden or locked layers. Hidden, see-through,
 * destroyed and locked objects are passed over.
 */
import { Box3, Raycaster, Vector2, Vector3, type Intersection, type Material, type Mesh, type Object3D } from 'three'
import type { BackdropWhy, PickHit, SpawnOrigin } from '@shared/play'
import type { Vec3 } from '@shared/scene'
import type { Layer2D } from '@shared/layers2d/format'
import { isSceneryLayer, looksLikePlayer } from '@shared/layers2d/scenery'
import type { Flat2DRenderer } from '../render/layers2d/compositor'
import { layerPickTest, shiftToDrawn } from '../render/layers2d/shift'
import type { AnyCamera } from '../edit-link'
import type { EntityImpl, SceneWorld } from '../world'
import { compareHits, hitEntityId, visibleHit } from './pick-math'
import { boundsOf, poseOf } from './pose'

/** An object found under the point. */
export interface WorldHit {
  entity: EntityImpl
  /** Distance along the ray (world units). */
  distance: number
  point: Vector3
  normal: Vector3 | null
  /** A backdrop (`isBackdrop`), when asked for (`PickWorldOptions.backdrops`). */
  backdrop?: boolean
  /** Why it is one (`backdropWhy`). */
  backdropWhy?: BackdropWhy
}

export interface PickWorldOptions {
  /** Most objects (front to back). */
  max: number
  /** Objects never picked (with what hangs from them); objects whose `locked` component is true are skipped too. */
  locked?: ReadonlySet<string>
  /** The 2D layers' compositor (parallax, hidden and locked layers), when the scene has layers. */
  flat2d?: Flat2DRenderer | null
  /** Tell which hits are backdrops (`isBackdrop`). */
  backdrops?: boolean
}

const raycaster = new Raycaster()
const _ndc = new Vector2()
const _normal = new Vector3()

/** Objects under a point given in normalized device coordinates (-1..1, y up), front to back, one hit each. */
export function pickWorld(world: SceneWorld, camera: AnyCamera, ndcX: number, ndcY: number, options: PickWorldOptions): WorldHit[] {
  const max = Math.max(1, Math.floor(options.max))
  camera.updateMatrixWorld()
  raycaster.setFromCamera(_ndc.set(ndcX, ndcY), camera)
  raycaster.near = 0
  raycaster.far = Infinity
  raycaster.camera = camera
  const flat2d = options.flat2d?.active ? options.flat2d : null
  const layerOk = flat2d ? layerPickTest(flat2d.layers) : null
  const terrains = new Set<Object3D>()
  for (const e of world.terrainEntities) if (e.terrain) terrains.add(e.terrain.object)
  const meshes = visibleMeshes(world.root, terrains, layerOk)

  // 2D layers: hits where objects are drawn (their layer's parallax moves them).
  const unshift = shiftToDrawn(world.root, camera, flat2d)
  const out: WorldHit[] = []
  try {
    const raw: Intersection[] = raycaster.intersectObjects(meshes, false)
    raw.sort(compareHits)

    const found: WorldHit[] = []
    for (const hit of raw) {
      if (!visibleHit(hit)) continue
      const entity = entityOf(world, hit.object)
      if (!entity) continue
      const normal = hit.face ? _normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).clone() : null
      found.push({ entity, distance: hit.distance, point: hit.point.clone(), normal })
    }
    // The ground of terrains, from their height data (their drawn tiles are shaped on the GPU).
    const ray = raycaster.ray.clone()
    for (const e of world.terrainEntities) {
      if (!e.terrain || !e.active || !shown(e.object3D)) continue
      const hit = e.terrain.raycast(ray.origin, ray.direction)
      if (hit) found.push({ entity: e, distance: hit.distance, point: hit.point.clone(), normal: hit.normal.clone() })
    }
    found.sort((a, b) => a.distance - b.distance)

    const seen = new Set<string>()
    for (const hit of found) {
      if (seen.has(hit.entity.id) || isLocked(hit.entity, options.locked)) continue
      seen.add(hit.entity.id)
      out.push(hit)
      if (out.length >= max) break
    }
    // Where they are drawn (still shifted by their layer): how much of the view they cover.
    if (options.backdrops) {
      const layers = flat2d?.layers ?? null
      const player = layers?.length ? playerLayerOf(world) : null
      for (const hit of out) {
        const why = backdropWhy(hit.entity, camera, layers, player)
        hit.backdrop = why !== null
        if (why) hit.backdropWhy = why
      }
    }
  } finally {
    unshift()
  }
  return out
}

/** How much of the view (0..1) an object must cover for a click to go through it, when it says nothing itself. */
export const BACKDROP_COVER = 0.6
const COVER_SAMPLES = 7
const coverRay = new Raycaster()
const _coverBox = new Box3()

/**
 * Why something is a backdrop (the editor says it with one click to change it): `marked` its
 * `backdrop` component (or one of what it hangs from); `ground` a terrain or tile map; `layer` a 2D
 * scenery layer (background, parallax, foreground); `behind` another 2D layer than the player's;
 * `cover` its bounds cover most of the view.
 */
export type { BackdropWhy } from '@shared/play'

/**
 * A backdrop: the sky, the ground, a background layer. A plain click in the paused game goes through
 * it (Alt+click selects it), so one stray click never picks up the whole floor. Strongest signal
 * first: its `backdrop` component (or one of what it hangs from) says so, and `backdrop: false` says
 * it is not (the person's "Make it clickable"); then what it is (a terrain or tile map is the
 * ground); then where a 2D scene draws it (a scenery layer, or another layer than the player's); only
 * then whether its bounds cover most of the view. Null: not a backdrop.
 */
export function backdropWhy(entity: EntityImpl, camera: AnyCamera, layers?: readonly Layer2D[] | null, playerLayer?: string | null): BackdropWhy | null {
  const own = entity.components.backdrop
  if (own === false) return null
  for (let e: EntityImpl | null = entity; e; e = e.parentEntity) if (e.components.backdrop === true) return 'marked'
  if (entity.components.terrain || entity.components.tilemap) return 'ground'
  if (layers?.length) {
    const id = entity.layer
    if (isSceneryLayer(layers.find((l) => l.id === id))) return 'layer'
    if (playerLayer && playerLayer !== id && layers.some((l) => l.id === playerLayer) && layers.some((l) => l.id === id)) return 'behind'
  }
  return coverOf(entity, camera) >= BACKDROP_COVER ? 'cover' : null
}

/** Whether an object is a backdrop (`backdropWhy`). */
export function isBackdrop(entity: EntityImpl, camera: AnyCamera, layers?: readonly Layer2D[] | null, playerLayer?: string | null): boolean {
  return backdropWhy(entity, camera, layers, playerLayer) !== null
}

/** The 2D layer the player is on (a player behavior, or an object called or tagged Player), or null. */
export function playerLayerOf(world: SceneWorld): string | null {
  for (const entity of world.list) {
    if (entity.destroyed || entity.origin !== null) continue
    if (looksLikePlayer(entity.name, entity.instances.map((i) => i.name), entity.tags)) return entity.layer
  }
  return null
}

/** The share of the view (0..1) its world bounds cover, sampled on a grid of rays from the camera. */
export function coverOf(entity: EntityImpl, camera: AnyCamera): number {
  const bounds = boundsOf(entity.object3D)
  if (!bounds) return 0
  _coverBox.min.set(...bounds.min)
  _coverBox.max.set(...bounds.max)
  // Flat things (a ground plane, a sprite) still have a little depth to be hit.
  _coverBox.expandByScalar(1e-3)
  let hits = 0
  for (let i = 0; i < COVER_SAMPLES; i++) {
    for (let j = 0; j < COVER_SAMPLES; j++) {
      const x = ((i + 0.5) / COVER_SAMPLES) * 2 - 1
      const y = ((j + 0.5) / COVER_SAMPLES) * 2 - 1
      coverRay.setFromCamera(_ndc.set(x, y), camera)
      if (coverRay.ray.intersectsBox(_coverBox)) hits++
    }
  }
  return hits / (COVER_SAMPLES * COVER_SAMPLES)
}

/** Visible meshes under the world's root, leaving out particles, weather and the drawn tiles of terrains. */
function visibleMeshes(root: Object3D, skip: ReadonlySet<Object3D>, layerOk: ((object: Object3D) => boolean) | null): Mesh[] {
  const out: Mesh[] = []
  const visit = (o: Object3D) => {
    if (!o.visible || skip.has(o) || o.userData.effectPart || o.userData.weatherPart) return
    const mesh = o as Mesh
    if (mesh.isMesh && !seeThrough(mesh.material) && (!layerOk || layerOk(mesh))) out.push(mesh)
    for (const child of o.children) visit(child)
  }
  visit(root)
  return out
}

/** A material nothing of shows (hidden, or faded out). */
function seeThrough(material: Material | Material[]): boolean {
  const gone = (m: Material) => !m.visible || (m.transparent && m.opacity < 0.02)
  return Array.isArray(material) ? material.length > 0 && material.every(gone) : gone(material)
}

/** Every ancestor visible. */
function shown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}

/** The live object a hit part belongs to (null: destroyed, or not an object of the game). */
function entityOf(world: SceneWorld, object: Object3D): EntityImpl | null {
  const id = hitEntityId(object)
  const entity = id ? world.getEntity(id) : null
  return entity && !entity.destroyed && entity.active ? entity : null
}

/** Locked by the editor, or by its own `locked` component, itself or something it hangs from. */
export function isLocked(entity: EntityImpl, locked: ReadonlySet<string> | undefined): boolean {
  for (let e: EntityImpl | null = entity; e; e = e.parentEntity) {
    if (locked?.has(e.id) || e.components.locked === true) return true
  }
  return false
}

/** What an object is, in plain words (the hover pill: "Crate · Shape"). */
export function kindOf(entity: EntityImpl): string {
  if (entity.terrain) return 'Terrain'
  if (entity.tilemap) return 'Tile map'
  if (entity.model) return 'Model'
  if (entity.sprite) return 'Sprite'
  if (entity.mesh) return 'Shape'
  if (entity.light) return 'Light'
  if (entity.camera) return 'Camera'
  if (entity.effect) return 'Effect'
  if (entity.components.sound) return 'Sound'
  return 'Object'
}

/** Its id, then the ids of what it hangs from up to the top level. */
export function chainOf(entity: EntityImpl): string[] {
  const out: string[] = []
  for (let e: EntityImpl | null = entity; e && out.length < 64; e = e.parentEntity) out.push(e.id)
  return out
}

const round = (n: number) => Math.round(n * 1e5) / 1e5
const vec = (v: Vector3): Vec3 => [round(v.x), round(v.y), round(v.z)]

/** A hit as the editor gets it. `sceneParent`: the scene file's parent of the object, when known. */
export function pickHitOf(hit: WorldHit, world: SceneWorld, sceneParent?: string | null): PickHit {
  const entity = hit.entity
  const out: PickHit = {
    id: entity.id,
    name: entity.name,
    chain: chainOf(entity),
    behaviors: entity.instances.filter((i) => i.live).map((i) => i.name),
    kind: kindOf(entity),
    inScene: entity.origin === null,
    point: vec(hit.point),
    normal: hit.normal ? vec(hit.normal.normalize()) : null,
    pose: poseOf(entity, world, sceneParent),
  }
  if (entity.origin) out.madeBy = originOf(entity.origin)
  if (hit.backdrop) out.backdrop = true
  if (hit.backdropWhy) out.backdropWhy = hit.backdropWhy
  return out
}

/** An origin as the editor gets it (the stack capped). */
function originOf(origin: SpawnOrigin): SpawnOrigin {
  return origin.stack && origin.stack.length > 4000 ? { ...origin, stack: origin.stack.slice(0, 4000) } : { ...origin }
}
