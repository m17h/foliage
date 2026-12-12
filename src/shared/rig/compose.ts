/**
 * The composer: turns a pose into a frame and a whole layered character into
 * a sprite sheet description, at the art's own resolution.
 *
 * Placement rules that keep pixel art clean:
 *   - Each part's pivot is placed exactly from its parent's (already placed)
 *     pivot and then snapped to the pixel grid once, keeping the fraction the
 *     pivot has in its own image (a pivot on a pixel centre lands on a pixel
 *     centre). Children hang from where the parent's pixels really are, so
 *     joints never open up, and positions never accumulate rounding.
 *   - Parts are turned with `transformImage` (RotSprite-style `clean`
 *     rotation for pixel art, bilinear for smooth art).
 *   - Outlines are added after turning, so line weight stays one pixel at any
 *     angle: around the whole character, or around each part with no line
 *     where a part meets its parent or child.
 * Deterministic: the same rig, pose and images give the same pixels.
 */
import {
  rigOrigin,
  type RigAnimation,
  type RigDoc,
  type RigPart,
  type RigSource,
  type RigView,
  type Vec2,
  viewAnimationName,
} from './format'
import { evaluateLayered, restPose, type Pose } from './evaluate'
import { applySprings } from './springs'
import { animationForView, baseAnimationNames, defaultView, mirrorImage, mirrorPlacements, restClipName, rigForView, rigViews, viewSource } from './views'
import { blendPixel, createImage, hashImage, parseHex, sameImage, type PixelImage } from './image'
import { deriveNormals, normalMatrix, transformNormal } from './normals'
import { apply, multiply, rotation, transformImage, type Mat2, type Raster, type RotationMethod } from './raster'
import { expandRig, partAxis, withSegments, type ExpandedRig } from './chains'
import { flexes, flexRaster } from './flex'
import { applyMotion, type MotionContext } from './motion'

/** Gives the composer the pixels of a part source (null when missing or still loading). */
export type RigImageLookup = (source: RigSource) => PixelImage | null

/** Runtime changes on top of the rig: equipment swaps and replaced images. */
export interface RigOverrides {
  /** Part -> variant shown whatever the animation says ('' shows the part's own image). */
  variants?: Record<string, string>
  /** Part -> image shown instead (null hides the part). */
  images?: Record<string, PixelImage | null>
  /** Parts not drawn (their joints stay where they are, so what hangs from them doesn't move): hair under a helmet. */
  hidden?: readonly string[]
}

/** Where a part ended up in a frame. */
export interface PlacedPart {
  /** Pivot on the frame (continuous pixel coordinates, y down). */
  pivot: Vec2
  /** Total rotation in degrees (clockwise on screen). */
  angle: number
  /** Part pixels -> frame pixels. */
  matrix: Mat2
  visible: boolean
  /** Named points of the part on the frame. */
  points: Record<string, Vec2>
}

export interface ComposedFrame {
  color: PixelImage
  /** Normal map of the frame, when requested and the rig has normals. */
  normal: PixelImage | null
  parts: Record<string, PlacedPart>
  /**
   * Which part drew each frame pixel on top (index into `rig.parts` + 1; 0 for
   * empty pixels and composer-drawn character outlines). For picking parts in
   * editors.
   */
  owner: Int16Array
}

export interface ComposeOptions {
  overrides?: RigOverrides
  /** Also compose the normal map (default true unless `rig.normals` is "none"). */
  normals?: boolean
  /** Rotation method; default `clean` for pixel style, `smooth` for smooth style. */
  method?: RotationMethod
  /**
   * Live frames (a character drawn every game frame): pixels no part normal covers (outlines) get a
   * normal from the silhouette's edge instead of a full derived bevel. Sheets leave it off.
   */
  quickNormals?: boolean
}

type SheetOptions = ComposeOptions & { views?: readonly RigView[] }

/** One animation of a composed sheet. */
export interface ComposedClip {
  /** Index into the sheet's frames for each step. */
  frames: number[]
  fps: number
  loop: boolean
  /** Events by step: [step, name]. */
  events: [number, string][]
  /** Placement of every part at each step (attachment points). */
  parts: Record<string, PlacedPart>[]
}

export interface ComposedSheet {
  frameWidth: number
  frameHeight: number
  columns: number
  /** Number of distinct frames (identical frames are stored once). Frame 0 is the rest pose. */
  frameCount: number
  image: PixelImage
  normal: PixelImage | null
  /** Sprite pivot ([0, 0] bottom-left .. [1, 1] top-right): the rig's origin. */
  pivot: Vec2
  origin: Vec2
  pixelsPerUnit: number
  smooth: boolean
  clips: Record<string, ComposedClip>
  /** Placement of the parts in the rest pose (frame 0). */
  rest: Record<string, PlacedPart>
  /** Facing directions with clips ("walk@up"); empty for a side-view character. */
  directions: string[]
  /** Directions drawn by flipping another one: { "left": "right" }. */
  mirror: Record<string, string>
  /** Direction of the plain clip names and frame 0. */
  defaultView: RigView | null
  /** Milliseconds spent and how many animations were recomposed (rest from cache). */
  stats: { ms: number; composed: string[]; reused: string[] }
}

