/**
 * Where an object is in the running game (`EntityPose`), for the editor's
 * handles over the paused game and "Start here": its local and world pose,
 * what it hangs from (and the scene file's parent when the game moved it
 * under another one), and the bounds of what it shows.
 */
import { Box3, Euler, MathUtils, Matrix4, Quaternion, Vector3, type BufferGeometry, type Mesh, type Object3D } from 'three'
import type { EntityPose, Mat4, Quat } from '@shared/play'
import type { Vec3 } from '@shared/scene'
import type { EntityImpl, SceneWorld } from '../world'

const IDENTITY: Mat4 = new Matrix4().toArray()
const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _e = new Euler()
const _box = new Box3()

/** Rounded so messages stay short (a millionth of a meter or degree). */
const r = (n: number) => (Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : 0)
const vec = (v: Vector3): Vec3 => [r(v.x), r(v.y), r(v.z)]
const quat = (q: Quaternion): Quat => [r(q.x), r(q.y), r(q.z), r(q.w)]
const mat = (m: Matrix4): Mat4 => m.elements.map((n) => (Number.isFinite(n) ? n : 0))

/** Degrees, XYZ order, from a quaternion (the scene format's rotation). */
export function degreesOf(q: Quaternion): Vec3 {
  _e.setFromQuaternion(q, 'XYZ')
  return [r(MathUtils.radToDeg(_e.x)), r(MathUtils.radToDeg(_e.y)), r(MathUtils.radToDeg(_e.z))]
}

/**
 * The pose of an object in the game. `sceneParent`: the parent the scene file gives it (undefined:
 * unknown); when the game hangs it from something else, the pose says so and where that parent is.
 */
export function poseOf(entity: EntityImpl, world: SceneWorld, sceneParent?: string | null): EntityPose {
  const object = entity.object3D
  object.updateWorldMatrix(true, false)
  object.matrixWorld.decompose(_p, _q, _s)
  const parentId = entity.parentEntity && !entity.parentEntity.destroyed ? entity.parentEntity.id : null
  const parentObject = object.parent
  const pose: EntityPose = {
    local: { position: vec(object.position), rotation: degreesOf(object.quaternion), scale: vec(object.scale) },
    world: { position: vec(_p), quaternion: quat(_q), scale: vec(_s) },
    parent: parentId,
    parentWorld: parentObject && !parentObject.userData.identityRoot ? mat(parentObject.matrixWorld) : [...IDENTITY],
    bounds: boundsOf(object),
  }
  if (sceneParent !== undefined && sceneParent !== parentId) {
    pose.sceneParent = sceneParent
    if (sceneParent === null) pose.sceneParentWorld = [...IDENTITY]
    else {
      const holder = world.getEntity(sceneParent)
      if (holder && !holder.destroyed) {
        holder.object3D.updateWorldMatrix(true, false)
        pose.sceneParentWorld = mat(holder.object3D.matrixWorld)
      }
    }
  }
  return pose
}

/** World bounds of the visible meshes of an object and what hangs from it (particles left out), or null. */
export function boundsOf(object: Object3D): EntityPose['bounds'] {
  const box = new Box3()
  const visit = (o: Object3D) => {
    if (!o.visible || o.userData.effectPart) return
    const mesh = o as Mesh<BufferGeometry>
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const local = mesh.geometry.boundingBox
      if (local && !local.isEmpty()) box.union(_box.copy(local).applyMatrix4(mesh.matrixWorld))
    }
    for (const child of o.children) visit(child)
  }
  visit(object)
  if (box.isEmpty()) return null
  const min = vec(box.min)
  const max = vec(box.max)
  return [...min, ...max].every(Number.isFinite) ? { min, max } : null
}
