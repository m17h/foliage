import { Box3, Matrix4, Vector3, type Camera } from 'three'
import { CAPTURE_SUBJECT_LIMIT, type CaptureSubject } from '@shared/play'
import type { EntityImpl } from './world'

/**
 * Approximate centers and heights in the last drawn view, only when taking
 * a picture. Use the transformed sprite quad (its origin may be at its feet)
 * or the model's fitted box. No skinning, pixel readback or extra render.
 */
export function projectSubjects(entities: Iterable<EntityImpl>, camera: Camera): CaptureSubject[] {
  const result: CaptureSubject[] = []
  const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const transform = new Matrix4()
  const box = new Box3()
  const center = new Vector3()
  for (const e of entities) {
    if (!e.active || !e.object3D.visible || (!e.sprite && !e.model)) continue
    const kind = subjectKind(e)
    if (!kind || (result.length >= CAPTURE_SUBJECT_LIMIT && kind !== 'player')) continue
    if (e.sprite && e.sprite.object.visible && e.sprite.opacity > 0.2) {
      box.min.set(-0.5, -0.5, 0)
      box.max.set(0.5, 0.5, 0)
      transform.multiplyMatrices(view, e.sprite.object.matrixWorld)
    } else if (e.model?.object?.visible && e.model.opacity > 0.2) {
      e.model.view.localBounds(box)
      transform.multiplyMatrices(view, e.object3D.matrixWorld)
    } else continue
    box.applyMatrix4(transform).getCenter(center)
    const height = (box.max.y - box.min.y) / 2
    if (!(height > 0 && height <= 1 && Math.abs(center.x) <= 1 && Math.abs(center.y) <= 1 && Math.abs(center.z) <= 1)) continue
    const point = { kind, x: (center.x + 1) / 2, y: (1 - center.y) / 2, height } as const
    if (kind === 'player') {
      result.unshift(point)
      if (result.length > CAPTURE_SUBJECT_LIMIT) result.pop()
    } else result.push(point)
  }
  return result
}

function subjectKind(e: EntityImpl): CaptureSubject['kind'] | null {
  if (e.hasTag('player')) return 'player'
  if (e.hasTag('enemy')) return 'enemy'
  if (e.hasTag('hazard')) return 'hazard'
  for (const b of e.instances) {
    if (!b.live) continue
    if (b.name === 'Enemy') return 'enemy'
    if (b.name === 'Hazard') return 'hazard'
    if (/^(TopDown|Platformer|ThirdPerson)Character$/.test(b.name)) return 'player'
  }
  return null
}