// --- helpers --------------------------------------------------------------------------

const ids = new WeakMap<object, number>()
let nextId = 1
function idOf(o: object): number {
  let id = ids.get(o)
  if (id === undefined) ids.set(o, (id = nextId++))
  return id
}

const frac = (v: number) => v - Math.floor(v)
const key6 = (v: number) => Math.round(v * 1e6) / 1e6

/** Default pivot of a part: the centre of its image. */
export function partPivot(part: RigPart, image: PixelImage | null): Vec2 {
  if (part.pivot) return part.pivot
  return image ? [image.width / 2, image.height / 2] : [0, 0]
}

/** Parts ordered so every parent comes before its children (stable). */
export function treeOrder(parts: readonly RigPart[]): RigPart[] {
  const byName = new Map(parts.map((p) => [p.name, p]))
  const done = new Set<string>()
  const out: RigPart[] = []
  const visit = (part: RigPart, depth: number) => {
    if (done.has(part.name) || depth > parts.length) return
    if (part.parent) {
      const parent = byName.get(part.parent)
      if (parent) visit(parent, depth + 1)
    }
    if (!done.has(part.name)) {
      done.add(part.name)
      out.push(part)
    }
  }
  for (const part of parts) visit(part, 0)
  return out
}

// --- composer ---------------------------------------------------------------------------

interface CachedClip {
  key: string
  frames: PixelImage[]
  normals: (PixelImage | null)[]
  parts: Record<string, PlacedPart>[]
  /** Animation frame shown by each tick (holds expanded). */
  frameOfTick: number[]
}

const MAX_RASTERS = 6000

export class RigComposer {
  private rasters = new Map<string, Raster | null>()
  private derived = new WeakMap<PixelImage, PixelImage>()
  private clips = new Map<string, CachedClip>()
  private expansions = new WeakMap<RigDoc, ExpandedRig>()

  constructor(private images: RigImageLookup) {}

  /** New image lookup (images reloaded): forgets everything cached. */
  setImages(images: RigImageLookup): void {
    this.images = images
    this.clear()
  }

  clear(): void {
    this.rasters.clear()
    this.clips.clear()
    this.expansions = new WeakMap()
  }

  /**
   * The rig with chain parts expanded into their segments ("tail#2"...), the
   * same object for a rig without chains. Cached per rig object.
   */
  expand(rig: RigDoc): ExpandedRig {
    const cached = this.expansions.get(rig)
    if (cached) return cached
    let complete = true
    const size = (source: RigSource) => {
      const image = this.images(source)
      if (!image) complete = false
      return image
    }
    const ex = expandRig(rig, size, (part) => this.pivotOf(part, part.variant ?? null, undefined, part.image ? this.images(part.image) : null))
    // Images still loading give guessed sizes: try again next time.
    if (complete || !ex.chains.length) {
      this.expansions.set(rig, ex)
      this.expansions.set(ex.rig, ex)
    }
    return ex
  }

  /** What the self-motion solvers need for a rig (motion.ts). */
  motionContext(rig: RigDoc, overrides?: RigOverrides): MotionContext {
    const expanded = this.expand(rig)
    const x = expanded.rig
    return {
      expanded,
      place: (pose) => this.place(x, pose, overrides),
      restEnd: (part) => this.restEnd(x, part, overrides),
      end: (part) => {
        const image = this.partImage(part, part.variant ?? null, overrides)
        return this.partEnd(x, part, image, this.pivotOf(part, part.variant ?? null, overrides, image))
      },
    }
  }

  /** Source shown for a part (null when an override image replaces it). */
  private partSource(part: RigPart, variant: string | null, overrides: RigOverrides | undefined): RigSource | null {
    if (overrides?.images && Object.hasOwn(overrides.images, part.name)) return null
    const forced = overrides?.variants?.[part.name]
    const name = forced !== undefined ? forced : variant
    return name ? (part.variants[name] ?? part.image) : part.image
  }

  /** Pivot of the image a part shows: the variant's own `pivot`, else the part's, else the image centre. */
  pivotOf(part: RigPart, variant: string | null, overrides: RigOverrides | undefined, image: PixelImage | null): Vec2 {
    const source = this.partSource(part, variant, overrides)
    if (source && typeof source === 'object' && source.pivot) return source.pivot
    return partPivot(part, image)
  }

  private partImage(part: RigPart, variant: string | null, overrides: RigOverrides | undefined): PixelImage | null {
    if (overrides?.images && Object.hasOwn(overrides.images, part.name)) return overrides.images[part.name] ?? null
    const forced = overrides?.variants?.[part.name]
    const name = forced !== undefined ? forced : variant
    const source = name ? (part.variants[name] ?? part.image) : part.image
    return source ? this.images(source) : null
  }

  private partNormal(part: RigPart, variant: string | null, image: PixelImage, rig: RigDoc, overrides: RigOverrides | undefined): PixelImage | null {
    const forced = overrides?.variants?.[part.name]
    const name = forced !== undefined ? forced : variant
    const usingBase = !(overrides?.images && Object.hasOwn(overrides.images, part.name)) && (!name || !part.variants[name])
    if (usingBase && part.normalMap) {
      const n = this.images(part.normalMap)
      if (n && n.width === image.width && n.height === image.height) return n
    }
    if (rig.normals !== 'parts') return null
    let d = this.derived.get(image)
    if (!d) this.derived.set(image, (d = deriveNormals(image)))
    return d
  }

