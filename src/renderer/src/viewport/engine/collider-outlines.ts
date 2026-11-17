/**
 * The editor's "colliders" picture: what physics will have, drawn without a
 * physics world. Each collider component is planned exactly as Play plans
 * it (runtime/physics/colliders.ts: sprite quads for `auto`, the kit's own
 * sizes, model bounds) and outlined; tilemaps add their solid tiles (merged
 * as Play merges them), ramps and one-way strips (runtime/tilemap/runtime.ts).
 * Only what is in view, so huge maps stay cheap.
 */
import { Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three'
import type { BodyComponent, ColliderComponent, Entity, MeshShape, SceneDoc } from '@shared/scene'
import { CHUNK } from '@shared/tilemap/format'
import { chunkShapes } from '@shared/tilemap/query'
import { planCollider, type ModelShape } from '@runtime/physics/colliders'
import { shapeSegments } from '@runtime/physics/shape-outline'
import type { OutlineKind } from '@runtime/render/outline-overlay'
import type { ModelView } from '@runtime/render/models'
import type { SceneSync } from './sceneSync'

export interface EditorOutlineOptions {
  /** Include the tilemaps' collision (default true). */
  tiles?: boolean
  /** World rectangle in view (2D), to outline only the map chunks there. */
  view?: { minX: number; maxX: number; minY: number; maxY: number } | null
  /** Geometry of a mesh shape (torus colliders). */
  geometry(shape: MeshShape): BufferGeometry
}

const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _o = new Vector3()
const _m = new Matrix4()

/** One-way tiles collide on a strip this tall at their top (as in Play). */
const ONE_WAY_STRIP = 0.3

export function editorColliderLines(sync: SceneSync, doc: SceneDoc, options: EditorOutlineOptions): Record<OutlineKind, Float32Array> {
  const out: Record<OutlineKind, number[]> = { solid: [], trigger: [], oneWay: [] }
  const planar = doc.mode === '2d'
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const enabled = (e: Entity): boolean => {
    for (let x: Entity | undefined = e, d = 0; x && d < 64; x = x.parent ? byId.get(x.parent) : undefined, d++) if (!x.enabled) return false
    return true
  }
  sync.root.updateMatrixWorld(true)
  for (const entity of doc.entities) {
    const collider = entity.components.collider as ColliderComponent | undefined
    if (!collider || !enabled(entity) || !sync.isEffectivelyVisible(entity.id)) continue
    const view = sync.views.get(entity.id)
    if (!view) continue
    view.group.matrixWorld.decompose(_p, _q, _s)
    const body = entity.components.body as BodyComponent | undefined
    const spriteView = view.sprite && view.sprite.state === 'ready' ? view.sprite : null
    const sprite = spriteView ? { ...spriteView.layout, get fit() { return spriteView.autoFit() } } : null
    const model = modelShapeOf(view.model)
    const plan = planCollider(collider, entity.components.mesh, { x: Math.abs(_s.x), y: Math.abs(_s.y), z: Math.abs(_s.z) }, body?.kind ?? 'static', options.geometry, sprite, model)
    const local = shapeSegments(plan.shape, planar)
    _o.set(plan.offset[0], plan.offset[1], plan.offset[2]).applyQuaternion(_q).add(_p)
    _m.compose(_o, _q, _s.set(1, 1, 1))
    const kind: OutlineKind = collider.trigger ? 'trigger' : (entity.components.behaviors as Record<string, unknown> | undefined)?.OneWayPlatform ? 'oneWay' : 'solid'
    const target = out[kind]
    for (let i = 0; i + 2 < local.length; i += 3) {
      _p.set(local[i]!, local[i + 1]!, local[i + 2]!).applyMatrix4(_m)
      target.push(_p.x, _p.y, _p.z)
    }
  }
  if (options.tiles !== false) tileLines(sync, doc, options.view ?? null, out)
  return { solid: Float32Array.from(out.solid), trigger: Float32Array.from(out.trigger), oneWay: Float32Array.from(out.oneWay) }
}

/** Model rest bounds for `auto` colliders (a mesh collider's triangles are left out: its bounds are outlined). */
function modelShapeOf(view: ModelView | null): ModelShape | null {
  const template = view?.model
  if (!view || !template || view.state !== 'ready') return null
  const box = view.localBounds()
  const standing = template.skinned ? view.standingBounds() : null
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
    skinned: template.skinned,
    ...(standing ? { standing: { min: [standing.min.x, standing.min.y, standing.min.z], max: [standing.max.x, standing.max.y, standing.max.z] } } : {}),
    triangles: () => ({ vertices: new Float32Array(), indices: new Uint32Array() }),
  }
}

function tileLines(sync: SceneSync, doc: SceneDoc, view: EditorOutlineOptions['view'], out: Record<OutlineKind, number[]>): void {
  for (const id of sync.tilemaps.ids()) {
    const entity = doc.entities.find((e) => e.id === id)
    if (!entity || entity.components.tilemap?.collider === false || !sync.isEffectivelyVisible(id)) continue
    const map = sync.tilemaps.loaded(id)
    const resolver = sync.tilemaps.view(id)?.resolver
    const group = sync.views.get(id)?.group
    if (!map || !resolver || !group) continue
    group.getWorldPosition(_p)
    const ox = _p.x
    const oy = _p.y
    const z = _p.z
    // Chunks in view (cells: x right, y down from the map's top-left corner).
    let cx0 = 0, cy0 = 0, cx1 = map.data.chunksX - 1, cy1 = map.data.chunksY - 1
    if (view) {
      cx0 = Math.max(cx0, Math.floor((view.minX - ox) / CHUNK))
      cx1 = Math.min(cx1, Math.floor((view.maxX - ox) / CHUNK))
      cy0 = Math.max(cy0, Math.floor((oy - view.maxY) / CHUNK))
      cy1 = Math.min(cy1, Math.floor((oy - view.minY) / CHUNK))
    }
    const rectAt = (target: number[], x0: number, y0: number, x1: number, y1: number) => {
      // Cell rectangle to world (y flips).
      const l = ox + x0, r = ox + x1, t = oy - y0, b = oy - y1
      target.push(l, b, z, r, b, z, r, b, z, r, t, z, r, t, z, l, t, z, l, t, z, l, b, z)
    }
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const shapes = chunkShapes(map.doc, map.data, resolver, cx, cy)
        for (const r of shapes.solid) rectAt(out.solid, r.x, r.y, r.x + r.w, r.y + r.h)
        for (const r of shapes.oneWay) rectAt(out.oneWay, r.x, r.y, r.x + r.w, r.y + ONE_WAY_STRIP)
        for (const s of shapes.slopes) {
          const x0 = ox + s.x, x1 = ox + s.x + 1, yb = oy - s.y - 1, yt = oy - s.y
          const pts = s.rises === 'right' ? [x0, yb, x1, yb, x1, yt] : [x0, yb, x1, yb, x0, yt]
          for (let i = 0; i < 3; i++) {
            const j = (i + 1) % 3
            out.solid.push(pts[i * 2]!, pts[i * 2 + 1]!, z, pts[j * 2]!, pts[j * 2 + 1]!, z)
          }
        }
        for (const r of shapes.ladder) rectAt(out.trigger, r.x, r.y, r.x + r.w, r.y + r.h)
        for (const r of shapes.water) rectAt(out.trigger, r.x, r.y, r.x + r.w, r.y + r.h)
        for (const r of shapes.hazard) rectAt(out.trigger, r.x, r.y, r.x + r.w, r.y + r.h)
      }
    }
  }
}
