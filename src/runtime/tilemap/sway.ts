/**
 * Plant tiles that move (maps with `sway`; shared/tilemap/sway.ts): which
 * pictures of a map sway and how, the per-quad attributes a chunk mesh gets
 * for them, and the step each frame: like swaying sprites (runtime/sway.ts)
 * every plant leans with the wind and its gusts, has its own flutter, and
 * bends where something walks through it (a spring per plant, so it springs
 * back). Bending is drawn by the sprite sway shader (render/sprites/sway.ts),
 * in whole art pixels; tall grass ground ripples through its frames instead.
 * Both parts of a tree split for drawing (trunk below characters, crown
 * above) share the same place and spring, so they move as one.
 */
import { BufferAttribute, DynamicDrawUsage, type BufferGeometry } from 'three'
import { holdSway, stepSway, swayAnchorIndex, swayPhase, swayReach, touchPush, windParts, type SwayAnchor, type SwayMover } from '@shared/sway'
import { builtinTerrain } from '@shared/tilemap/terrains'
import { terrainSway, type TerrainSwayKind, type TileSway } from '@shared/tilemap/sway'
import type { TileAtlas } from '@shared/tilemap/art/atlas'
import type { MapResolver, Quad } from '@shared/tilemap/autotile'
import type { TilemapDoc } from '@shared/tilemap/format'
import type { SwayField } from '../sway'
import { swayPackedSize } from '../render/sprites/sway'

/** How each picture of each atlas sways (atlas index -> picture -> kind). */
export type PicSway = Map<number, Map<number, TerrainSwayKind>>

/** The swaying pictures of a map's terrains and explicit tiles. */
export function picSwayOf(doc: TilemapDoc, resolver: MapResolver): PicSway {
  const out: PicSway = new Map()
  const add = (atlas: number, pic: number, kind: TerrainSwayKind) => {
    if (pic < 0) return
    let m = out.get(atlas)
    if (!m) out.set(atlas, (m = new Map()))
    if (!m.has(pic)) m.set(pic, kind)
  }
  for (const t of resolver.terrains) {
    const kind = terrainSway(t.spec)
    if (!kind || !t.pics) continue
    const p = t.pics
    if (kind.kind === 'bend') for (const pic of p.variants) add(t.atlas, pic, kind)
    else {
      for (const pic of p.full) add(t.atlas, pic, kind)
      for (const blob of [p.blob, ...p.blobs]) for (const pic of blob) add(t.atlas, pic, kind)
    }
  }
  doc.tiles.forEach((ref, i) => {
    const tile = resolver.tiles[i]
    const named = builtinTerrain(/^builtin\/([a-z0-9-]+)/.exec(ref)?.[1] ?? '')
    const kind = named ? terrainSway(named) : null
    if (tile && kind?.kind === 'bend') add(tile.atlas, tile.pic, kind)
  })
  return out
}

/** The swaying quads of one chunk mesh and their springs. */
export interface MeshSway {
  /** Bending quads: index in the mesh. */
  quads: number[]
  anchor: SwayAnchor[]
  /** Reach of a bend of 1, art pixels (amount and the map's amount included). */
  reach: Float32Array
  stiffness: Float32Array
  /** The whole plant's box in the map's own units (x right, y up): center x, bottom, half width, height. */
  box: Float32Array
  /** Spring per quad: bend, velocity. */
  spring: Float32Array
  fresh: boolean
  /** Rippling quads (tall grass): index in the mesh -> where its cell's center is (map units, y up) in `rippleAt`. */
  ripple: Map<number, number>
  rippleAt: Float32Array
  /** What was last written was "still" (nothing moves). */
  still: boolean
}

/**
 * Plans a chunk mesh's swaying quads and adds the sway attributes when any bend. Returns null when
 * nothing in it sways. `animated` loses the bending quads (they show their first frame and bend).
 */
export function planMeshSway(geometry: BufferGeometry, quads: readonly Quad[], atlas: TileAtlas, atlasIndex: number, pics: PicSway, settings: TileSway, animated: [number, number][]): MeshSway | null {
  const kinds = pics.get(atlasIndex)
  if (!kinds) return null
  const bend: number[] = []
  const ripple: number[] = []
  quads.forEach((q, i) => {
    const kind = kinds.get(q.pic)
    if (!kind) return
    if (kind.kind === 'bend') bend.push(i)
    else if (atlas.pics[q.pic]!.frames.length > 1) ripple.push(i)
  })
  if (!bend.length && !ripple.length) return null
  const n = bend.length
  const sway: MeshSway = {
    quads: bend,
    anchor: [],
    reach: new Float32Array(n),
    stiffness: new Float32Array(n),
    box: new Float32Array(n * 4),
    spring: new Float32Array(n * 2),
    fresh: true,
    ripple: new Map(ripple.map((i, k) => [i, k])),
    rippleAt: new Float32Array(ripple.length * 2),
    still: false,
  }
  ripple.forEach((i, k) => {
    const q = quads[i]!
    sway.rippleAt[k * 2] = q.x + q.w / 2
    sway.rippleAt[k * 2 + 1] = -(q.y + q.h / 2)
  })
  if (!n) return sway
  const count = quads.length * 4
  const swayAttr = new Float32Array(count * 4)
  const rect = new Float32Array(count * 4)
  const corner = new Float32Array(count * 2)
  const bending = new Set(bend)
  for (let k = animated.length - 1; k >= 0; k--) if (bending.has(animated[k]![0])) animated.splice(k, 1)
  bend.forEach((i, k) => {
    const q = quads[i]!
    const kind = kinds.get(q.pic) as Extract<TerrainSwayKind, { kind: 'bend' }>
    const pic = atlas.pics[q.pic]!
    const s = atlas.slots[pic.frames[0]!]!
    const W = atlas.width
    const H = atlas.height
    // The whole picture, also for a part of it (a tree's crown drawn apart from its trunk).
    const cellsW = q.w / Math.max(1e-6, q.u1 - q.u0)
    const cellsH = q.h / Math.max(1e-6, q.v1 - q.v0)
    const left = q.x - q.u0 * cellsW
    const top = q.y - q.v0 * cellsH
    sway.box.set([left + cellsW / 2, -(top + cellsH), cellsW / 2, cellsH], k * 4)
    sway.anchor.push(kind.anchor)
    sway.reach[k] = swayReach(kind.amount * settings.amount, kind.anchor, s.h)
    sway.stiffness[k] = kind.stiffness
    const unitX = cellsW / s.w
    const unitY = cellsH / s.h
    const packed = swayPackedSize(s.w, s.h)
    // Corners: bottom-left, bottom-right, top-right, top-left (view.ts makeMesh).
    const signs = [-1, -1, 1, -1, 1, 1, -1, 1]
    for (let v = 0; v < 4; v++) {
      const o = i * 4 + v
      swayAttr[o * 4 + 3] = packed
      rect.set([s.x / W, (s.y + s.h) / H, (s.x + s.w) / W, s.y / H], o * 4)
      corner[o * 2] = signs[v * 2]! * unitX
      corner[o * 2 + 1] = signs[v * 2 + 1]! * unitY
    }
  })
  geometry.setAttribute('sway', new BufferAttribute(swayAttr, 4).setUsage(DynamicDrawUsage))
  geometry.setAttribute('swayRect', new BufferAttribute(rect, 4))
  geometry.setAttribute('swayCorner', new BufferAttribute(corner, 2))
  return sway
}