  private raster(image: PixelImage, pivot: Vec2, at: Vec2, matrix: Mat2, method: RotationMethod): Raster | null {
    // Cached by the pivot's position within its pixel, so the same turn is reused anywhere on the frame.
    const fx = frac(at[0])
    const fy = frac(at[1])
    const key = `${idOf(image)}|${pivot[0]},${pivot[1]}|${key6(fx)},${key6(fy)}|${matrix.map(key6).join(',')}|${method}`
    let r = this.rasters.get(key)
    if (r === undefined) {
      r = transformImage({ image, pivot, at: [fx, fy], matrix, method })
      if (this.rasters.size >= MAX_RASTERS) this.rasters.clear()
      this.rasters.set(key, r)
    }
    if (!r) return null
    const ox = Math.floor(at[0])
    const oy = Math.floor(at[1])
    return ox === 0 && oy === 0 ? r : { ...r, x: r.x + ox, y: r.y + oy }
  }

  /** Places every part (no pixels): pivots, matrices, points. */
  place(rig: RigDoc, pose: Pose, overrides?: RigOverrides): Record<string, PlacedPart> {
    const ex = this.expand(rig)
    if (ex.chains.length) {
      rig = ex.rig
      pose = withSegments(ex, pose)
    }
    const out: Record<string, PlacedPart> = {}
    const snap = rig.style === 'pixel'
    const origin = rigOrigin(rig)
    const ordered = treeOrder(rig.parts)
    const children = new Map<string, RigPart[]>()
    for (const part of rig.parts) if (part.parent) children.set(part.parent, [...(children.get(part.parent) ?? []), part])
    /** Local rotations decided by IK for parts placed later (the lower bone). */
    const solved = new Map<string, number>()
    for (const part of ordered) {
      const state = pose[part.name]!
      const parent = part.parent ? out[part.parent] : undefined
      const parentPivot: Vec2 = parent ? parent.pivot : origin
      const parentMatrix: Mat2 = parent ? parent.matrix : [1, 0, 0, 1]
      const parentAngle = parent ? parent.angle : 0
      const [ox, oy] = apply(parentMatrix, part.at[0] + state.x, part.at[1] + state.y)
      let px = parentPivot[0] + ox
      let py = parentPivot[1] + oy
      const image = this.partImage(part, state.variant, overrides)
      const pivot = this.pivotOf(part, state.variant, overrides, image)
      if (snap) {
        // Keep the pivot's fraction within its pixel; whole-pixel moves only.
        const fx = frac(pivot[0])
        const fy = frac(pivot[1])
        px = fx + Math.round(px - fx + 1e-9)
        py = fy + Math.round(py - fy + 1e-9)
      }
      let rot = part.rotation + state.rot
      if (solved.has(part.name)) rot = solved.get(part.name)!
      else {
        // Two-bone IK: a child with a reach target turns this part and itself.
        const lower = (children.get(part.name) ?? []).find((c) => pose[c.name]!.reach)
        if (lower) {
          const ik = this.solveIk(rig, part, lower, pose, [px, py], parentAngle, origin, overrides)
          if (ik) {
            rot = ik.upper
            solved.set(lower.name, ik.lower)
          }
        }
      }
      if (state.worldRot !== null) rot = state.worldRot - parentAngle
      const squash = Math.max(-0.9, Math.min(0.9, state.squash))
      const local = multiply(rotation(rot), [(part.scale[0] * state.sx) / (1 - squash), 0, 0, part.scale[1] * state.sy * (1 - squash)])
      const matrix = multiply(parentMatrix, local)
      const angle = (Math.atan2(matrix[2], matrix[0]) * 180) / Math.PI
      const points: Record<string, Vec2> = {}
      for (const [name, p] of Object.entries(part.points)) {
        const [dx, dy] = apply(matrix, p[0] - pivot[0], p[1] - pivot[1])
        points[name] = [px + dx, py + dy]
      }
      const visible = state.visible && state.opacity > 0
      out[part.name] = { pivot: [px, py], angle, matrix, visible, points }
    }
    return out
  }

  /** End of a part in its own coordinates relative to its pivot: point "end", its only child's joint, or the far edge of its image. */
  partEnd(rig: RigDoc, part: RigPart, image: PixelImage | null, pivot: Vec2 = partPivot(part, image)): Vec2 {
    const end = part.points.end
    if (end) return [end[0] - pivot[0], end[1] - pivot[1]]
    const kids = rig.parts.filter((p) => p.parent === part.name)
    if (kids.length === 1) return kids[0]!.at
    if (!image) return [0, 0]
    return [image.width / 2 - pivot[0], image.height - pivot[1]]
  }

  private restEnds = new WeakMap<RigDoc, Map<string, Vec2>>()

