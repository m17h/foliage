/**
 * Animation by parts, without boiling.
 *
 * Whole-frame scaling or redrawing resamples features differently every
 * frame (eyes swim, outlines crawl). Here each layer is a rigid part drawn
 * once (in the `from` frame) and every new frame places it: whole-pixel
 * moves keep it pixel-identical, turns use RotSprite about the part's
 * pivot, squash and stretch scale about the pivot. Parts can follow a
 * parent (a head on a body, eyes on a head) so features stay locked.
 *
 * Keys are interpolated with easing; `anticipation` and `overshoot` presets,
 * smear frames (a trail of the part's own color between two positions) and
 * sub-pixel motion (only the light tones move while the silhouette stays,
 * which reads as half a pixel) sit on top.
 *
 * For characters with joints (walks, attacks) the layered-character system
 * (`*.rig.json`, tools create_character / character_from_image) is the
 * better tool: export the part layers with `pixel_export {parts: true}` and
 * pass the returned list to create_character. This module is for creatures,
 * props and simple part motion that stays inside a pixel document.
 *
 * Entry point: `animateParts(doc, spec)`; easing: `ease(name, t)`.
 */
import { applyPixelOps, resolveLayer, setCels, type OpTarget, type PixelOp } from './ops'
import { celOf, type PixelDoc } from './format'
import { buildPaletteModel, type PaletteModel } from './palette-model'
import { contentBounds, createRaster, type Raster } from './raster'
import { rotateArt } from './transform'

export type EaseName = 'linear' | 'in' | 'out' | 'inOut' | 'anticipate' | 'overshoot' | 'snap' | 'hold'

export interface PartKey {
  /** Frame index within the new clip (0 = first new frame). */
  frame: number
  dx?: number
  dy?: number
  /** Degrees, clockwise. */
  angle?: number
  /** Scale about the pivot: [1.2, 0.8] squashes. */
  scale?: [number, number]
  /** Easing toward the next key (default inOut). */
  ease?: EaseName
}

export interface PartTrack {
  /** Layer id or name. */
  layer: string
  /** Turning point on the canvas (default: a `pivot:x,y` layer tag, else the bottom center of the part). */
  pivot?: [number, number]
  /** Layer this part follows (its moves, turns and squash carry this part along). */
  parent?: string
  keys: PartKey[]
  /** Leave a smear trail when the part moves more than this many pixels in one frame (default off). */
  smear?: number
  /** Move only the light tones on frames with a half-pixel offset (default true). */
  subpixel?: boolean
}

export interface AnimateSpec {
  /** Frame the parts are drawn in (default 0). */
  from?: number
  /** Number of frames to make. */
  frames: number
  /** Write into existing frames starting here; default: new frames appended at the end. */
  at?: number
  /** Duration per frame (ms) or one per frame. */
  duration?: number | number[]
  /** Animation (clip) name to create. */
  name?: string
  loop?: boolean
  /** Interpolate the last frames back toward the first key (default true when loop). */
  wrap?: boolean
  tracks: PartTrack[]
}

export interface PartPose {
  dx: number
  dy: number
  angle: number
  sx: number
  sy: number
}

/** Easing curves (t in 0..1). `anticipate` dips back first, `overshoot` passes the target and settles. */
export function ease(name: EaseName | undefined, t: number): number {
  const c = 1.70158
  switch (name ?? 'inOut') {
    case 'linear': return t
    case 'in': return t * t
    case 'out': return 1 - (1 - t) * (1 - t)
    case 'inOut': return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)
    case 'anticipate': return t * t * ((c + 1) * t - c)
    case 'overshoot': {
      const u = t - 1
      return 1 + u * u * ((c + 1) * u + c)
    }
    case 'snap': return t < 0.35 ? 0 : 1 - Math.pow(1 - (t - 0.35) / 0.65, 3)
    case 'hold': return t < 1 ? 0 : 1
  }
}

