/**
 * Copies game code already made follow their reusable object when its file
 * changes while playing (by hand on the paused game, or by Claude): each
 * setting that changed in the original is taken by every living copy that
 * still has the original's old value. What a copy was given of its own (its
 * place, health it lost, a color the code set) stays. New copies are made
 * from the new version anyway (objects.ts).
 */
import { MathUtils, Quaternion, Euler, Vector3 } from 'three'
import { diffEntity, readSetting, sameValue, writeSetting } from '@shared/objects/link'
import { EntitySchema, type Entity as SceneEntity, type Vec3 } from '@shared/scene'
import type { EntityImpl, SceneWorld } from './world'

/** An original's parts as copies are made from them, by the id each has in the file. */
export type OriginalParts = ReadonlyMap<string, SceneEntity>

const filled = (entity: SceneEntity): SceneEntity => {
  const parsed = EntitySchema.safeParse(entity)
  return parsed.success ? (parsed.data as SceneEntity) : entity
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(a), Math.abs(b))

/** Takes the changed channels of a part's own transform where the game left them as they were (a copy's root: only its size). */
function followTransform(world: SceneWorld, entity: EntityImpl, was: SceneEntity, now: SceneEntity, root: boolean): void {
  const object = entity.object3D
  const pose: { position?: Vector3; quaternion?: Quaternion; scale?: Vector3 } = {}
  const turn = (v: Vec3) => new Quaternion().setFromEuler(new Euler(...(v.map(MathUtils.degToRad) as Vec3), 'XYZ'))
  const { position, rotation, scale } = was.transform
  const to = now.transform
  if (!sameValue(scale, to.scale)) {
    // A copy made larger or smaller by the code keeps being that much larger or smaller.
    const by = object.scale.toArray().map((s, i) => (scale[i] ? s / scale[i]! : 1))
    if (root ? near(by[0]!, by[1]!) && near(by[1]!, by[2]!) : by.every((b) => near(b, 1))) pose.scale = new Vector3(...(to.scale.map((s, i) => s * by[i]!) as Vec3))
  }
  if (!root && !sameValue(position, to.position) && object.position.toArray().every((p, i) => near(p, position[i]!))) pose.position = new Vector3(...to.position)
  if (!root && !sameValue(rotation, to.rotation) && object.quaternion.angleTo(turn(rotation)) < 1e-3) pose.quaternion = turn(to.rotation)
  if (pose.position || pose.quaternion || pose.scale) world.setTransform(entity, pose, true)
}

/** Every living copy of `file` made while playing takes what changed from `before` to `after`. Returns how many parts changed. */
export function followOriginal(world: SceneWorld, file: string, before: OriginalParts, after: OriginalParts): number {
  const changes = new Map<string, { was: SceneEntity; now: SceneEntity; root: boolean; settings: string[] }>()
  for (const [id, raw] of after) {
    const old = before.get(id)
    if (!old) continue
    const was = filled(old)
    const now = filled(raw)
    const settings = Object.keys(diffEntity(now, was, false))
    if (settings.length) changes.set(id, { was, now, root: raw.parent === null, settings })
  }
  if (!changes.size) return 0
  let count = 0
  for (const entity of [...world.list] as EntityImpl[]) {
    if (entity.destroyed || entity.origin?.template !== file || entity.originalId === null) continue
    const change = changes.get(entity.originalId)
    if (!change) continue
    const { was, now, root, settings } = change
    count++
    if (settings.some((s) => s.startsWith('transform.'))) followTransform(world, entity, was, now, root)
    const live = { ...was, components: entity.components as SceneEntity['components'] }
    let next: SceneEntity = live
    for (const setting of settings) {
      if (setting === 'name' || setting === 'enabled' || setting.startsWith('transform.')) continue
      // A setting the code gave this copy itself stays its own.
      if (sameValue(readSetting(live, setting), readSetting(was, setting))) next = writeSetting(next, setting, readSetting(now, setting))
    }
    const from = live.components as Record<string, unknown>
    const to = next.components as Record<string, unknown>
    const components: Record<string, unknown> = {}
    const previous: Record<string, unknown> = {}
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (from[key] === to[key] || sameValue(from[key], to[key])) continue
      components[key] = to[key] ?? null
      previous[key] = from[key]
    }
    if (Object.keys(components).length) world.setComponents(entity, components, JSON.parse(JSON.stringify(previous)) as Record<string, unknown>)
  }
  return count
}
