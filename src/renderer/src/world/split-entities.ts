/**
 * An object's model taken apart into objects (pure, unit tested): the object
 * stays (its id, name, place, code and children), and every part of the
 * model becomes an object inside it that shows only that part of the same
 * file, exactly where it was, with its collision and material settings.
 */
import { ModelComponentSchema, type ColliderComponent, type Components, type Entity, type ModelComponent, type Vec3 } from '@shared/scene'
import type { SurfaceComponent } from '@shared/surface/component'
import { generateEntityId, uniqueName } from '@shared/scene-ops'
import { fitBounds, fitPoint, modelFit, type BoundsLike } from '@runtime/render/models/fit'

export interface SplitPart {
  key: string
  name: string
  bounds: BoundsLike
  children: SplitPart[]
}

const round = (v: number) => Math.round(v * 1e5) / 1e5 || 0
const vec = (v: readonly number[]): Vec3 => [round(v[0]!), round(v[1]!), round(v[2]!)]

/** `bounds`: of what the object shows now, in the file's coordinates. `file`: the parts' file. Returns the object first, then its new children. */
export function splitEntities(entity: Entity, parts: readonly SplitPart[], bounds: BoundsLike, file: string, makeId: () => string = generateEntityId, taken: readonly string[] = []): Entity[] {
  // Settings the scene leaves out have their usual values, as in the view.
  const model = ModelComponentSchema.parse(entity.components.model)
  const { collider, body } = entity.components
  const surface = entity.components.surface as SurfaceComponent | undefined
  const fit = modelFit(bounds, model.height, model.anchor)
  // A thing that moves, or that notices what touches it, stays one body: one box around all of it.
  const whole = !!collider && (collider.trigger || (!!body && body.kind !== 'static'))
  // A shape sized by hand is not about the model's parts: it stays as it is.
  const follows = !!collider && (collider.shape === 'auto' || collider.shape === 'mesh')
  const perPiece = follows && !whole

  const kept: Record<string, unknown> = { ...entity.components }
  delete kept.model
  delete kept.surface
  if (perPiece) {
    delete kept.collider
    delete kept.body
  } else if (follows) {
    const box = fitBounds(fit, bounds)
    const size = vec(box.max.map((v, k) => Math.max(0.001, v - box.min[k]!)))
    kept.collider = { ...collider, shape: 'box', size, offset: vec(box.min.map((v, k) => (v + box.max[k]!) / 2)) } satisfies ColliderComponent
  }

  const out: Entity[] = [{ ...entity, components: kept as Components }]
  const place = (list: readonly SplitPart[], parent: string, origin: Vec3, names: string[]) => {
    for (const part of list) {
      const b = part.bounds
      const at = fitPoint(fit, (b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2)
      const id = makeId()
      const name = uniqueName(part.name, names)
      names.push(name)
      const group = part.children.length > 0
      const scale = Math.round(fit.scale * 1e6) / 1e6
      const shown: ModelComponent = { ...model, file, part: part.key, height: 0, anchor: 'bottom', animation: '' }
      out.push({
        id,
        name,
        parent,
        enabled: true,
        transform: { position: vec(at.map((v, k) => v - origin[k]!)), rotation: [0, 0, 0], scale: group ? [1, 1, 1] : [scale, scale, scale] },
        components: group
          ? {}
          : ({
              model: shown,
              ...(surface ? { surface } : {}),
              ...(perPiece ? { collider: { ...collider, offset: [0, 0, 0] }, ...(body ? { body } : {}) } : {}),
            } as Components),
      })
      if (group) place(part.children, id, at, [])
    }
  }
  place(parts, entity.id, [0, 0, 0], [...taken])
  return out
}