/** Pose of a track at frame t (keys sorted; wraps back to the first key when `wrapTo` is given). */
export function poseAt(keys: readonly PartKey[], t: number, wrapTo?: number): PartPose {
  const sorted = [...keys].sort((a, b) => a.frame - b.frame)
  const pose = (k: PartKey): PartPose => ({ dx: k.dx ?? 0, dy: k.dy ?? 0, angle: k.angle ?? 0, sx: k.scale?.[0] ?? 1, sy: k.scale?.[1] ?? 1 })
  if (!sorted.length) return { dx: 0, dy: 0, angle: 0, sx: 1, sy: 1 }
  const list = wrapTo !== undefined && sorted[sorted.length - 1]!.frame < wrapTo ? [...sorted, { ...sorted[0]!, frame: wrapTo }] : sorted
  if (t <= list[0]!.frame) return pose(list[0]!)
  for (let k = 0; k + 1 < list.length; k++) {
    const a = list[k]!
    const b = list[k + 1]!
    if (t >= a.frame && t <= b.frame) {
      const u = b.frame === a.frame ? 1 : ease(a.ease, (t - a.frame) / (b.frame - a.frame))
      const pa = pose(a)
      const pb = pose(b)
      const mix = (x: number, y: number) => x + (y - x) * u
      return { dx: mix(pa.dx, pb.dx), dy: mix(pa.dy, pb.dy), angle: mix(pa.angle, pb.angle), sx: mix(pa.sx, pb.sx), sy: mix(pa.sy, pb.sy) }
    }
  }
  return pose(list[list.length - 1]!)
}

/** Default pivot: a `pivot:x,y` tag, else the bottom center of the drawn pixels. */
export function partPivot(doc: PixelDoc, layerId: string, frame: number): [number, number] {
  const layer = doc.layers.find((l) => l.id === layerId)
  const tag = layer?.tags.find((t) => t.startsWith('pivot:'))
  if (tag) {
    const [x, y] = tag.slice(6).split(',').map(Number)
    if (Number.isFinite(x) && Number.isFinite(y)) return [x!, y!]
  }
  const cel = celOf(doc, layerId, frame)
  const b = cel ? contentBounds({ width: doc.width, height: doc.height, data: cel }) : null
  return b ? [b.x + b.w / 2, b.y + b.h] : [doc.width / 2, doc.height]
}

/** Places a part raster: scale and turn about the pivot, then move. Whole-pixel moves copy it exactly. */
export function placePart(src: Raster, pivot: [number, number], pose: PartPose, out: Raster): void {
  let r = src
  if (Math.abs(pose.sx - 1) > 0.01 || Math.abs(pose.sy - 1) > 0.01) {
    const s = createRaster(src.width, src.height)
    const [px, py] = pivot
    for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) {
      const sx = Math.floor(px + (x + 0.5 - px) / pose.sx)
      const sy = Math.floor(py + (y + 0.5 - py) / pose.sy)
      if (sx >= 0 && sy >= 0 && sx < src.width && sy < src.height) s.data[y * s.width + x] = src.data[sy * src.width + sx]!
    }
    r = s
  }
  if (Math.abs(pose.angle) > 0.5) r = rotateArt(r, { angle: pose.angle, center: pivot, fit: 'same' })
  const dx = Math.round(pose.dx)
  const dy = Math.round(pose.dy)
  for (let y = 0; y < r.height; y++) {
    const ty = y + dy
    if (ty < 0 || ty >= out.height) continue
    for (let x = 0; x < r.width; x++) {
      const v = r.data[y * r.width + x]!
      const tx = x + dx
      if (!v || tx < 0 || tx >= out.width) continue
      out.data[ty * out.width + tx] = v
    }
  }
}

/**
 * Sub-pixel motion: the silhouette stays, the light tones (highlights and
 * the lighter half of each ramp) move one pixel toward (sx, sy). Reads as a
 * half-pixel shift in a breathing or bobbing loop.
 */
export function subpixelShift(r: Raster, model: PaletteModel, sx: number, sy: number): Raster {
  const out = { width: r.width, height: r.height, data: r.data.slice() }
  const { width: w, height: h, data } = r
  const lightTone = (v: number) => {
    const ramp = model.ramps[model.rampOf[v]!]
    return !!ramp && ramp.length >= 3 && model.posOf[v]! >= Math.ceil(ramp.length / 2)
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = data[y * w + x]!
    if (!v || !lightTone(v)) continue
    const tx = x + sx
    const ty = y + sy
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue
    const u = data[ty * w + tx]!
    // Only within the same ramp: the light tone takes over its darker neighbour, the trailing pixel darkens.
    if (!u || model.rampOf[u] !== model.rampOf[v] || lightTone(u)) continue
    out.data[ty * w + tx] = v
    out.data[y * w + x] = u
  }
  return out
}

