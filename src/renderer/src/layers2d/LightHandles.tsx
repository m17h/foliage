/**
 * Direct handles for a selected light in a 2D scene with layers, drawn over
 * the viewport where the light is drawn (Depth preview included):
 *   - a ring at its reach (range): drag the knob on it to change the reach;
 *   - for a cone (spot): a knob along its middle (drag to turn it) and one
 *     on its edge (drag to widen or narrow it);
 *   - a color swatch beside it (the light's color).
 * Each drag is one undo step. Hidden while playing or for several lights.
 */
import { useEffect, useMemo, useReducer, useRef } from 'react'
import { Vector3, type Object3D } from 'three'
import { ColorField } from '@/components/ui'
import { makeGesture } from '@/panels/inspector/edit'
import { sceneStore, useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { entityLayers } from '@shared/layers2d/ops'
import type { LightComponent, SceneDoc } from '@shared/scene'
import { layersView, onViewRendered } from './bridge'

const _v = new Vector3()
const _d = new Vector3()

function withLight(doc: SceneDoc, id: string, patch: Partial<LightComponent>, rotationZ?: number): SceneDoc {
  return {
    ...doc,
    entities: doc.entities.map((e) => {
      if (e.id !== id || !e.components.light) return e
      const next = { ...e, components: { ...e.components, light: { ...e.components.light, ...patch } } }
      if (rotationZ !== undefined) next.transform = { ...e.transform, rotation: [e.transform.rotation[0], e.transform.rotation[1], rotationZ] }
      return next
    }),
  }
}

function findObject(id: string): Object3D | null {
  const view = layersView()
  if (!view) return null
  let found: Object3D | null = null
  view.scene.traverse((o) => {
    if (!found && o.userData.entityId === id && !o.userData.effectPart) found = o
  })
  return found
}

interface Placement {
  x: number
  y: number
  /** Screen pixels per world unit. */
  scale: number
  /** Screen direction of a cone (y down). */
  dir: [number, number]
  /** World angle (radians) of the cone's direction. */
  worldAngle: number
}

/** Where the light is drawn on screen (its layer's parallax with Depth preview on). */
function place(id: string, doc: SceneDoc, width: number, height: number): Placement | null {
  const view = layersView()
  const object = findObject(id)
  if (!view || !object) return null
  const camera = view.camera()
  object.updateWorldMatrix(true, false)
  object.getWorldPosition(_v)
  const layer = entityLayers(doc).get(id)
  if (layer) {
    const [sx, sy] = view.look.flat2d.layerShift(layer, camera)
    _v.x += sx
    _v.y += sy
  }
  // The cone points along the light's local -Y.
  _d.set(0, -1, 0).transformDirection(object.matrixWorld)
  const worldAngle = Math.atan2(_d.y, _d.x)
  const center = _v.clone().project(camera)
  const right = _v.clone().add(new Vector3(1, 0, 0)).project(camera)
  const x = (center.x * 0.5 + 0.5) * width
  const y = (-center.y * 0.5 + 0.5) * height
  const scale = Math.abs((right.x - center.x) * 0.5 * width)
  return { x, y, scale, dir: [Math.cos(worldAngle), -Math.sin(worldAngle)], worldAngle }
}

const KNOB = 'fill-[var(--color-accent,#5b8cff)] stroke-white stroke-[1.5] cursor-grab active:cursor-grabbing'

export function LightHandles2D() {
  const doc = useSceneStore((s) => s.doc)
  const selection = useSceneStore((s) => s.selection)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const box = useRef<HTMLDivElement>(null)

  const id = selection.length === 1 ? selection[0]! : null
  const entity = id ? doc?.entities.find((e) => e.id === id) : undefined
  const light = entity?.components.light
  const active = !playing && !!doc && doc.mode === '2d' && !!doc.layers && !!light && (light.kind === 'point' || light.kind === 'spot')

  // The view is drawn every frame while something in it moves: this follows only when the light's place on screen changed.
  useEffect(() => {
    if (!active || !id) return
    let last = ''
    const follow = () => {
      const el = box.current
      const now = sceneStore.getState().doc
      const p = el && now ? place(id, now, el.clientWidth, el.clientHeight) : null
      const key = p ? [p.x, p.y, p.scale, p.worldAngle].map((v) => v.toFixed(3)).join() : ''
      if (key === last) return
      last = key
      redraw()
    }
    follow()
    return onViewRendered(follow)
  }, [active, id])

  const gestures = useMemo(() => {
    if (!id) return null
    const label = () => `Edit light ${sceneStore.getState().doc?.entities.find((e) => e.id === id)?.name ?? ''}`.trim()
    return {
      range: makeGesture<number>({ label, apply: (d, range) => withLight(d, id, { range }) }),
      angle: makeGesture<number>({ label, apply: (d, angle) => withLight(d, id, { angle }) }),
      turn: makeGesture<number>({ label, apply: (d, z) => withLight(d, id, {}, z) }),
      color: makeGesture<string>({ label, apply: (d, color) => withLight(d, id, { color }) }),
    }
  }, [id])

  const el = box.current
  const width = el?.clientWidth ?? 0
  const height = el?.clientHeight ?? 0
  const p = active && doc && id && width ? place(id, doc, width, height) : null

  const drag = (e: React.PointerEvent, onMove: (x: number, y: number) => number, gesture: { begin(): void; live(v: number): void; end(v: number): void }) => {
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as Element
    target.setPointerCapture(e.pointerId)
    const rect = box.current!.getBoundingClientRect()
    gesture.begin()
    let last = onMove(e.clientX - rect.left, e.clientY - rect.top)
    const move = (ev: PointerEvent) => {
      last = onMove(ev.clientX - rect.left, ev.clientY - rect.top)
      gesture.live(last)
    }
    const up = () => {
      target.removeEventListener('pointermove', move as EventListener)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      gesture.end(last)
    }
    target.addEventListener('pointermove', move as EventListener)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const round = (v: number, step: number) => Math.round(v / step) * step

  let content: React.ReactNode = null
  if (p && light && gestures && entity) {
    const r = Math.max(4, light.range * p.scale)
    const spot = light.kind === 'spot'
    const half = ((light.angle ?? 50) * Math.PI) / 360
    const [dx, dy] = p.dir
    const rot = (a: number): [number, number] => [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]
    const ringKnob: [number, number] = spot ? [p.x + dx * r, p.y + dy * r] : [p.x + r * Math.SQRT1_2, p.y - r * Math.SQRT1_2]
    const [ex, ey] = rot(-half)
    const [fx, fy] = rot(half)
    // Cone knobs stay near the light (a long reach would put them out of the view).
    const near = Math.min(r * 0.55, 70)
    const out = Math.min(r * 0.8, 110)
    const aim: [number, number] = [p.x + dx * near, p.y + dy * near]
    const edge: [number, number] = [p.x + ex * out, p.y + ey * out]
    const localZ = entity.transform.rotation[2]
    content = (
      <>
        <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden={false}>
          <circle cx={p.x} cy={p.y} r={r} className="fill-none stroke-white/70 [stroke-dasharray:4_4]" strokeWidth={1.25} />
          {spot && (
            <path
              d={`M ${p.x} ${p.y} L ${p.x + ex * r} ${p.y + ey * r} A ${r} ${r} 0 0 1 ${p.x + fx * r} ${p.y + fy * r} Z`}
              className="fill-white/5 stroke-white/80"
              strokeWidth={1.25}
            />
          )}
          <circle
            data-testid="light-range-handle"
            cx={ringKnob[0]}
            cy={ringKnob[1]}
            r={6}
            className={`pointer-events-auto ${KNOB}`}
            onPointerDown={(e) =>
              drag(e, (x, y) => Math.max(0.25, round(Math.hypot(x - p.x, y - p.y) / p.scale, 0.05)), gestures.range)
            }
          >
            <title>Reach: drag to make the light reach farther or nearer</title>
          </circle>
          {spot && (
            <>
              <circle
                data-testid="light-aim-handle"
                cx={aim[0]}
                cy={aim[1]}
                r={6}
                className={`pointer-events-auto ${KNOB}`}
                onPointerDown={(e) =>
                  drag(
                    e,
                    (x, y) => {
                      // Screen y is down; turn by how far the pointer's direction is from the cone's.
                      const want = Math.atan2(-(y - p.y), x - p.x)
                      let delta = ((want - p.worldAngle) * 180) / Math.PI
                      delta = ((((delta + 180) % 360) + 360) % 360) - 180
                      return round(localZ + delta, 1)
                    },
                    gestures.turn,
                  )
                }
              >
                <title>Aim: drag to turn the cone</title>
              </circle>
              <circle
                data-testid="light-width-handle"
                cx={edge[0]}
                cy={edge[1]}
                r={5}
                className={`pointer-events-auto ${KNOB}`}
                onPointerDown={(e) =>
                  drag(
                    e,
                    (x, y) => {
                      const a = Math.atan2(y - p.y, x - p.x) - Math.atan2(dy, dx)
                      const off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))
                      return Math.min(170, Math.max(4, round((off * 360) / Math.PI, 1)))
                    },
                    gestures.angle,
                  )
                }
              >
                <title>Width: drag to widen or narrow the cone</title>
              </circle>
            </>
          )}
        </svg>
        <div className="pointer-events-auto absolute" style={{ left: p.x + 12, top: p.y - 30 }} data-testid="light-color-swatch">
          <ColorField
            value={light.color}
            aria-label="Light color"
            onChangeStart={() => gestures.color.begin()}
            onChange={(c) => gestures.color.live(c)}
            onChangeEnd={(c) => gestures.color.end(c)}
            onCommit={(c) => gestures.color.commit(c)}
          />
        </div>
      </>
    )
  }
  return (
    <div ref={box} className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-testid="light-handles-2d">
      {content}
    </div>
  )
}
