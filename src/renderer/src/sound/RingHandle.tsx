/**
 * A selected object's sound in the viewport: the ring it is heard within
 * (dashed inside it: where it is at full volume) and a knob on the ring to
 * drag its reach, one undo step per drag. Drawn for any object with a sound
 * component (also Shapes, models and sprites), level in 3D and flat in a 2D
 * view; hidden while playing and for sounds heard everywhere.
 *
 * It follows the editor camera with one small projection per animation
 * frame, only while such an object is selected.
 */
import { useEffect, useMemo, useRef } from 'react'
import { Plane, Vector3 } from 'three'
import { SoundComponentSchema } from '@shared/sound/format'
import { makeGesture } from '@/panels/inspector/edit'
import { sceneStore, useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { worldViewport } from '@/world/viewport-tools'
import { soundRadius } from './viewport'

const SEGMENTS = 72
const _c = new Vector3()
const _p = new Vector3()
const _r = new Vector3()
const _hit = new Vector3()
const _plane = new Plane()

function withRadius(doc: ReturnType<typeof sceneStore.getState>['doc'], id: string, radius: number) {
  if (!doc) return doc!
  return {
    ...doc,
    entities: doc.entities.map((e) => {
      const sound = (e.components as { sound?: unknown }).sound
      if (e.id !== id || !sound) return e
      const next = SoundComponentSchema.safeParse({ ...(sound as object), radius })
      return next.success ? { ...e, components: { ...e.components, sound: next.data } } : e
    }),
  }
}

/** The near zone (full volume) for a reach: as the runtime's distanceGain. */
const nearOf = (radius: number) => Math.max(1, Math.min(6, radius * 0.06))

export function SoundRingHandle() {
  const doc = useSceneStore((s) => s.doc)
  const selection = useSceneStore((s) => s.selection)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const id = selection.length === 1 ? selection[0]! : null
  const raw = id ? (doc?.entities.find((e) => e.id === id)?.components as { sound?: unknown } | undefined)?.sound : undefined
  const parsed = raw ? SoundComponentSchema.safeParse(raw) : null
  const spatial = !!parsed?.success && parsed.data.spatial
  const active = !!id && !!raw && spatial && !playing
  const radius = raw ? soundRadius(raw) : 0

  const outer = useRef<SVGPathElement>(null)
  const inner = useRef<SVGPathElement>(null)
  const knob = useRef<SVGCircleElement>(null)
  const dragging = useRef<number | null>(null)
  /** The pointer while dragging (viewport pixels). */
  const pointer = useRef<[number, number] | null>(null)
  const gesture = useMemo(() => (id ? makeGesture<number>({ label: () => 'Change how far the sound is heard', apply: (d, r) => withRadius(d, id, r) }) : null), [id])

  useEffect(() => {
    if (!active || !id) return
    let frame = 0
    let last = ''
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const tools = worldViewport()
      const view = tools?.view.sync.views.get(id)
      if (!tools || !view) return
      const { width, height } = tools.view.size()
      const camera = tools.view.controller.camera
      const flat = tools.view.flat()
      view.group.updateWorldMatrix(true, false)
      view.group.getWorldPosition(_c)
      const r = dragging.current ?? radius
      const project = (v: Vector3): [number, number] | null => {
        _p.copy(v).project(camera)
        if (_p.z > 1 || _p.z < -1) return null
        return [(_p.x * 0.5 + 0.5) * width, (-_p.y * 0.5 + 0.5) * height]
      }
      const visible: [number, number][] = []
      const ring = (rad: number, collect = false): string => {
        let d = ''
        let pen = false
        for (let i = 0; i <= SEGMENTS; i++) {
          const a = (i / SEGMENTS) * Math.PI * 2
          _r.copy(_c)
          if (flat) _r.add(_p.set(Math.cos(a) * rad, Math.sin(a) * rad, 0))
          else _r.add(_p.set(Math.cos(a) * rad, 0, Math.sin(a) * rad))
          const s = project(_r)
          if (!s) {
            pen = false
            continue
          }
          d += `${pen ? 'L' : 'M'}${s[0].toFixed(1)} ${s[1].toFixed(1)} `
          pen = true
          if (collect && s[0] > 10 && s[0] < width - 10 && s[1] > 10 && s[1] < height - 10) visible.push(s)
        }
        return d
      }
      const path = ring(r, true)
      // The knob: on the visible part of the ring, at its rightmost point (while dragging, nearest the pointer).
      const at = pointer.current
      let k: [number, number] | null = null
      for (const s of visible) {
        if (!k) k = s
        else if (at ? Math.hypot(s[0] - at[0], s[1] - at[1]) < Math.hypot(k[0] - at[0], k[1] - at[1]) : s[0] > k[0]) k = s
      }
      const key = `${path}|${k?.join(',')}`
      if (key === last) return
      last = key
      outer.current?.setAttribute('d', path)
      inner.current?.setAttribute('d', ring(nearOf(r)))
      if (knob.current) {
        knob.current.style.display = k ? '' : 'none'
        if (k) {
          knob.current.setAttribute('cx', String(k[0]))
          knob.current.setAttribute('cy', String(k[1]))
        }
      }
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [active, id, radius])

  if (!active || !gesture) return null

  const onPointerDown = (e: React.PointerEvent<SVGCircleElement>) => {
    const tools = worldViewport()
    const view = id ? tools?.view.sync.views.get(id) : null
    if (!tools || !view) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget
    try {
      target.setPointerCapture(e.pointerId)
    } catch {
      // Not a live pointer (scripted input): moves still reach the knob while over it.
    }
    const box = (target.ownerSVGElement ?? target).getBoundingClientRect()
    view.group.getWorldPosition(_c)
    const center = _c.clone()
    const flat = tools.view.flat()
    // The ground plane through the sound (3D), or the screen plane (2D).
    _plane.setFromNormalAndCoplanarPoint(flat ? _p.set(0, 0, 1) : _p.set(0, 1, 0), center)
    const reach = (clientX: number, clientY: number): number => {
      pointer.current = [clientX - box.left, clientY - box.top]
      const ray = tools.view.picker.ray(clientX - box.left, clientY - box.top)
      const hit = ray.intersectPlane(_plane, _hit)
      // Above the horizon the ground is never reached: keep the last reach.
      const d = hit ? hit.distanceTo(center) : (dragging.current ?? radius)
      return Math.min(5000, Math.max(1, Math.round(d * 2) / 2))
    }
    gesture.begin()
    let value = reach(e.clientX, e.clientY)
    dragging.current = value
    const move = (ev: PointerEvent) => {
      value = reach(ev.clientX, ev.clientY)
      dragging.current = value
      gesture.live(value)
    }
    const up = () => {
      target.removeEventListener('pointermove', move as EventListener)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      dragging.current = null
      pointer.current = null
      gesture.end(value)
    }
    target.addEventListener('pointermove', move as EventListener)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  return (
    <svg className="pointer-events-none absolute inset-0 z-10 size-full overflow-visible" data-testid="sound-ring">
      <path ref={outer} className="fill-none stroke-[#8cc4ff]/80" strokeWidth={1.25} />
      <path ref={inner} className="fill-none stroke-[#8cc4ff]/50 [stroke-dasharray:3_4]" strokeWidth={1} />
      <circle
        ref={knob}
        r={6}
        data-testid="sound-radius-handle"
        className="pointer-events-auto cursor-grab fill-[#8cc4ff] stroke-white stroke-[1.5] active:cursor-grabbing"
        onPointerDown={onPointerDown}
      >
        <title>Heard within: drag to change how far away the sound is heard</title>
      </circle>
    </svg>
  )
}
