/**
 * The stage: the character composed live at whole-number zoom (exactly the
 * pixels the game shows), with overlays, and direct posing. Click a part to
 * select it (Alt+click again for the part underneath); drag to pose it:
 *
 *   - the body moves, hands and feet reach (the limb follows by inverse
 *     kinematics), other parts turn around their joint (the ring turns too);
 *   - in the rest pose parts move, and the joint dot moves the joint;
 *   - Shift turns in 15° steps; positions always land on whole pixels.
 *
 * Every drag is one undo step, written when the pointer is released onto the
 * latest document (an AI change that arrives meanwhile is kept). Wheel zooms
 * at the pointer, dragging empty space or the middle button pans.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { capturePointer, releasePointer } from '../model/capture'
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import type { PlacedPart } from '@shared/rig/compose'
import type { RigDoc, RigPart, RigPartPose, RigPartView, Vec2 } from '@shared/rig/format'
import { rigOrigin } from '@shared/rig/format'
import { writeKeys } from '@shared/rig/keys'
import { updatePart } from '@shared/rig/ops'
import { RIG_VIEWS } from '@shared/rig/format'
import { viewSource } from '@shared/rig/views'
import { rigsStore } from '@/store/rig'
import { characterStore, useCharacter } from '../character-store'
import { commit, editRest, poseParts, restOf, restPatch } from '../actions'
import { FrameSource, isMirrored, mirrorAxis, viewRigOf, type ShownFrame } from '../model/frames'
import { cyclePick, ownerAt, partQuad, partsUnder, pickInPartsView, pivotNear, toImage, type PickPart } from '../model/picking'
import {
  dragTurn,
  mirrorPoint,
  movedOffset,
  movedPivot,
  movedRest,
  placedPoint,
  reachChain,
  reachValue,
  smartDragKind,
  snapDelta,
  turnedValue,
  type DragKind,
} from '../model/pose-math'
import { useSession, type Session } from '../session'
import { fillBackground, flexWeightCanvas, hatchPattern, imageCanvas, strokeOwnerEdge, tintedCanvas } from './draw'
import { partAxis } from '@shared/rig/chains'
import { bendWeight } from '@shared/rig/flex'

const ACCENT = '#6e7bff'
const HOVER = 'rgba(231, 233, 238, 0.55)'
const RING_MIN = 26

interface DragResult {
  label: string
  /** Pose values written at the shown frame (animate). */
  values?: Record<string, RigPartPose>
  /** Rest changes of one part. */
  rest?: { part: string; patch: RigPartView }
  /** Joint move (rest). */
  pivot?: { part: string; pivot: Vec2; at: Vec2; children: Record<string, Vec2> }
}

interface Drag {
  kind: DragKind | 'pan'
  part: string
  pointerId: number
  /** Pointer at the start: screen (css px) and art pixels in the drawn facing's coordinates. */
  startClient: Vec2
  startArt: Vec2
  started: boolean
  revision: number
  pan0: Vec2
  result: DragResult | null
  /** Draft frame shown while dragging. */
  draft: ShownFrame | null
  /** Reach: where the limb's end was when the drag started. */
  endStart?: Vec2
}

/** Layout of the frame on the canvas, in device pixels. */
interface Layout {
  zoom: number
  ox: number
  oy: number
  dpr: number
  width: number
  height: number
}

function fitZoom(frameW: number, frameH: number, width: number, height: number): number {
  return Math.max(1, Math.floor(Math.min((width * 0.82) / frameW, (height * 0.82) / frameH)))
}

/** Parts with their shown image and pivot, for picking. */
function pickParts(s: Session, frame: ShownFrame): PickPart[] {
  const rig = viewRigOf(s.doc, s.view)
  return rig.parts.map((part, index) => {
    const state = frame.pose[part.name]
    const variant = state?.variant ?? null
    const source = variant ? (part.variants[variant] ?? part.image) : part.image
    const image = source ? s.lookup(source) : null
    return {
      name: part.name,
      order: state?.order ?? part.order,
      index,
      placed: frame.parts[part.name]!,
      image,
      pivot: s.frames.composer.pivotOf(part, variant, undefined, image),
    }
  }).filter((p) => p.placed)
}

