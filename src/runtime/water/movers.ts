/** The game's moving objects as 2D water sees them (./system.ts): bodies that are not static, and characters. */
import { Box3, Vector3, type Mesh } from 'three'
import type { EntityImpl } from '../world'
import type { WaterMover } from './system'

const _p = new Vector3()
const _s = new Vector3()
const _box = new Box3()
const _part = new Box3()

export function* waterMovers(entities: readonly EntityImpl[]): Generator<WaterMover> {
  for (const entity of entities) {
    const body = entity.body
    if (!body || entity.destroyed || !entity.object3D.visible) continue
    if (body.kind === 'static' && !body.character) continue
    if (body.collider?.trigger) continue
    const object = entity.object3D
    object.getWorldPosition(_p)
    let halfWidth = 0.4
    let halfHeight = 0.5
    let cy = _p.y
    const collider = body.collider?.component
    if (collider && collider.shape !== 'auto' && collider.shape !== 'mesh') {
      object.getWorldScale(_s)
      halfWidth = Math.abs(collider.size[0] * _s.x) / 2
      halfHeight = Math.abs(collider.size[1] * _s.y) / 2
      cy = _p.y + collider.offset[1] * _s.y
    } else {
      const sprite = entity.sprite?.object as Mesh | undefined
      const geometry = sprite?.geometry
      if (sprite && geometry) {
        if (!geometry.boundingBox) geometry.computeBoundingBox()
        _box.copy(geometry.boundingBox ?? _part.makeEmpty()).applyMatrix4(sprite.matrixWorld)
        if (!_box.isEmpty()) {
          halfWidth = (_box.max.x - _box.min.x) / 2
          halfHeight = (_box.max.y - _box.min.y) / 2
          cy = (_box.max.y + _box.min.y) / 2
        }
      }
    }
    yield { id: entity.id, x: _p.x, y: cy, z: _p.z, halfWidth: Math.max(0.05, halfWidth), halfHeight: Math.max(0.05, halfHeight) }
  }
}
