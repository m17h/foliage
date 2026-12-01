/**
 * Where a joint is, as the editor shows it (the view's handles and lines,
 * the inspector's length): the same rules the running game uses
 * (runtime/physics/joints.ts), read from object matrices. Pure three.js, no
 * DOM, so it is tested.
 */
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { Entity, SceneDoc } from '@shared/scene'
import { jointOf, jointSettings, resolveJointTarget, type JointComponent, type JointPoint, type JointSettings } from '@shared/joint/format'

export interface JointPlace {
  settings: JointSettings
  /** The object it is connected to (resolved, e.g. inside a copy), or null: the world. */
  target: string | null
  /** `to` names an object that is not in the scene. */
  missing: boolean
  /** The joint point on this object (world). */
  anchor: Vector3
  /** The other end (world): the other anchor, a target's origin (ropes and springs), else the same point. */
  other: Vector3
  /** The other end is worked out (no `targetAnchor`). */
  otherAuto: boolean
  /** Hinge or slider axis (world, length 1). */
  axis: Vector3 | null
  /** Rope and spring: the length used when none is set (the distance at the start). */
  startLength: number
}

/** World matrix of a scene object from the document (its parents' transforms included). */
export function docWorldMatrix(doc: SceneDoc, id: string, out = new Matrix4()): Matrix4 | null {
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  let entity: Entity | undefined = byId.get(id)
  if (!entity) return null
  out.identity()
  const local = new Matrix4()
  const q = new Quaternion()
  const euler = new Euler()
  for (let guard = 0; entity && guard < 256; guard++) {
    const { position, rotation, scale } = entity.transform
    euler.set(MathUtils.degToRad(rotation[0]), MathUtils.degToRad(rotation[1]), MathUtils.degToRad(rotation[2]), 'XYZ')
    local.compose(new Vector3(...position), q.setFromEuler(euler), new Vector3(...scale))
    out.premultiply(local)
    entity = entity.parent !== null ? byId.get(entity.parent) : undefined
  }
  return out
}

const point = (p: JointPoint) => new Vector3(p[0], p[1], p[2])

/**
 * A joint's points in the world. `matrixOf` gives an object's world matrix
 * (the view's, or `docWorldMatrix`); `exists` whether an id is in the scene.
 */
export function jointPlace(
  ownerId: string,
  joint: JointComponent,
  mode: '2d' | '3d',
  matrixOf: (id: string) => Matrix4 | null,
  exists: (id: string) => boolean,
): JointPlace | null {
  const owner = matrixOf(ownerId)
  if (!owner) return null
  const settings = jointSettings(joint, mode)
  const flat = mode === '2d'
  const target = settings.to ? resolveJointTarget(ownerId, settings.to, exists) : null
  const missing = !!settings.to && !target
  const anchor = point(settings.anchor).applyMatrix4(owner)
  const targetMatrix = target ? matrixOf(target) : null
  let other: Vector3
  let otherAuto = false
  if (settings.targetAnchor) {
    other = targetMatrix ? point(settings.targetAnchor).applyMatrix4(targetMatrix) : point(settings.targetAnchor)
    if (flat && !targetMatrix) other.z = anchor.z
  } else {
    otherAuto = true
    other = targetMatrix && (settings.kind === 'rope' || settings.kind === 'spring') ? new Vector3().setFromMatrixPosition(targetMatrix) : anchor.clone()
  }
  let axis: Vector3 | null = null
  if (settings.kind === 'hinge' || settings.kind === 'slider') {
    const rotation = new Quaternion()
    owner.decompose(new Vector3(), rotation, new Vector3())
    axis = flat && settings.kind === 'hinge' ? new Vector3(0, 0, 1) : point(settings.axis).applyQuaternion(rotation)
    if (flat) axis.z = settings.kind === 'hinge' ? 1 : 0
    if (axis.lengthSq() < 1e-12) axis.set(1, 0, 0)
    axis.normalize()
  }
  const startLength = flat ? Math.hypot(anchor.x - other.x, anchor.y - other.y) : anchor.distanceTo(other)
  return { settings, target, missing, anchor, other, otherAuto, axis, startLength }
}

/** A joint's place from the scene document alone (the inspector). */
export function jointPlaceInDoc(doc: SceneDoc, id: string): JointPlace | null {
  const entity = doc.entities.find((e) => e.id === id)
  const joint = entity ? jointOf(entity.components as Record<string, unknown>) : null
  if (!entity || !joint) return null
  const ids = new Set(doc.entities.map((e) => e.id))
  return jointPlace(id, joint, doc.mode === '2d' ? '2d' : '3d', (other) => docWorldMatrix(doc, other), (other) => ids.has(other))
}

/**
 * Points of a hinge's limit arc (world): from `min` to `max` degrees around
 * its axis, `radius` from the anchor, starting from the way the object lies
 * from its anchor (its "0").
 */
export function limitArc(anchor: Vector3, axis: Vector3, objectCenter: Vector3, limits: readonly [number, number], radius: number, steps = 32): Vector3[] {
  const reference = objectCenter.clone().sub(anchor)
  reference.addScaledVector(axis, -reference.dot(axis))
  if (reference.lengthSq() < 1e-10) {
    reference.set(1, 0, 0).addScaledVector(axis, -axis.x)
    if (reference.lengthSq() < 1e-10) reference.set(0, 1, 0).addScaledVector(axis, -axis.y)
  }
  reference.normalize().multiplyScalar(radius)
  const out: Vector3[] = [anchor.clone()]
  const q = new Quaternion()
  for (let i = 0; i <= steps; i++) {
    const angle = MathUtils.degToRad(limits[0] + ((limits[1] - limits[0]) * i) / steps)
    out.push(reference.clone().applyQuaternion(q.setFromAxisAngle(axis, angle)).add(anchor))
  }
  out.push(anchor.clone())
  return out
}

/** A dragged world point in an object's own space (rounded), or as a world point without an object. */
export function toLocal(world: Vector3, matrix: Matrix4 | null, flat: boolean, keepZ = 0): JointPoint {
  const p = matrix ? world.clone().applyMatrix4(matrix.clone().invert()) : world.clone()
  const tidy = (v: number) => Math.round(v * 1e4) / 1e4
  return [tidy(p.x), tidy(p.y), flat ? keepZ : tidy(p.z)]
}