export function Stage() {
  const s = useSession()
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hover, setHover] = useState<{ part: string | null; kind: DragKind | 'joint' | 'ring' | null; art: Vec2 | null }>({ part: null, kind: null, art: null })
  const [dragTick, setDragTick] = useState(0)
  const dragRef = useRef<Drag | null>(null)
  const altCycle = useRef<{ at: string; list: string[] } | null>(null)
  const spaceDown = useRef(false)

  const stageView = useCharacter((st) => st.stageView)
  const overlays = useCharacter((st) => st.overlays)
  const background = useCharacter((st) => st.background)
  const tool = useCharacter((st) => st.tool)
  const allFacings = useCharacter((st) => st.allFacings)
  const playing = useCharacter((st) => st.playing)
  const selection = s.ui.selection
  const name = s.animation ?? ''

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    setSize({ width: el.clientWidth, height: el.clientHeight })
    return () => observer.disconnect()
  }, [])

  const frame = useMemo(() => {
    const t0 = performance.now()
    const f = s.frames.frame(s.view, s.anim, name, s.tick)
    perf.composeMs = performance.now() - t0
    return f
  }, [s.frames, s.view, s.anim, name, s.tick])
  const shown = dragRef.current?.draft ?? frame
  void dragTick

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const [fw, fh] = s.doc.size
  const layout: Layout = useMemo(() => {
    const width = Math.round(size.width * dpr)
    const height = Math.round(size.height * dpr)
    const zoom = s.ui.zoom ?? fitZoom(fw, fh, width, height)
    const ox = Math.round(width / 2 - (fw * zoom) / 2 + s.ui.pan[0] * dpr)
    const oy = Math.round(height / 2 - (fh * zoom) / 2 + s.ui.pan[1] * dpr)
    return { zoom, ox, oy, dpr, width, height }
  }, [size, dpr, s.ui.zoom, s.ui.pan, fw, fh])

  const picks = useMemo(() => pickParts(s, shown), [s, shown])
  const partIndex = useMemo(() => new Map(viewRigOf(s.doc, s.view).parts.map((p, i) => [p.name, i])), [s.doc, s.view])
  const mirrored = isMirrored(s.doc, s.view)
  const axis = mirrorAxis(s.doc)
  const unmirror = useCallback((p: Vec2): Vec2 => (mirrored ? mirrorPoint(p, rigOrigin(s.doc)[0]) : p), [mirrored, s.doc])
  void axis

  const toArt = useCallback((clientX: number, clientY: number): Vec2 => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const x = (clientX - rect.left) * layout.dpr
    const y = (clientY - rect.top) * layout.dpr
    return [(x - layout.ox) / layout.zoom, (y - layout.oy) / layout.zoom]
  }, [layout])

  // --- onion skin frames -----------------------------------------------------------------
  const onion = useMemo(() => {
    if (!overlays.onion || !s.anim || s.mode !== 'animate') return null
    const ticks = s.frames.ticksOf(s.anim, s.view, name)
    const frames = s.anim.frames
    const prevF = s.frame - 1 >= 0 ? s.frame - 1 : s.anim.loop ? frames - 1 : null
    const nextF = s.frame + 1 < frames ? s.frame + 1 : s.anim.loop ? 0 : null
    const at = (f: number | null) => (f === null || f === s.frame ? null : s.frames.frame(s.view, s.anim, name, ticks.tickOfFrame[f] ?? 0))
    return { prev: at(prevF), next: at(nextF) }
  }, [overlays.onion, s.anim, s.frames, s.view, s.frame, s.mode, name])

  // --- drawing -------------------------------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !layout.width || !layout.height) return
    const t0 = performance.now()
    perf.draws++
    if (canvas.width !== layout.width) canvas.width = layout.width
    if (canvas.height !== layout.height) canvas.height = layout.height
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, layout.width, layout.height)
    const { zoom, ox, oy } = layout
    const W = fw * zoom
    const H = fh * zoom
    const art = (p: Vec2): Vec2 => [ox + p[0] * zoom, oy + p[1] * zoom]

    if (allFacings && s.views.length) {
      drawFacings(ctx, s, layout, background, name)
      perf.drawMs = performance.now() - t0
      return
    }

    fillBackground(ctx, ox, oy, W, H, background, Math.max(8, Math.round(zoom * 2)))
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 1
    ctx.strokeRect(ox - 0.5, oy - 0.5, W + 1, H + 1)

    const origin = rigOrigin(s.doc)
    if (overlays.ground) {
      const gy = Math.round(oy + origin[1] * zoom) + 0.5
      ctx.strokeStyle = 'rgba(242, 180, 65, 0.35)'
      ctx.setLineDash([4 * layout.dpr, 4 * layout.dpr])
      ctx.beginPath()
      ctx.moveTo(0, gy)
      ctx.lineTo(layout.width, gy)
      ctx.stroke()
      ctx.setLineDash([])
      const gx = Math.round(ox + origin[0] * zoom) + 0.5
      ctx.strokeStyle = 'rgba(242, 180, 65, 0.25)'
      ctx.beginPath()
      ctx.moveTo(gx, gy - 4 * layout.dpr)
      ctx.lineTo(gx, gy + 4 * layout.dpr)
      ctx.stroke()
    }

    if (onion) {
      ctx.globalAlpha = 0.32
      if (onion.prev) ctx.drawImage(tintedCanvas(onion.prev.color, '#4fa8ff'), ox, oy, W, H)
      if (onion.next) ctx.drawImage(tintedCanvas(onion.next.color, '#3fcf8e'), ox, oy, W, H)
      ctx.globalAlpha = 1
    }

    const partsView = stageView === 'parts'
    ctx.globalAlpha = partsView ? 0.45 : 1
    ctx.drawImage(imageCanvas(shown.color), ox, oy, W, H)
    ctx.globalAlpha = 1

    const selected = new Set(selection)
    if (partsView) {
      for (const p of [...picks].sort((a, b) => a.order - b.order || a.index - b.index)) {
        if (!p.placed.visible || !p.image) continue
        const q = partQuad(p).map(art)
        ctx.beginPath()
        q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        ctx.closePath()
        const sel = selected.has(p.name)
        const hov = hover.part === p.name
        ctx.fillStyle = sel ? 'rgba(110,123,255,0.28)' : hov ? 'rgba(231,233,238,0.12)' : 'rgba(231,233,238,0.04)'
        ctx.fill()
        ctx.strokeStyle = sel ? ACCENT : hov ? HOVER : 'rgba(231,233,238,0.28)'
        ctx.lineWidth = sel ? 2 : 1
        ctx.stroke()
      }
    } else {
      const owners = new Set<number>()
      for (const n of selected) {
        const i = partIndex.get(n)
        if (i !== undefined) owners.add(i + 1)
      }
      ctx.strokeStyle = ACCENT
      ctx.lineWidth = Math.max(1, Math.round(layout.dpr))
      strokeOwnerEdge(ctx, shown.owner, fw, fh, owners, ox, oy, zoom)
      if (hover.part && !selected.has(hover.part) && !dragRef.current?.started) {
        const i = partIndex.get(hover.part)
        if (i !== undefined) {
          ctx.strokeStyle = HOVER
          strokeOwnerEdge(ctx, shown.owner, fw, fh, new Set([i + 1]), ox, oy, zoom)
        }
      }
    }

    // Bend weights of a selected painted part that bends (warm: curves with the joint).
    if (!partsView && !playing && selection.length === 1 && s.doc.style === 'smooth') {
      const rigNow = viewRigOf(s.doc, s.view)
      const part = rigNow.parts.find((x) => x.name === selection[0])
      const pick = picks.find((p) => p.name === selection[0])
      const index = partIndex.get(selection[0]!)
      if (part?.flex && pick?.image && index !== undefined) {
        const { axis, length } = partAxis(rigNow, part, pick.image, pick.pivot)
        const parent = part.parent ? rigNow.parts.find((x) => x.name === part.parent) : undefined
        const kids = rigNow.parts.filter((x) => x.parent === part.name && x.flex)
        const childT = kids.length === 1 ? (kids[0]!.at[0] * axis[0] + kids[0]!.at[1] * axis[1]) / Math.max(1e-6, length) : null
        const soft = part.flex.soft
        const weights = flexWeightCanvas(shown.owner, fw, fh, index + 1, (x, y) => {
          const [ix, iy] = toImage(pick, [x, y])
          const t = ((ix - pick.pivot[0]) * axis[0] + (iy - pick.pivot[1]) * axis[1]) / Math.max(1e-6, length)
          return bendWeight(t, soft, parent ? { full: !parent.flex } : null, childT)
        })
        ctx.drawImage(weights, ox, oy, W, H)
      }
    }

    // Invented pixels from an automatic split.
    if (overlays.filled) {
      ctx.fillStyle = hatchPattern(ctx)
      for (const p of picks) {
        const part = s.doc.parts.find((x) => x.name === p.name)
        if (!part?.filled?.length || !p.placed.visible || !p.image) continue
        const state = shown.pose[p.name]
        if (state?.variant && part.variants[state.variant]) continue
        for (const [x, y, w, h] of part.filled) {
          const sub: PickPart = { ...p, image: { width: w, height: h, data: new Uint8ClampedArray() }, pivot: [p.pivot[0] - x, p.pivot[1] - y] }
          const q = partQuad(sub).map(art)
          ctx.beginPath()
          q.forEach(([qx, qy], i) => (i ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy)))
          ctx.closePath()
          ctx.fill()
        }
      }
    }

    // Bones and joints.
    const rig = viewRigOf(s.doc, s.view)
    if (overlays.bones || partsView) {
      ctx.lineWidth = Math.max(1, layout.dpr)
      for (const part of rig.parts) {
        const me = shown.parts[part.name]
        const parent = part.parent ? shown.parts[part.parent] : null
        if (!me || !parent) continue
        const [ax, ay] = art(parent.pivot)
        const [bx, by] = art(me.pivot)
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'
        ctx.beginPath()
        ctx.moveTo(ax, ay)
        ctx.lineTo(bx, by)
        ctx.stroke()
      }
      for (const part of rig.parts) {
        const me = shown.parts[part.name]
        if (!me) continue
        const [x, y] = art(me.pivot)
        ctx.fillStyle = 'rgba(12,13,16,0.9)'
        ctx.beginPath()
        ctx.arc(x, y, 3 * layout.dpr, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = part.spring ? '#3fcf8e' : 'rgba(231,233,238,0.85)'
        ctx.beginPath()
        ctx.arc(x, y, 1.8 * layout.dpr, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    if (overlays.points) {
      ctx.font = `${10 * layout.dpr}px Inter, system-ui, sans-serif`
      for (const p of Object.values(shown.parts)) {
        for (const [pname, pt] of Object.entries(p.points)) {
          const [x, y] = art(pt)
          ctx.fillStyle = '#f2b441'
          ctx.beginPath()
          ctx.moveTo(x, y - 4 * layout.dpr)
          ctx.lineTo(x + 4 * layout.dpr, y)
          ctx.lineTo(x, y + 4 * layout.dpr)
          ctx.lineTo(x - 4 * layout.dpr, y)
          ctx.closePath()
          ctx.fill()
          ctx.fillStyle = 'rgba(231,233,238,0.8)'
          ctx.fillText(pname, x + 6 * layout.dpr, y + 3 * layout.dpr)
        }
      }
    }

    if (overlays.bounds) {
      ctx.strokeStyle = 'rgba(79,168,255,0.5)'
      ctx.lineWidth = 1
      for (const p of picks) {
        if (!p.image || !p.placed.visible) continue
        const q = partQuad(p).map(art)
        ctx.beginPath()
        q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        ctx.closePath()
        ctx.stroke()
      }
    }

    // Handles of the selected part.
    if (selection.length === 1 && !playing) {
      const me = shown.parts[selection[0]!]
      if (me) {
        const [x, y] = art(me.pivot)
        const ring = ringRadius(layout, partLength(s, selection[0]!))
        if (s.mode === 'animate' || tool === 'turn') {
          ctx.strokeStyle = hover.kind === 'ring' || dragRef.current?.kind === 'turn' ? ACCENT : 'rgba(110,123,255,0.55)'
          ctx.lineWidth = 2 * layout.dpr
          ctx.beginPath()
          ctx.arc(x, y, ring, 0, Math.PI * 2)
          ctx.stroke()
          const a = (me.angle + 90) * (Math.PI / 180)
          ctx.fillStyle = ACCENT
          ctx.beginPath()
          ctx.arc(x + Math.cos(a) * ring, y + Math.sin(a) * ring, 4 * layout.dpr, 0, Math.PI * 2)
          ctx.fill()
        }
        // Joint.
        ctx.fillStyle = s.mode === 'rest' ? '#f2b441' : '#ffffff'
        ctx.strokeStyle = 'rgba(12,13,16,0.9)'
        ctx.lineWidth = 2 * layout.dpr
        ctx.beginPath()
        ctx.arc(x, y, (s.mode === 'rest' ? 4.5 : 3.5) * layout.dpr, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fill()
        // Reach target at the limb's end.
        const chain = s.mode === 'animate' ? reachChain(rig, selection[0]!) : null
        if (chain) {
          const end = limbEnd(s, chain.lower, shown)
          if (end) {
            const [ex, ey] = art(mirrored ? mirrorPoint(end, rigOrigin(s.doc)[0]) : end)
            const r = 5 * layout.dpr
            ctx.strokeStyle = '#3fcf8e'
            ctx.lineWidth = 1.5 * layout.dpr
            ctx.beginPath()
            ctx.arc(ex, ey, r, 0, Math.PI * 2)
            ctx.moveTo(ex - r * 1.8, ey)
            ctx.lineTo(ex - r * 0.6, ey)
            ctx.moveTo(ex + r * 0.6, ey)
            ctx.lineTo(ex + r * 1.8, ey)
            ctx.moveTo(ex, ey - r * 1.8)
            ctx.lineTo(ex, ey - r * 0.6)
            ctx.moveTo(ex, ey + r * 0.6)
            ctx.lineTo(ex, ey + r * 1.8)
            ctx.stroke()
          }
        }
      }
    }
    perf.drawMs = performance.now() - t0
  }, [layout, shown, onion, background, overlays, stageView, selection, hover, picks, partIndex, s, tool, playing, allFacings, fw, fh, mirrored, name, dragTick])

  // --- interaction --------------------------------------------------------------------------------
  const pickAt = useCallback((art: Vec2, alt: boolean): string | null => {
    if (stageView === 'parts') return pickInPartsView(picks, art)
    const names = viewRigOf(s.doc, s.view).parts.map((p) => p.name)
    const top = ownerAt(shown.owner, fw, fh, art[0], art[1], names)
    if (!alt) return top ?? pivotNear(picks, art, 1.5) ?? partsUnder(picks, art)[0] ?? null
    const key = `${Math.floor(art[0])},${Math.floor(art[1])}`
    const list = altCycle.current?.at === key ? altCycle.current.list : partsUnder(picks, art, top)
    altCycle.current = { at: key, list }
    return cyclePick(list, s.ui.selection[0] ?? null)
  }, [stageView, picks, s.doc, s.view, shown, fw, fh, s.ui.selection])

  /** What grabbing at a point would do (for the cursor and the hint). */
  const grabAt = useCallback((art: Vec2): { part: string | null; kind: DragKind | 'joint' | 'ring' | null } => {
    const sel = s.ui.selection.length === 1 ? s.ui.selection[0]! : null
    const me = sel ? shown.parts[sel] : null
    if (me && !playing) {
      const d = Math.hypot((art[0] - me.pivot[0]) * layout.zoom, (art[1] - me.pivot[1]) * layout.zoom)
      if (s.mode === 'rest' && d <= 7 * layout.dpr) return { part: sel, kind: 'joint' }
      const ring = ringRadius(layout, partLength(s, selection[0]!))
      if ((s.mode === 'animate' || tool === 'turn') && Math.abs(d - ring) <= 6 * layout.dpr) return { part: sel, kind: 'ring' }
    }
    const part = pickAt(art, false)
    if (!part) return { part: null, kind: null }
    const rig = viewRigOf(s.doc, s.view)
    const kind: DragKind = tool === 'pose' ? smartDragKind(rig, part, s.mode) : tool === 'reach' && !reachChain(rig, part) ? 'turn' : tool
    return { part, kind }
  }, [s, shown, layout, tool, pickAt, playing])

  const resultFor = useCallback((drag: Drag, art: Vec2, shift: boolean): DragResult | null => {
    const doc = s.doc
    const rig = viewRigOf(doc, s.view)
    const placed = s.frames.placeUnmirrored(s.view, s.anim, name, s.tick)
    const here = unmirror(art)
    const delta = snapDelta(here[0] - drag.startArt[0], here[1] - drag.startArt[1])
    const part = rig.parts.find((p) => p.name === drag.part)
    if (!part) return null
    const parent = part.parent ? (placed[part.parent] ?? null) : null
    const me = placed[part.name]
    if (!me) return null
    const state = frame.pose[part.name]!
    if (drag.kind === 'pivot') {
      const image = s.lookup(part.image)
      const pivot = s.frames.composer.pivotOf(part, null, undefined, image)
      const variantPivot = state.variant && typeof part.variants[state.variant] === 'object' && (part.variants[state.variant] as { pivot?: Vec2 }).pivot
      if (variantPivot) return null
      const own = restOf(doc, part.name, s.view) ?? part
      const moved = movedPivot({ parts: rig.parts.map((p) => (p.name === part.name ? { ...p, at: own.at } : p)) }, part.name, me, pivot, delta)
      return { label: `Move the joint of ${part.name}`, pivot: { part: part.name, ...moved } }
    }
    if (drag.kind === 'move') {
      if (s.mode === 'rest') {
        const own = restOf(doc, part.name, s.view) ?? part
        return { label: `Move ${part.name}`, rest: { part: part.name, patch: { at: movedRest(own, parent, delta) } } }
      }
      return { label: `Move ${part.name}`, values: { [part.name]: movedOffset(state, parent, delta) } }
    }
    if (drag.kind === 'turn') {
      const turn = dragTurn(me.pivot, drag.startArt, here, shift ? 15 : 1)
      if (s.mode === 'rest') {
        const own = restOf(doc, part.name, s.view) ?? part
        const step = shift ? 15 : 1
        return { label: `Turn ${part.name}`, rest: { part: part.name, patch: { rotation: Math.round((own.rotation + turn) / step) * step } } }
      }
      return { label: `Turn ${part.name}`, values: { [part.name]: turnedValue(state, turn, shift ? 15 : 1) } }
    }
    if (drag.kind === 'reach') {
      const chain = reachChain(rig, part.name)
      if (!chain) return null
      const lower = rig.parts.find((p) => p.name === chain.lower)!
      const start = drag.endStart ?? limbEnd(s, chain.lower, { ...frame, parts: placed })
      if (!start) return null
      drag.endStart = start
      const rest = s.frames.composer.restEnd(rig, lower)
      const reach = reachValue(start, delta, rest)
      const lowerState = frame.pose[lower.name]!
      return { label: `Reach with ${lower.name}`, values: { [lower.name]: { reach, ...(lowerState.reach ? {} : { bend: lowerState.bend }) } } }
    }
    return null
  }, [s, frame, name, unmirror])

  const draftFor = useCallback((result: DragResult): ShownFrame => {
    let doc: RigDoc = s.doc
    try {
      if (result.values && s.target && s.anim) {
        const base = doc.animations[s.target.key] ?? s.animations[s.target.key]
        if (base) doc = { ...doc, animations: { ...doc.animations, [s.target.key]: writeKeys(base, s.frame, result.values) } }
      } else if (result.rest) doc = restPatch(doc, result.rest.part, s.view, result.rest.patch)
      else if (result.pivot) doc = applyPivot(doc, result.pivot)
    } catch {
      return frame
    }
    const source = new FrameSource(doc, { ...s.shared, ...doc.animations }, s.lookup, s.frames.composer)
    const anim = s.anim && s.animation ? (source.animations[s.target?.key ?? ''] ?? s.anim) : null
    return source.quick(s.view, s.mode === 'animate' ? anim : null, s.frame)
  }, [s, frame])

  const commitResult = (result: DragResult) => {
    if (result.values) return poseParts(s, result.label, result.values)
    if (result.rest) return editRest(s, result.rest.part, result.label, result.rest.patch)
    if (result.pivot) return commit(s.path, result.label, (doc) => applyPivot(doc, result.pivot!))
    return false
  }

  const select = (part: string | null, additive: boolean) => {
    const store = characterStore.getState()
    store.patchUi(s.path, (ui) => {
      if (!part) return { selection: additive ? ui.selection : [] }
      if (additive) return { selection: ui.selection.includes(part) ? ui.selection.filter((n) => n !== part) : [...ui.selection, part] }
      return { selection: [part] }
    })
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    canvasRef.current?.focus({ preventScroll: true })
    const art = toArt(event.clientX, event.clientY)
    const pan = event.button === 1 || (event.button === 0 && spaceDown.current)
    if (event.button !== 0 && !pan) return
    capturePointer(event.currentTarget, event.pointerId)
    const base = { pointerId: event.pointerId, startClient: [event.clientX, event.clientY] as Vec2, startArt: unmirror(art), started: false, revision: s.file.revision, pan0: s.ui.pan, result: null, draft: null }
    if (pan) {
      dragRef.current = { ...base, kind: 'pan', part: '' }
      return
    }
    if (allFacings && s.views.length) {
      const view = facingAt(s, layout, art)
      if (view) {
        characterStore.getState().patchUi(s.path, { view })
        characterStore.getState().set({ allFacings: false })
      }
      return
    }
    if (playing) characterStore.getState().set({ playing: false, playTick: null })
    const grab = grabAt(art)
    if (grab.kind === 'joint' || grab.kind === 'ring') {
      dragRef.current = { ...base, kind: grab.kind === 'joint' ? 'pivot' : 'turn', part: grab.part! }
      return
    }
    const part = event.altKey ? pickAt(art, true) : grab.part
    if (!part) {
      if (!event.shiftKey) select(null, false)
      dragRef.current = { ...base, kind: 'pan', part: '' }
      return
    }
    const additive = event.shiftKey || event.ctrlKey || event.metaKey
    if (!(s.ui.selection.includes(part) && !additive)) select(part, additive)
    const rig = viewRigOf(s.doc, s.view)
    const kind: DragKind = tool === 'pose' ? smartDragKind(rig, part, s.mode) : tool === 'pivot' && s.mode !== 'rest' ? 'turn' : tool === 'reach' && !reachChain(rig, part) ? 'turn' : tool
    dragRef.current = { ...base, kind, part }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    const art = toArt(event.clientX, event.clientY)
    if (!drag) {
      const grab = grabAt(art)
      setHover((h) => (h.part === grab.part && h.kind === grab.kind ? h : { ...grab, art }))
      return
    }
    const dx = event.clientX - drag.startClient[0]
    const dy = event.clientY - drag.startClient[1]
    if (!drag.started && Math.hypot(dx, dy) < 3) return
    drag.started = true
    if (drag.kind === 'pan') {
      characterStore.getState().patchUi(s.path, { pan: [drag.pan0[0] + dx, drag.pan0[1] + dy] })
      return
    }
    if (characterStore.getState().preview) return
    const result = resultFor(drag, art, event.shiftKey)
    if (!result) return
    drag.result = result
    drag.draft = draftFor(result)
    setDragTick((t) => t + 1)
  }

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>, cancel = false) => {
    const drag = dragRef.current
    dragRef.current = null
    releasePointer(event.currentTarget, event.pointerId)
    if (!drag || cancel || !drag.started || drag.kind === 'pan' || !drag.result) {
      setDragTick((t) => t + 1)
      return
    }
    const changedMeanwhile = rigsStore.getState().files[s.path]?.revision !== drag.revision
    commitResult(drag.result)
    if (changedMeanwhile) toast.info('The character changed while you were dragging', { description: 'Your change was added on top of it.', id: 'character-drag' })
    setDragTick((t) => t + 1)
  }

  // Scripted checks: where art pixels are on screen and where parts are.
  useEffect(() => {
    if (!DEV_HOOKS) return
    const w = window as unknown as { __foliageCharacterStage?: unknown }
    w.__foliageCharacterStage = {
      artToClient: (x: number, y: number) => {
        const rect = canvasRef.current!.getBoundingClientRect()
        const p = [x, y]
        return [rect.left + (layout.ox + p[0]! * layout.zoom) / layout.dpr, rect.top + (layout.oy + p[1]! * layout.zoom) / layout.dpr]
      },
      parts: () => Object.fromEntries(Object.entries(shown.parts).map(([n, pl]) => [n, { pivot: pl.pivot, angle: pl.angle }])),
      zoom: layout.zoom / layout.dpr,
      perf,
    }
  }, [layout, shown, mirrored, s.doc])

  // Re-preview the drag on the latest document when it changes mid-drag (an AI edit).
  useEffect(() => {
    const drag = dragRef.current
    if (drag?.started && drag.result) {
      drag.draft = draftFor(drag.result)
      setDragTick((t) => t + 1)
    }
  }, [s.doc, draftFor])

  const onWheel = useCallback((event: WheelEvent) => {
    event.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const px = (event.clientX - rect.left) * layout.dpr
    const py = (event.clientY - rect.top) * layout.dpr
    const z = layout.zoom
    const step = z >= 16 ? Math.max(2, Math.round(z / 8)) : 1
    const next = Math.max(1, Math.min(96, event.deltaY < 0 ? z + step : z - step))
    if (next === z) return
    // Keep the art point under the pointer.
    const ax = (px - layout.ox) / z
    const ay = (py - layout.oy) / z
    const ox = px - ax * next
    const oy = py - ay * next
    const pan: Vec2 = [(ox - (layout.width / 2 - (fw * next) / 2)) / layout.dpr, (oy - (layout.height / 2 - (fh * next) / 2)) / layout.dpr]
    characterStore.getState().patchUi(s.path, { zoom: next, pan })
  }, [layout, s.path, fw, fh])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [onWheel])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === ' ') {
      spaceDown.current = true
      event.preventDefault()
      return
    }
    const sel = s.ui.selection
    if (sel.length !== 1 || playing) return
    const nudge: Record<string, Vec2> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const d = nudge[event.key]
    const rig = viewRigOf(s.doc, s.view)
    const part = rig.parts.find((p) => p.name === sel[0])
    if (!part) return
    const placed = s.frames.placeUnmirrored(s.view, s.anim, name, s.tick)
    if (d) {
      event.preventDefault()
      const step: Vec2 = [(mirrored ? -d[0] : d[0]) * (event.shiftKey ? 4 : 1), d[1] * (event.shiftKey ? 4 : 1)]
      const parent = part.parent ? (placed[part.parent] ?? null) : null
      if (s.mode === 'rest') editRest(s, part.name, `Nudge ${part.name}`, { at: movedRest(restOf(s.doc, part.name, s.view) ?? part, parent, step) }, `nudge:${part.name}`)
      else poseParts(s, `Nudge ${part.name}`, { [part.name]: movedOffset(frame.pose[part.name]!, parent, step) }, `nudge:${part.name}:${s.frame}`)
      return
    }
    if (event.key === '[' || event.key === ']') {
      event.preventDefault()
      const turn = (event.key === ']' ? 1 : -1) * (event.shiftKey ? 15 : 1) * (mirrored ? -1 : 1)
      if (s.mode === 'rest') {
        const own = restOf(s.doc, part.name, s.view) ?? part
        editRest(s, part.name, `Turn ${part.name}`, { rotation: own.rotation + turn }, `turn:${part.name}`)
      } else poseParts(s, `Turn ${part.name}`, { [part.name]: turnedValue(frame.pose[part.name]!, turn) }, `turn:${part.name}:${s.frame}`)
    }
  }

  const cursor = (() => {
    const drag = dragRef.current
    if (spaceDown.current || drag?.kind === 'pan') return drag?.started ? 'grabbing' : 'grab'
    const kind = drag?.started ? drag.kind : hover.kind
    if (kind === 'joint' || kind === 'pivot') return 'crosshair'
    if (kind === 'move') return 'move'
    if (kind === 'turn' || kind === 'ring') return drag?.started ? 'grabbing' : 'grab'
    if (kind === 'reach') return 'crosshair'
    return 'default'
  })()

  return (
    <div ref={hostRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-app">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label={`Stage: ${s.doc.name || 'character'}${s.animation && s.mode === 'animate' ? `, ${s.animation} frame ${s.frame}` : ', rest pose'}. Click a part to select it; drag to pose it; arrow keys nudge, [ and ] turn.`}
        data-testid="character-stage"
        className={cn('absolute inset-0 size-full outline-none')}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e)}
        onPointerCancel={(e) => endDrag(e, true)}
        onPointerLeave={() => !dragRef.current && setHover({ part: null, kind: null, art: null })}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (e.key === ' ') spaceDown.current = false
        }}
        onDoubleClick={(e) => {
          if (!pickAt(toArt(e.clientX, e.clientY), false)) characterStore.getState().patchUi(s.path, { zoom: null, pan: [0, 0] })
        }}
      />
      <StageHint hover={hover} />
    </div>
  )
}

