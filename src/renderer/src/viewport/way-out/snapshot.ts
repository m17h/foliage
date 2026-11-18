/**
 * The scene's collision as Play will have it, read from the editor's own
 * views (no physics world here): each solid collider planned exactly as Play
 * plans it (runtime/physics/colliders.ts, with models' rest bounds and
 * triangles), at its world pose; terrains as their ground's triangles; and
 * the 3D player. The way-out worker builds a Rapier world from it.
 *
 * Left out, as the walk leaves them out in Play: triggers, things physics
 * pushes around (dynamic bodies), characters and other walkers, anything
 * switched off. Null when there is nothing to ask: a 2D scene, no gravity,
 * no 3D player; 'loading' while models load.
 */
import { Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three'
import type { BodyComponent, ColliderComponent, Entity, MeshShape, SceneDoc } from '@shared/scene'
import { GROUND_WALKERS, ownerOf } from '@shared/placement'
import { planCollider, type ModelShape, type ShapeDesc } from '@runtime/physics/colliders'
import { fitPoint } from '@runtime/render/models'
import type { ModelView } from '@runtime/render/models'
import type { TerrainData } from '@shared/terrain/data'
import type { SceneSync } from '../engine/sceneSync'
import type { Vec3, WayPlayer, WayScene, WaySolid, WayTerrain } from './protocol'

const PLAYERS = ['ThirdPersonCharacter', 'FirstPersonCharacter'] as const
/** Terrain triangles per side at most (the walk's cells are half a meter and up). */
const TERRAIN_SIDE = 256

const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _o = new Vector3()
const _v = new Vector3()

const behaviorsOf = (e: Entity) => (e.components.behaviors ?? {}) as Record<string, Record<string, unknown>>

/** A model's rest pose for `auto` and `mesh` colliders, as Play reads it (runtime/world.ts modelShape). */
function modelShapeOf(view: ModelView | null): ModelShape | null {
  const template = view?.model
  if (!view || !template || view.state !== 'ready') return null
  const box = view.localBounds()
  const fit = view.fit
  const standing = template.skinned ? view.standingBounds() : null
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
    skinned: template.skinned,
    ...(standing ? { standing: { min: [standing.min.x, standing.min.y, standing.min.z], max: [standing.max.x, standing.max.y, standing.max.z] } } : {}),
    triangles: () => {
      const source = template.collisionTriangles()
      const vertices = new Float32Array(source.vertices.length)
      for (let i = 0; i < vertices.length; i += 3) vertices.set(fitPoint(fit, source.vertices[i]!, source.vertices[i + 1]!, source.vertices[i + 2]!), i)
      return { vertices, indices: source.indices }
    },
  }
}

/** Radius of a planned shape around its middle (a box: half its narrower side). */
function radiusOf(shape: ShapeDesc): number {
  switch (shape.kind) {
    case 'ball':
    case 'capsule':
    case 'cylinder':
    case 'cone':
      return shape.radius
    case 'cuboid':
      return Math.min(shape.hx, shape.hz)
    case 'roundCuboid':
      return Math.min(shape.hx, shape.hz) + shape.radius
    default:
      return 0.3
  }
}

/** The world top (y) of a planned shape at a pose. */
function topOf(shape: ShapeDesc, position: Vector3, rotation: Quaternion): number {
  const points: [number, number, number][] = []
  const corners = (x: number, y: number, z: number) => {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) points.push([sx * x, sy * y, sz * z])
  }
  switch (shape.kind) {
    case 'cuboid':
      corners(shape.hx, shape.hy, shape.hz)
      break
    case 'roundCuboid':
      corners(shape.hx + shape.radius, shape.hy + shape.radius, shape.hz + shape.radius)
      break
    case 'ball':
      corners(shape.radius, shape.radius, shape.radius)
      break
    case 'capsule':
      corners(shape.radius, shape.halfHeight + shape.radius, shape.radius)
      break
    case 'cylinder':
    case 'cone':
      corners(shape.radius, shape.halfHeight, shape.radius)
      break
    case 'hull':
      for (let i = 0; i + 2 < shape.points.length; i += 3) points.push([shape.points[i]!, shape.points[i + 1]!, shape.points[i + 2]!])
      break
    case 'trimesh':
      for (let i = 0; i + 2 < shape.vertices.length; i += 3) points.push([shape.vertices[i]!, shape.vertices[i + 1]!, shape.vertices[i + 2]!])
      break
  }
  let top = -Infinity
  for (const [x, y, z] of points) top = Math.max(top, _v.set(x, y, z).applyQuaternion(rotation).add(position).y)
  return Number.isFinite(top) ? top : Number.NaN
}

const dataIds = new WeakMap<TerrainData, number>()
let nextDataId = 1