/** Smear: fills the path between two placements of a part with its own most used color, behind the part. */
function smearTrail(src: Raster, pivot: [number, number], a: PartPose, b: PartPose, out: Raster): void {
  const counts = new Map<number, number>()
  for (const v of src.data) if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  const color = [...counts.entries()].sort((p, q) => q[1] - p[1])[0]?.[0]
  if (!color) return
  const dist = Math.hypot(b.dx - a.dx, b.dy - a.dy)
  const steps = Math.max(2, Math.ceil(dist))
  const trail = createRaster(out.width, out.height)
  for (let k = 1; k < steps; k++) {
    const u = k / steps
    const p: PartPose = { dx: a.dx + (b.dx - a.dx) * u, dy: a.dy + (b.dy - a.dy) * u, angle: a.angle + (b.angle - a.angle) * u, sx: b.sx, sy: b.sy }
    placePart(src, pivot, p, trail)
  }
  for (let i = 0; i < trail.data.length; i++) if (trail.data[i] && !out.data[i]) out.data[i] = color
}

export interface AnimateResult {
  doc: PixelDoc
  frames: number[]
  summary: string
}

/** Builds frames from part tracks. Layers without a track are copied unchanged from `from`. */
export function animateParts(doc: PixelDoc, spec: AnimateSpec): AnimateResult {
  const from = spec.from ?? 0
  if (from < 0 || from >= doc.frames.length) throw new Error(`Frame ${from} does not exist (frames 0-${doc.frames.length - 1}).`)
  const n = Math.max(1, Math.min(64, Math.round(spec.frames)))
  let work = doc
  let at = spec.at
  if (at === undefined) {
    at = doc.frames.length
    work = applyPixelOps(work, [{ op: 'addFrames', count: n, at, duration: typeof spec.duration === 'number' ? spec.duration : 100 }]).doc
  } else if (at + n > doc.frames.length) {
    work = applyPixelOps(work, [{ op: 'addFrames', count: at + n - doc.frames.length, at: doc.frames.length }]).doc
  }
  const tracks = spec.tracks.map((t) => {
    const layer = resolveLayer(work, t.layer)
    return { ...t, id: layer.id, pivot: t.pivot ?? partPivot(work, layer.id, from) }
  })
  const byId = new Map(tracks.map((t) => [t.id, t]))
  for (const t of tracks) if (t.parent && !byId.has(resolveLayer(work, t.parent).id)) throw new Error(`Track "${t.layer}" follows "${t.parent}", which has no track.`)
  const model = buildPaletteModel(work.palette.map((p) => p.color), work.ramps)
  const wrapTo = spec.loop !== false && spec.wrap !== false ? n : undefined
  // World pose of a track: its own pose composed with its parent's (the parent carries the child's pivot).
  const worldPose = (id: string, t: number, depth = 0): PartPose => {
    const tr = byId.get(id)!
    const local = poseAt(tr.keys, t, wrapTo)
    if (!tr.parent || depth > 8) return local
    const parentId = resolveLayer(work, tr.parent).id
    const pp = worldPose(parentId, t, depth + 1)
    const ppv = byId.get(parentId)!.pivot
    // Where the parent's transform takes this part's pivot.
    const rx = (tr.pivot[0] - ppv[0]) * pp.sx
    const ry = (tr.pivot[1] - ppv[1]) * pp.sy
    const rad = (pp.angle * Math.PI) / 180
    const nx = ppv[0] + pp.dx + rx * Math.cos(rad) - ry * Math.sin(rad)
    const ny = ppv[1] + pp.dy + rx * Math.sin(rad) + ry * Math.cos(rad)
    return { dx: nx - tr.pivot[0] + local.dx, dy: ny - tr.pivot[1] + local.dy, angle: pp.angle + local.angle, sx: local.sx, sy: local.sy }
  }
  const updates: { layer: string; frame: number; data: Uint8Array }[] = []
  for (const layer of work.layers) {
    const srcCel = celOf(work, layer.id, from)
    const src: Raster = { width: work.width, height: work.height, data: srcCel ?? new Uint8Array(work.width * work.height) }
    const tr = byId.get(layer.id)
    for (let t = 0; t < n; t++) {
      const out = createRaster(work.width, work.height)
      if (!tr) out.data.set(src.data)
      else {
        const pose = worldPose(layer.id, t)
        if (tr.smear && t > 0) {
          const prev = worldPose(layer.id, t - 1)
          if (Math.hypot(pose.dx - prev.dx, pose.dy - prev.dy) > tr.smear) smearTrail(src, tr.pivot, prev, pose, out)
        }
        placePart(src, tr.pivot, pose, out)
        const fx = pose.dx - Math.round(pose.dx)
        const fy = pose.dy - Math.round(pose.dy)
        if (tr.subpixel !== false && (Math.abs(fx) >= 0.3 || Math.abs(fy) >= 0.3)) {
          const moved = subpixelShift(out, model, Math.abs(fx) >= 0.3 ? Math.sign(fx) : 0, Math.abs(fy) >= 0.3 ? Math.sign(fy) : 0)
          out.data.set(moved.data)
        }
      }
      updates.push({ layer: layer.id, frame: at + t, data: out.data })
    }
  }
  work = setCels(work, updates).doc
  const ops: (PixelOp & OpTarget)[] = []
  if (Array.isArray(spec.duration)) spec.duration.slice(0, n).forEach((d, k) => ops.push({ op: 'setDuration', frames: at! + k, duration: d }))
  else if (spec.duration) ops.push({ op: 'setDuration', frames: { from: at, to: at + n - 1 }, duration: spec.duration })
  if (spec.name) ops.push({ op: 'setAnimation', name: spec.name, from: at, to: at + n - 1, loop: spec.loop ?? true })
  if (ops.length) work = applyPixelOps(work, ops).doc
  const frames = Array.from({ length: n }, (_, k) => at! + k)
  return { doc: work, frames, summary: `Animated ${tracks.length} part${tracks.length === 1 ? '' : 's'} (${tracks.map((t) => work.layers.find((l) => l.id === t.id)?.name).join(', ')}) into frames ${at}-${at + n - 1}${spec.name ? ` as "${spec.name}"` : ''}; untracked layers copied from frame ${from}.` }
}