/** Radius of the turn ring: a bit beyond the part's own length, within comfortable limits (device pixels). */
/** Timings for scripted performance checks (dev builds read them through the stage hook). */
const perf = { composeMs: 0, drawMs: 0, draws: 0 }

function ringRadius(layout: Layout, length = 4): number {
  return Math.max(RING_MIN * layout.dpr, Math.min(72 * layout.dpr, (length + 1.5) * layout.zoom))
}

/** Length of a part from its joint to its end, in art pixels. */
function partLength(s: Session, name: string): number {
  const rig = viewRigOf(s.doc, s.view)
  const part = rig.parts.find((p) => p.name === name)
  if (!part) return 4
  const image = part.image ? s.lookup(part.image) : null
  const pivot = s.frames.composer.pivotOf(part, null, undefined, image)
  const end = s.frames.composer.partEnd(rig, part, image, pivot)
  return Math.max(2, Math.hypot(end[0], end[1]))
}

/** The end of a limb's lower bone on the frame (in the drawn facing's coordinates). */
function limbEnd(s: Session, lower: string, frame: { parts: Record<string, PlacedPart> }): Vec2 | null {
  const rig = viewRigOf(s.doc, s.view)
  const part = rig.parts.find((p) => p.name === lower)
  const placed = frame.parts[lower]
  if (!part || !placed) return null
  const image = part.image ? s.lookup(part.image) : null
  const pivot = s.frames.composer.pivotOf(part, null, undefined, image)
  return placedPoint(placed, s.frames.composer.partEnd(rig, part, image, pivot))
}