  /** Where the end of a part is in the rest pose (frame coordinates). */
  restEnd(rig: RigDoc, part: RigPart, overrides?: RigOverrides): Vec2 {
    let ends = this.restEnds.get(rig)
    if (!ends) this.restEnds.set(rig, (ends = new Map()))
    let end = ends.get(part.name)
    if (!end) {
      const placed = this.place(rig, restPose(rig), overrides)[part.name]!
      const img = this.partImage(part, part.variant ?? null, overrides)
      const e = this.partEnd(rig, part, img, this.pivotOf(part, part.variant ?? null, overrides, img))
      const [dx, dy] = apply(placed.matrix, e[0], e[1])
      end = [placed.pivot[0] + dx, placed.pivot[1] + dy]
      ends.set(part.name, end)
    }
    return end
  }

  /** Analytic two-bone IK. Returns local rotations (degrees) of the upper and lower part. */
  private solveIk(rig: RigDoc, upper: RigPart, lower: RigPart, pose: Pose, at: Vec2, parentAngle: number, origin: Vec2, overrides?: RigOverrides): { upper: number; lower: number } | null {
    const ls = pose[lower.name]!
    // The target is an offset from where the chain's end is in the rest pose.
    const rest = this.restEnd(rig, lower, overrides)
    const target: Vec2 = [rest[0] + ls.reach![0], rest[1] + ls.reach![1]]
    void origin
    const bone1: Vec2 = [lower.at[0] + ls.x, lower.at[1] + ls.y]
    const bone2 = this.partEnd(rig, lower, this.partImage(lower, ls.variant, overrides))
    const l1 = Math.hypot(bone1[0], bone1[1])
    const l2 = Math.hypot(bone2[0], bone2[1])
    if (l1 < 1e-6 || l2 < 1e-6) return null
    const dx = target[0] - at[0]
    const dy = target[1] - at[1]
    const d = Math.min(l1 + l2 - 1e-4, Math.max(Math.abs(l1 - l2) + 1e-4, Math.hypot(dx, dy)))
    const cosA = Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)))
    const a = Math.acos(cosA)
    const theta1 = Math.atan2(dy, dx) - (ls.bend >= 0 ? 1 : -1) * a
    const ex = at[0] + Math.cos(theta1) * l1
    const ey = at[1] + Math.sin(theta1) * l1
    const theta2 = Math.atan2(target[1] - ey, target[0] - ex)
    const deg = (r: number) => (r * 180) / Math.PI
    const w1 = deg(theta1 - Math.atan2(bone1[1], bone1[0]))
    const w2 = deg(theta2 - Math.atan2(bone2[1], bone2[0]))
    return { upper: w1 - parentAngle, lower: w2 - w1 }
  }

  /** Composes one pose into a frame of `rig.size`. */
  compose(rig: RigDoc, pose: Pose, options: ComposeOptions = {}): ComposedFrame {
    const ex = this.expand(rig)
    if (ex.chains.length) {
      rig = ex.rig
      pose = withSegments(ex, pose)
    }
    const [w, h] = rig.size
    const color = createImage(w, h)
    const wantNormals = (options.normals ?? true) && rig.normals !== 'none'
    const normal = wantNormals ? createImage(w, h) : null
    const method: RotationMethod = options.method ?? (rig.style === 'pixel' ? 'clean' : 'smooth')
    const placed = this.place(rig, pose, options.overrides)
    // Owner of each frame pixel (part index + 1), for outlines.
    const owner = new Int16Array(w * h)
    const entries = rig.parts.map((part, i) => ({ part, i, order: pose[part.name]!.order, sort: ex.sortIndex[i] ?? i }))
    // Parts drawn with another (gear): just in front of or behind it, whatever order it is animated to.
    const entryOf = new Map(entries.map((e) => [e.part.name, e]))
    for (const e of entries) {
      const ref = e.part.drawWith ? entryOf.get(e.part.drawWith.part) : undefined
      if (!ref || ref === e || ref.part.drawWith) continue
      e.order = ref.order
      e.sort = ref.sort + (e.part.drawWith!.behind ? -0.4 : 0.4) + e.i / 1e6
    }
    const drawOrder = entries.filter(({ part }) => placed[part.name]!.visible).sort((a, b) => a.order - b.order || a.sort - b.sort)
    const mode = rig.outline.mode
    const outlineRgb = parseHex(rig.outline.color)
    const innerRgb = parseHex(rig.outline.inner ?? rig.outline.color)
    const related = (a: number, b: number) => {
      const pa = rig.parts[a]!
      const pb = rig.parts[b]!
      return pa.parent === pb.name || pb.parent === pa.name
    }

    // Tint, opacity and flash apply down the tree.
    const looks = new Map<string, { tint: [number, number, number] | null; alpha: number; flash: number }>()
    for (const part of treeOrder(rig.parts)) {
      const state = pose[part.name]!
      const parent = part.parent ? looks.get(part.parent) : undefined
      const own = state.tint ? parseHex(state.tint) : null
      const tint = own && parent?.tint ? ([(own[0] * parent.tint[0]) / 255, (own[1] * parent.tint[1]) / 255, (own[2] * parent.tint[2]) / 255] as [number, number, number]) : (own ?? parent?.tint ?? null)
      looks.set(part.name, {
        tint,
        alpha: Math.max(0, Math.min(1, state.opacity)) * (parent?.alpha ?? 1),
        flash: Math.max(state.flash, parent?.flash ?? 0),
      })
    }
    const subtree = (name: string): string[] => [name, ...rig.parts.filter((c) => c.parent === name).flatMap((c) => subtree(c.name))]
    const indexOf = new Map(rig.parts.map((part, i) => [part.name, i]))

    const hiddenParts = options.overrides?.hidden?.length ? new Set(options.overrides.hidden) : null
    const draw = (part: RigPart, i: number, at: Vec2, matrix: Mat2, smear: number) => {
      if (hiddenParts?.has(part.name)) return
      const state = pose[part.name]!
      const image = this.partImage(part, state.variant, options.overrides)
      if (!image) return
      const pivot = this.pivotOf(part, state.variant, options.overrides, image)
      const r = (smear === 0 && part.flex && rig.style === 'smooth' ? this.flexed(rig, part, image, pivot, placed, state.breath ?? 0) : null) ?? this.raster(image, pivot, at, matrix, method)
      if (!r) return
      const look = looks.get(part.name)!
      const tint = look.tint
      const alpha = look.alpha
      // Smear copies are lightened a little so the arc reads as motion.
      const flash = smear > 0 ? Math.max(look.flash, 0.3) : look.flash
      if (mode === 'parts' && part.outline && smear === 0) this.outlineRaster(r, color, owner, i, related, outlineRgb, innerRgb)
      const normalSrc = normal && r.index ? this.partNormal(part, state.variant, image, rig, options.overrides) : null
      const nm = normalSrc ? normalMatrix(matrix) : null
      for (let y = 0; y < r.height; y++) {
        const fy = r.y + y
        if (fy < 0 || fy >= h) continue
        for (let x = 0; x < r.width; x++) {
          const fx = r.x + x
          if (fx < 0 || fx >= w) continue
          const s = (y * r.width + x) * 4
          let a = r.color[s + 3]!
          if (a === 0) continue
          a = Math.round(a * alpha)
          if (a === 0) continue
          let cr = r.color[s]!
          let cg = r.color[s + 1]!
          let cb = r.color[s + 2]!
          if (tint) {
            cr = Math.round((cr * tint[0]) / 255)
            cg = Math.round((cg * tint[1]) / 255)
            cb = Math.round((cb * tint[2]) / 255)
          }
          if (flash > 0) {
            cr = Math.round(cr + (255 - cr) * flash)
            cg = Math.round(cg + (255 - cg) * flash)
            cb = Math.round(cb + (255 - cb) * flash)
          }
          const d = (fy * w + fx) * 4
          blendPixel(color.data, d, cr, cg, cb, a)
          if (a >= 128) owner[fy * w + fx] = i + 1
          if (normal && nm && normalSrc && a >= 128) {
            const src = r.index![y * r.width + x]!
            if (src >= 0) transformNormal(normalSrc.data, src * 4, nm, normal.data, d)
          }
        }
      }
    }

    for (const { part, i } of drawOrder) {
      const state = pose[part.name]!
      const p = placed[part.name]!
      if (state.smear !== 0) {
        // Copies of the part and everything it holds, turned back about its joint along the arc it came from.
        const steps = Math.max(1, Math.min(8, Math.ceil(Math.abs(state.smear) / 18)))
        const members = subtree(part.name).filter((n) => placed[n]!.visible)
        for (let k = steps; k >= 1; k--) {
          const turn = rotation((-state.smear * k) / (steps + 1))
          for (const name of members) {
            const q = placed[name]!
            const [dx, dy] = apply(turn, q.pivot[0] - p.pivot[0], q.pivot[1] - p.pivot[1])
            let px = p.pivot[0] + dx
            let py = p.pivot[1] + dy
            if (rig.style === 'pixel') {
              const fx = frac(q.pivot[0])
              const fy = frac(q.pivot[1])
              px = fx + Math.round(px - fx)
              py = fy + Math.round(py - fy)
            }
            const member = rig.parts[indexOf.get(name)!]!
            draw(member, indexOf.get(name)!, [px, py], multiply(turn, q.matrix), 1)
          }
        }
      }
      draw(part, i, p.pivot, p.matrix, 0)
    }

    if (mode === 'character') this.outlineCharacter(rig, color, owner, outlineRgb)
    if (normal) {
      if (options.quickNormals && rig.normals === 'parts') quickFinishNormals(color, normal)
      else this.finishNormals(rig, color, normal)
    }
    // Segments of chains belong to their chain's part (editors pick the part).
    if (ex.chains.length) for (let i = 0; i < owner.length; i++) if (owner[i]! > 0) owner[i] = ex.source[owner[i]! - 1]! + 1
    return { color, normal, parts: placed, owner }
  }

  /** A smooth part bent at its joints (flex.ts), or null to draw it rigid. */
  private flexed(rig: RigDoc, part: RigPart, image: PixelImage, pivot: Vec2, placed: Record<string, PlacedPart>, breath: number): Raster | null {
    const self = placed[part.name]
    if (!self || !part.flex) return null
    const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180
    const parentPart = part.parent ? rig.parts.find((p) => p.name === part.parent) : undefined
    const parentPlaced = parentPart ? placed[parentPart.name] : undefined
    const kids = rig.parts.filter((p) => p.parent === part.name && p.flex && placed[p.name])
    const { axis, length } = partAxis(rig, part, image, pivot)
    const kid = kids.length === 1 ? kids[0]! : null
    const input = {
      image,
      pivot,
      at: self.pivot,
      matrix: self.matrix,
      axis,
      length,
      soft: part.flex.soft,
      parent: parentPart && parentPlaced ? { delta: wrap(self.angle - parentPlaced.angle - part.rotation), full: !parentPart.flex } : null,
      child: kid ? { joint: placed[kid.name]!.pivot, delta: wrap(placed[kid.name]!.angle - self.angle - kid.rotation), t: (kid.at[0] * axis[0] + kid.at[1] * axis[1]) / Math.max(1e-6, length), soft: part.flex.soft } : null,
      breathe: (part.flex.breathe?.amount ?? 0) * breath,
    }
    return flexes(input) ? flexRaster(input) : null
  }

  /** `parts` outline: a ring around one part, drawn before it. No line over its parent or children. */
  private outlineRaster(r: Raster, color: PixelImage, owner: Int16Array, self: number, related: (a: number, b: number) => boolean, outline: [number, number, number], inner: [number, number, number]): void {
    const w = color.width
    const h = color.height
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < r.width && y < r.height && r.color[(y * r.width + x) * 4 + 3]! > 200
    for (let y = -1; y <= r.height; y++) {
      for (let x = -1; x <= r.width; x++) {
        if (solid(x, y)) continue
        if (!(solid(x + 1, y) || solid(x - 1, y) || solid(x, y + 1) || solid(x, y - 1))) continue
        const fx = r.x + x
        const fy = r.y + y
        if (fx < 0 || fy < 0 || fx >= w || fy >= h) continue
        const o = owner[fy * w + fx]!
        if (o > 0 && (o - 1 === self || related(o - 1, self))) continue
        const d = (fy * w + fx) * 4
        const c = color.data[d + 3]! > 0 ? inner : outline
        color.data[d] = c[0]
        color.data[d + 1] = c[1]
        color.data[d + 2] = c[2]
        color.data[d + 3] = 255
        owner[fy * w + fx] = self + 1
      }
    }
  }

  /** `character` outline: 1 px around the whole silhouette (4 neighbours), like hand-drawn sprites. */
  private outlineCharacter(rig: RigDoc, color: PixelImage, owner: Int16Array, rgb: [number, number, number]): void {
    const w = color.width
    const h = color.height
    const d = color.data
    const counts = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h || d[(y * w + x) * 4 + 3]! <= 200) return false
      const o = owner[y * w + x]!
      return o === 0 || rig.parts[o - 1]!.outline
    }
    const marks: number[] = []
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3]! > 0) continue
        if (counts(x + 1, y) || counts(x - 1, y) || counts(x, y + 1) || counts(x, y - 1)) marks.push(y * w + x)
        else if (rig.outline.corners && (counts(x + 1, y + 1) || counts(x - 1, y - 1) || counts(x - 1, y + 1) || counts(x + 1, y - 1))) marks.push(y * w + x)
      }
    }
    for (const i of marks) {
      d[i * 4] = rgb[0]
      d[i * 4 + 1] = rgb[1]
      d[i * 4 + 2] = rgb[2]
      d[i * 4 + 3] = 255
    }
  }

  /** Fills normals of pixels no part normal covered (outlines) from the silhouette, or derives them all. */
  private finishNormals(rig: RigDoc, color: PixelImage, normal: PixelImage): void {
    const whole = deriveNormals(color)
    const n = normal.data
    const c = color.data
    for (let i = 0; i < color.width * color.height; i++) {
      const o = i * 4
      if (c[o + 3]! === 0) {
        n[o] = 128
        n[o + 1] = 128
        n[o + 2] = 255
        n[o + 3] = 0
        continue
      }
      if (rig.normals === 'derived' || n[o + 3]! === 0) {
        n[o] = whole.data[o]!
        n[o + 1] = whole.data[o + 1]!
        n[o + 2] = whole.data[o + 2]!
      }
      n[o + 3] = 255
    }
  }

  /**
   * Composes every animation into a sheet (frame 0 = rest pose; identical
   * frames stored once). Animations whose definition, parts and images did
   * not change since the last call are taken from the cache.
   */