const _movers: SwayMover[] = []

/** The movers in a map's own units (its object's world transform, no turning). */
export function moversInMap(movers: readonly SwayMover[], e: ArrayLike<number>): SwayMover[] {
  const sx = e[0]! || 1
  const sy = e[5]! || 1
  _movers.length = 0
  for (const m of movers) {
    _movers.push({ x: (m.x - e[12]!) / sx, bottom: (m.bottom - e[13]!) / sy, halfW: m.halfW / Math.abs(sx), height: m.height / Math.abs(sy), vx: m.vx / sx, vy: m.vy / sy })
  }
  return _movers
}

/**
 * Steps a mesh's bending plants and writes how far each leans (`field` inactive: drawn as made).
 * `e` is the map object's world matrix, `local` the movers in map units. True when something changed.
 */
export function stepMeshSway(geometry: BufferGeometry, sway: MeshSway, field: SwayField, e: ArrayLike<number>, local: readonly SwayMover[], settings: TileSway): boolean {
  if (!sway.quads.length) return false
  const attr = geometry.getAttribute('sway') as BufferAttribute | undefined
  if (!attr) return false
  const a = attr.array as Float32Array
  if (!field.active) {
    if (sway.still) return false
    sway.still = true
    sway.fresh = true
    for (const i of sway.quads) for (let v = 0; v < 4; v++) {
      a[(i * 4 + v) * 4] = 0
      a[(i * 4 + v) * 4 + 2] = 0
    }
    attr.needsUpdate = true
    return true
  }
  sway.still = false
  const sx = e[0]! || 1
  const sy = e[5]! || 1
  const flip = sx < 0 ? -1 : 1
  const touch = settings.touch
  sway.quads.forEach((i, k) => {
    const bx = sway.box[k * 4]!
    const bottom = sway.box[k * 4 + 1]!
    const wx = e[12]! + bx * sx
    const wy = e[13]! + bottom * sy
    const phase = swayPhase(wx, wy)
    const anchor = sway.anchor[k]!
    // The spring follows the lean, the gusts and what pushes it; the flutter rides on top.
    const wind = windParts(field.time, wx, wy, field.wind, phase, 1)
    let target = wind.lean + wind.gust
    const push = touch > 0 && local.length ? touch * touchPush({ x: bx, bottom, halfW: sway.box[k * 4 + 2]!, height: sway.box[k * 4 + 3]! }, local, field.topDown) : 0
    target += push
    const spring = { bend: sway.spring[k * 2]!, velocity: sway.spring[k * 2 + 1]! }
    if (sway.fresh) spring.bend = target
    else {
      stepSway(spring, target, field.dt, sway.stiffness[k]!, anchor)
      if (push !== 0) holdSway(spring, target, field.dt)
    }
    sway.spring[k * 2] = spring.bend
    sway.spring[k * 2 + 1] = spring.velocity
    const shift = Math.round((spring.bend + wind.flutter) * sway.reach[k]! * flip * 100) / 100
    const mode = shift !== 0 ? swayAnchorIndex(anchor) : 0
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 4
      a[o] = shift
      a[o + 2] = mode
    }
  })
  sway.fresh = false
  attr.needsUpdate = true
  return true
}

/**
 * The frame a rippling tile shows (tall grass): the bent one where a gust or its own flutter
 * passes, or something walks through it; frames move per cell, never all at once.
 */
export function rippleFrame(frames: number, field: SwayField, wx: number, wy: number, push: number): number {
  if (frames < 2) return 0
  const p = windParts(field.time, wx, wy, field.wind, swayPhase(wx, wy), 1)
  const moving = Math.abs(p.gust) + p.flutter + Math.abs(push)
  if (frames === 2) return moving > 0.18 ? 1 : 0
  const k = Math.max(0, Math.min(0.999, (moving + 0.45) / 1.6))
  return Math.floor(k * frames)
}