function applyPivot(doc: RigDoc, p: NonNullable<DragResult['pivot']>): RigDoc {
  let next = updatePart(doc, p.part, { pivot: p.pivot, at: p.at })
  for (const [child, at] of Object.entries(p.children)) next = updatePart(next, child, { at })
  return next
}

/** Every facing's frame side by side (read-only; click one to edit it). */
function facingCells(s: Session, layout: Layout): { view: (typeof RIG_VIEWS)[number]; x: number; y: number; zoom: number }[] {
  const views = s.views
  const cols = Math.min(views.length, layout.width / layout.height > 1.6 ? views.length : 4)
  const rows = Math.ceil(views.length / cols)
  const [fw, fh] = s.doc.size
  const cellW = layout.width / cols
  const cellH = layout.height / rows
  const zoom = Math.max(1, Math.floor(Math.min((cellW * 0.8) / fw, (cellH * 0.7) / fh)))
  return views.map((view, i) => ({ view, x: Math.round((i % cols) * cellW + cellW / 2 - (fw * zoom) / 2), y: Math.round(Math.floor(i / cols) * cellH + cellH / 2 - (fh * zoom) / 2), zoom }))
}

function facingAt(s: Session, layout: Layout, art: Vec2): (typeof RIG_VIEWS)[number] | null {
  const px = art[0] * layout.zoom + layout.ox
  const py = art[1] * layout.zoom + layout.oy
  const [fw, fh] = s.doc.size
  for (const c of facingCells(s, layout)) if (px >= c.x && py >= c.y && px <= c.x + fw * c.zoom && py <= c.y + fh * c.zoom) return c.view
  return null
}