/**
   * Poses of every tick of an animation as seen from one direction: frames
   * expanded by their holds, layers resolved, springs simulated (they keep
   * moving while a pose is held). `frameOfTick[i]` is the animation frame a
   * tick shows.
   */
  animationTicks(rig: RigDoc, anim: RigAnimation, animations: Record<string, RigAnimation>, overrides?: RigOverrides, options: { view?: RigView | null; motion?: boolean } = {}): { poses: Pose[]; frameOfTick: number[] } {
    const frames = Math.max(1, Math.round(anim.frames))
    const frameOfTick: number[] = []
    for (let f = 0; f < frames; f++) for (let h = 0; h < Math.max(1, anim.holds?.[f] ?? 1); h++) frameOfTick.push(f)
    const byFrame = new Map<number, Pose>()
    const ex = this.expand(rig)
    const poses = frameOfTick.map((f) => {
      let pose = byFrame.get(f)
      if (!pose) byFrame.set(f, (pose = withSegments(ex, evaluateLayered(rig, anim, f, animations))))
      return JSON.parse(JSON.stringify(pose)) as Pose
    })
    applySprings(rig, anim, poses, {
      place: (pose) => this.place(rig, pose, overrides),
      end: (part) => {
        const image = this.partImage(part, part.variant ?? null, overrides)
        return this.partEnd(rig, part, image, this.pivotOf(part, part.variant ?? null, overrides, image))
      },
    })
    // Chains, stepping legs and breathing, as if moving at the animation's ground speed.
    if (options.motion !== false) applyMotion(this.motionContext(rig, overrides), anim, poses, options.view ?? null)
    return { poses, frameOfTick }
  }

  /**
   * Composes every animation into a sheet (frame 0 = rest pose; identical
   * frames stored once). Animations whose definition, parts and images did
   * not change since the last call are taken from the cache.
   *
   * Characters with facing directions get one clip per animation and
   * direction ("walk@up"), plus the plain name for the default direction.
   * Mirrored directions without their own overrides are not composed: they
   * are listed in `mirror` and drawn flipped by the sprite. `options.views`
   * composes only some directions (editor previews).
   */
  composeSheet(rig: RigDoc, animations: Record<string, RigAnimation> = rig.animations, options: SheetOptions = {}): ComposedSheet {
    const steps = this.composeSheetSteps(rig, animations, options)
    let step = steps.next()
    while (!step.done) step = steps.next()
    return step.value
  }

  /** Pause between clips without assembling partial sheets or losing layers and directional variants. */
  *composeSheetSteps(rig: RigDoc, animations: Record<string, RigAnimation>, options: SheetOptions): Generator<void, ComposedSheet> {
    const started = now()
    const wantNormals = (options.normals ?? true) && rig.normals !== 'none'
    // Everything except the animations themselves: any change here recomposes all.
    const base = JSON.stringify([rig.size, rig.origin, rig.style, rig.outline, rig.normals, rig.parts, rig.views ?? null, wantNormals, options.method ?? '', overridesKey(options.overrides)])
    const composed: string[] = []
    const reused: string[] = []
    const origin = rigOrigin(rig)
    const allViews = rigViews(rig)
    const first = defaultView(rig)
    const wanted = options.views ? allViews.filter((v) => options.views!.includes(v)) : allViews
    // Mirrored directions without overrides of their own are flipped by the sprite instead.
    const mirror: Record<string, string> = {}
    const drawn = new Set<RigView>()
    for (const view of wanted) {
      const { source, mirrored } = viewSource(rig, view)
      const own = rig.parts.some((p) => p.views?.[view]) || Object.keys(animations).some((k) => k.endsWith('@' + view))
      if (mirrored && !own) {
        mirror[view] = source
        drawn.add(source)
      } else drawn.add(view)
    }
    if (allViews.length) drawn.add(first)

    const renderClip = (name: string, anim: RigAnimation | null, view: RigView | null): CachedClip => {
      const layered = anim?.over ? JSON.stringify(animationForView(rig, animations, anim.over.animation, view ?? 'right') ?? null) : ''
      const key = base + (view ?? '') + JSON.stringify(anim) + layered
      const slot = `${name}|${view ?? ''}|${overridesKey(options.overrides)}`
      const cached = this.clips.get(slot)
      if (cached && cached.key === key) {
        if (name) reused.push(view ? `${name}@${view}` : name)
        return cached
      }
      const viewRig = view ? rigForView(rig, view) : rig
      const flip = view ? viewSource(rig, view).mirrored : false
      // Layers look up the animation they play over for this direction.
      const viewAnimations = view ? new Proxy(animations, { get: (t, k) => (typeof k === 'string' ? animationForView(rig, t, k, view) : undefined) }) : animations
      const ticks = anim ? this.animationTicks(viewRig, anim, viewAnimations, options.overrides, { view }) : { poses: [restPose(viewRig)], frameOfTick: [0] }
      const clip: CachedClip = { key, frames: [], normals: [], parts: [], frameOfTick: ticks.frameOfTick }
      for (const pose of ticks.poses) {
        const frame = this.compose(viewRig, pose, { ...options, normals: wantNormals })
        clip.frames.push(flip ? mirrorImage(frame.color, origin[0]) : frame.color)
        clip.normals.push(frame.normal && flip ? mirrorImage(frame.normal, origin[0], true) : frame.normal)
        clip.parts.push(flip ? mirrorPlacements(frame.parts, origin[0]) : frame.parts)
      }
      if (this.clips.size > 600) this.clips.clear()
      this.clips.set(slot, clip)
      if (name) composed.push(view ? `${name}@${view}` : name)
      return clip
    }

    const restView = allViews.length ? first : null
    const rest = renderClip('', null, restView)
    const names = allViews.length ? baseAnimationNames(animations) : Object.keys(animations).filter((k) => !k.includes('@'))
    const jobs: { clipName: string; anim: RigAnimation; clip: CachedClip }[] = []
    const restClips: { clipName: string; clip: CachedClip }[] = []
    if (allViews.length) {
      for (const view of drawn) {
        restClips.push({ clipName: restClipName(view), clip: view === restView ? rest : renderClip('', null, view) })
        for (const name of names) {
          const anim = animationForView(rig, animations, name, view)
          if (anim) {
            jobs.push({ clipName: viewAnimationName(name, view), anim, clip: renderClip(name, anim, view) })
            yield
          }
        }
      }
      // The plain names play the default direction.
      for (const name of names) {
        const anim = animationForView(rig, animations, name, first)
        if (anim) jobs.push({ clipName: name, anim, clip: renderClip(name, anim, first) })
      }
    } else {
      for (const name of names) {
        jobs.push({ clipName: name, anim: animations[name]!, clip: renderClip(name, animations[name]!, null) })
        yield
      }
    }

    // Dedupe identical frames (colour and normal).
    const unique: { color: PixelImage; normal: PixelImage | null; hash: number }[] = []
    const byHash = new Map<number, number[]>()
    const add = (color: PixelImage, normal: PixelImage | null): number => {
      const hash = normal ? hashImage(normal, hashImage(color)) : hashImage(color)
      for (const i of byHash.get(hash) ?? []) {
        const u = unique[i]!
        if (sameImage(u.color, color) && (!normal || !u.normal || sameImage(u.normal, normal))) return i
      }
      const i = unique.length
      unique.push({ color, normal, hash })
      byHash.set(hash, [...(byHash.get(hash) ?? []), i])
      return i
    }
    add(rest.frames[0]!, rest.normals[0]!)
    const clips: Record<string, ComposedClip> = {}
    for (const { clipName, clip } of restClips) clips[clipName] = { frames: [add(clip.frames[0]!, clip.normals[0]!)], fps: 1, loop: false, events: [], parts: clip.parts }
    for (const { clipName, anim, clip } of jobs) {
      const firstTick = new Map<number, number>()
      clip.frameOfTick.forEach((f, t) => {
        if (!firstTick.has(f)) firstTick.set(f, t)
      })
      clips[clipName] = {
        frames: clip.frames.map((f, i) => add(f, clip.normals[i]!)),
        fps: anim.fps,
        loop: anim.loop,
        events: anim.events.filter(([f]) => firstTick.has(f)).map(([f, n]) => [firstTick.get(f)!, n]),
        parts: clip.parts,
      }
    }

    const [fw, fh] = rig.size
    const columns = Math.max(1, Math.ceil(Math.sqrt(unique.length)))
    const rows = Math.ceil(unique.length / columns)
    const image = createImage(columns * fw, rows * fh)
    const normal = wantNormals ? createImage(columns * fw, rows * fh) : null
    unique.forEach((u, i) => {
      const ox = (i % columns) * fw
      const oy = Math.floor(i / columns) * fh
      copyInto(image, u.color, ox, oy)
      if (normal && u.normal) copyInto(normal, u.normal, ox, oy)
    })
    return {
      frameWidth: fw,
      frameHeight: fh,
      columns,
      frameCount: unique.length,
      image,
      normal,
      pivot: [origin[0] / fw, 1 - origin[1] / fh],
      origin,
      pixelsPerUnit: rig.pixelsPerUnit,
      smooth: rig.style === 'smooth',
      clips,
      rest: rest.parts[0]!,
      directions: wanted.filter((v) => !mirror[v]),
      mirror,
      defaultView: allViews.length ? first : null,
      stats: { ms: now() - started, composed, reused },
    }
  }
}

