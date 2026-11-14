/** World transforms of scene entities from the document (no viewport needed). */
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { Entity, SceneDoc, Transform, Vec3 } from '@shared/scene'

const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _e = new Euler()

export function localMatrix(t: Transform, out = new Matrix4()): Matrix4 {
  _e.set(MathUtils.degToRad(t.rotation[0]), MathUtils.degToRad(t.rotation[1]), MathUtils.degToRad(t.rotation[2]), 'XYZ')
  return out.compose(_p.set(...t.position), _q.setFromEuler(_e), _s.set(...t.scale))
}

/** World matrix of an entity (parents' transforms applied). */
export function worldMatrix(doc: SceneDoc, id: string, byId?: Map<string, Entity>, out = new Matrix4()): Matrix4 {
  const index = byId ?? new Map(doc.entities.map((e) => [e.id, e]))
  out.identity()
  const chain: Entity[] = []
  for (let e = index.get(id); e; e = e.parent ? index.get(e.parent) : undefined) chain.push(e)
  const m = new Matrix4()
  for (let i = chain.length - 1; i >= 0; i--) out.multiply(localMatrix(chain[i]!.transform, m))
  return out
}

const round = (v: number) => Math.round(v * 1e5) / 1e5

/** The local transform that puts an entity at `world` under a parent with world matrix `parentWorld` (null: the scene root). */
export function localFromWorld(world: Matrix4, parentWorld: Matrix4 | null): Transform {
  const local = parentWorld ? parentWorld.clone().invert().multiply(world) : world.clone()
  local.decompose(_p, _q, _s)
  _e.setFromQuaternion(_q, 'XYZ')
  const deg = (r: number) => round(MathUtils.radToDeg(r))
  return {
    position: [round(_p.x), round(_p.y), round(_p.z)],
    rotation: [deg(_e.x), deg(_e.y), deg(_e.z)] as Vec3,
    scale: [round(_s.x), round(_s.y), round(_s.z)],
  }
}

export function worldPosition(doc: SceneDoc, id: string, byId?: Map<string, Entity>): Vector3 {
  return new Vector3().setFromMatrixPosition(worldMatrix(doc, id, byId))
}