/** A terrain's ground as world triangles (at most TERRAIN_SIDE per side). */
function terrainTriangles(data: TerrainData, matrix: Matrix4): { positions: Float32Array; indices: Uint32Array } {
  const step = Math.max(1, Math.ceil(data.n / TERRAIN_SIDE))
  const n = Math.ceil(data.n / step)
  const positions = new Float32Array(n * n * 3)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = Math.min(data.half, -data.half + i * step * data.cell)
      const z = Math.min(data.half, -data.half + j * step * data.cell)
      _v.set(x, data.heightAt(x, z), z).applyMatrix4(matrix)
      positions.set([_v.x, _v.y, _v.z], (j * n + i) * 3)
    }
  }
  const indices = new Uint32Array((n - 1) * (n - 1) * 6)
  let k = 0
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1
      indices.set([a, c, b, b, c, d], k)
      k += 6
    }
  }
  return { positions, indices }
}

export function wayOutScene(sync: SceneSync, doc: SceneDoc, geometry: (shape: MeshShape) => BufferGeometry): WayScene | 'loading' | null {
  if (doc.mode !== '3d' || !(Math.hypot(...doc.gravity) > 1e-6)) return null
  if (sync.spritesLoading()) return 'loading'
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const on = (e: Entity): boolean => {
    for (let x: Entity | undefined = e, d = 0; x && d < 64; x = x.parent ? byId.get(x.parent) : undefined, d++) if (!x.enabled) return false
    return true
  }
  const playerEntity = doc.entities.find((e) => on(e) && PLAYERS.some((b) => behaviorsOf(e)[b]))
  if (!playerEntity) return null
  sync.root.updateMatrixWorld(true)
  const owner = ownerOf(doc)

  const plan = (entity: Entity) => {
    const collider = entity.components.collider as ColliderComponent | undefined
    const view = sync.views.get(entity.id)
    if (!collider || !view) return null
    view.group.matrixWorld.decompose(_p, _q, _s)
    const body = entity.components.body as BodyComponent | undefined
    const planned = planCollider(collider, entity.components.mesh, { x: Math.abs(_s.x), y: Math.abs(_s.y), z: Math.abs(_s.z) }, body?.kind ?? 'static', geometry, null, modelShapeOf(view.model))
    const position = _o.set(planned.offset[0], planned.offset[1], planned.offset[2]).applyQuaternion(_q).add(_p).clone()
    return { shape: planned.shape, position, rotation: _q.clone(), origin: _p.clone() }
  }

  const playerPlan = plan(playerEntity)
  if (!playerPlan) return null
  const behavior = PLAYERS.find((b) => behaviorsOf(playerEntity)[b])!
  const player: WayPlayer = {
    id: playerEntity.id,
    name: playerEntity.name,
    at: [playerPlan.origin.x, playerPlan.origin.y, playerPlan.origin.z],
    behavior,
    params: behaviorsOf(playerEntity)[behavior] ?? {},
    radius: Math.min(1.5, Math.max(0.1, radiusOf(playerPlan.shape))),
  }

  const solids: WaySolid[] = []
  const tops = new Map<string, number>()
  for (const e of doc.entities) {
    const c = e.components
    if (e.id === playerEntity.id || !c.collider || c.collider.trigger || !on(e)) continue
    if ((c.body as BodyComponent | undefined)?.kind === 'dynamic') continue
    if (Object.keys(behaviorsOf(e)).some((b) => GROUND_WALKERS.has(b))) continue
    const planned = plan(e)
    if (!planned) continue
    const who = owner(e.id)
    const top = topOf(planned.shape, planned.position, planned.rotation)
    if (Number.isFinite(top)) tops.set(who.id, Math.max(tops.get(who.id) ?? -Infinity, top))
    const p = planned.position
    const q = planned.rotation
    solids.push({ id: who.id, name: who.name, entity: e.id, shape: planned.shape, position: [p.x, p.y, p.z] as Vec3, rotation: [q.x, q.y, q.z, q.w], top })
  }
  for (const s of solids) s.top = tops.get(s.id) ?? s.top

  const terrains: WayTerrain[] = []
  for (const id of sync.terrains.ids()) {
    const entity = byId.get(id)
    const view = sync.terrains.view(id)
    const data = view?.terrainData
    if (!entity || !view || !data || !on(entity)) continue
    view.object.updateWorldMatrix(true, false)
    let uid = dataIds.get(data)
    if (!uid) dataIds.set(data, (uid = nextDataId++))
    const m = view.object.matrixWorld.elements
    const key = `${id}:${uid}:${data.version}:${Array.from(m, (v) => Math.round(v * 1000)).join(',')}`
    const { positions, indices } = terrainTriangles(data, view.object.matrixWorld)
    terrains.push({ key, id, name: entity.name, positions, indices })
  }
  return { solids, terrains, player }
}