/** Ready-made motions for one part (keys for `PartTrack.keys`) over `frames` frames. */
export function motionPreset(name: 'bob' | 'breathe' | 'squash-hop' | 'sway' | 'shake' | 'spin' | 'float', frames: number, amount = 1): PartKey[] {
  const n = Math.max(2, frames)
  const half = Math.floor(n / 2)
  switch (name) {
    case 'bob': return [{ frame: 0, dy: 0, ease: 'inOut' }, { frame: half, dy: amount, ease: 'inOut' }]
    case 'breathe': return [{ frame: 0, scale: [1, 1], ease: 'inOut' }, { frame: half, scale: [1 + 0.04 * amount, 1 - 0.06 * amount], ease: 'inOut' }]
    case 'float': return [{ frame: 0, dy: 0, ease: 'inOut' }, { frame: half, dy: -2 * amount, ease: 'inOut' }]
    case 'sway': return [{ frame: 0, angle: -4 * amount, ease: 'inOut' }, { frame: half, angle: 4 * amount, ease: 'inOut' }]
    case 'shake': return Array.from({ length: n }, (_, k) => ({ frame: k, dx: k % 2 ? amount : -amount, ease: 'hold' as const }))
    case 'spin': return [{ frame: 0, angle: 0, ease: 'linear' }, { frame: n, angle: 360, ease: 'linear' }]
    case 'squash-hop': {
      const q = Math.max(1, Math.round(n / 6))
      return [
        { frame: 0, scale: [1, 1], ease: 'out' },
        { frame: q, scale: [1 + 0.15 * amount, 1 - 0.15 * amount], ease: 'snap' },
        { frame: 2 * q, dy: -3 * amount, scale: [1 - 0.1 * amount, 1 + 0.12 * amount], ease: 'out' },
        { frame: 3 * q, dy: -6 * amount, scale: [1, 1], ease: 'in' },
        { frame: 5 * q, dy: 0, scale: [1 + 0.12 * amount, 1 - 0.12 * amount], ease: 'out' },
      ]
    }
  }
}