function drawFacings(ctx: CanvasRenderingContext2D, s: Session, layout: Layout, background: Parameters<typeof fillBackground>[5], name: string): void {
  const [fw, fh] = s.doc.size
  ctx.font = `${11 * layout.dpr}px Inter, system-ui, sans-serif`
  ctx.textAlign = 'center'
  for (const c of facingCells(s, layout)) {
    const anim = s.mode === 'animate' && s.animation ? (s.frames.animations[`${s.animation}@${c.view}`] ?? s.anim) : null
    const played = anim ? s.frames.ticksOf(anim, c.view, name) : null
    const tick = played ? (played.tickOfFrame[Math.min(s.frame, anim!.frames - 1)] ?? 0) : 0
    const f = s.frames.frame(c.view, anim, name, tick)
    fillBackground(ctx, c.x, c.y, fw * c.zoom, fh * c.zoom, background, Math.max(8, c.zoom * 2))
    ctx.drawImage(imageCanvas(f.color), c.x, c.y, fw * c.zoom, fh * c.zoom)
    const { mirrored, source } = viewSource(s.doc, c.view)
    ctx.fillStyle = c.view === s.view ? '#8490ff' : 'rgba(163,168,179,0.95)'
    ctx.fillText(`${c.view}${mirrored ? ` (mirrors ${source})` : ''}`, c.x + (fw * c.zoom) / 2, c.y + fh * c.zoom + 16 * layout.dpr)
    if (c.view === s.view) {
      ctx.strokeStyle = ACCENT
      ctx.lineWidth = 2 * layout.dpr
      ctx.strokeRect(c.x - 3, c.y - 3, fw * c.zoom + 6, fh * c.zoom + 6)
    }
  }
}

function StageHint({ hover }: { hover: { part: string | null; kind: DragKind | 'joint' | 'ring' | null } }) {
  const text = !hover.part
    ? null
    : hover.kind === 'joint'
      ? `Drag to move the joint of ${hover.part} (its pixels stay put)`
      : hover.kind === 'ring'
        ? `Drag the ring to turn ${hover.part}`
        : hover.kind === 'reach'
          ? `Drag ${hover.part} to reach: the limb bends to follow`
          : hover.kind === 'turn'
            ? `Drag to turn ${hover.part} around its joint`
            : hover.kind === 'move'
              ? `Drag to move ${hover.part}`
              : hover.part
  if (!text) return null
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-overlay/90 px-2 py-1 text-xs text-fg-muted shadow-popover">{text}</div>
  )
}

export type { RigPart }