/** Fills normals no part covered from the silhouette's local slope (cheap; live frames). */
function quickFinishNormals(color: PixelImage, normal: PixelImage): void {
  const w = color.width
  const h = color.height
  const c = color.data
  const n = normal.data
  const alpha = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : c[(y * w + x) * 4 + 3]! / 255)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      if (c[o + 3]! === 0) {
        n[o] = 128
        n[o + 1] = 128
        n[o + 2] = 255
        n[o + 3] = 0
        continue
      }
      if (n[o + 3]! === 0) {
        // Slope away from the inside: x right, y up.
        const gx = alpha(x - 1, y) - alpha(x + 1, y)
        const gy = alpha(x, y + 1) - alpha(x, y - 1)
        const len = Math.hypot(gx * 0.8, gy * 0.8, 1)
        n[o] = Math.round(((gx * 0.8) / len) * 127.5 + 127.5)
        n[o + 1] = Math.round(((gy * 0.8) / len) * 127.5 + 127.5)
        n[o + 2] = Math.round((1 / len) * 127.5 + 127.5)
      }
      n[o + 3] = 255
    }
  }
}

function copyInto(dst: PixelImage, src: PixelImage, ox: number, oy: number): void {
  for (let y = 0; y < src.height; y++) {
    dst.data.set(src.data.subarray(y * src.width * 4, (y + 1) * src.width * 4), ((oy + y) * dst.width + ox) * 4)
  }
}

function overridesKey(overrides: RigOverrides | undefined): string {
  if (!overrides) return ''
  const images = overrides.images ? Object.entries(overrides.images).map(([k, v]) => [k, v ? idOf(v) : null]) : []
  return JSON.stringify([overrides.variants ?? {}, images, ...(overrides.hidden?.length ? [overrides.hidden] : [])])
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}
