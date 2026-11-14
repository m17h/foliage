/**
 * What the editor shows of a character at one moment: the rig as seen from a
 * facing, the animation that plays there (and which file entry editing it
 * changes), poses per tick (holds, layers and springs included, as the game
 * gets them) and composed frames, cached per document so scrubbing and
 * playing recompose only what changed.
 */
import { RigComposer, type ComposedFrame, type PlacedPart, type RigImageLookup, type RigOverrides } from '@shared/rig/compose'
import { evaluateLayered, restPose, type Pose } from '@shared/rig/evaluate'
import { rigOrigin, splitAnimationName, viewAnimationName, type RigAnimation, type RigDoc, type RigView, type Vec2 } from '@shared/rig/format'
import { animationForView, baseAnimationNames, defaultView, mirrorImage, mirrorPlacements, rigForView, rigViews, viewSource } from '@shared/rig/views'

/** The facing shown (null for a side-view character without facings). */
export function shownView(doc: RigDoc, view: RigView | null): RigView | null {
  const views = rigViews(doc)
  if (!views.length) return null
  return view && views.includes(view) ? view : defaultView(doc)
}

/** The rig with a facing's part overrides applied (the source's for a mirrored facing). */
export function viewRigOf(doc: RigDoc, view: RigView | null): RigDoc {
  return view ? rigForView(doc, view) : doc
}

export function isMirrored(doc: RigDoc, view: RigView | null): boolean {
  return !!view && viewSource(doc, view).mirrored
}

/** The x a mirrored facing flips around (continuous coordinates). */
export function mirrorAxis(doc: RigDoc): number {
  return Math.round(rigOrigin(doc)[0] * 2) / 2
}

/** Animation names listed in the editor (one per animation, facings folded in). */
export function animationList(animations: Record<string, RigAnimation>): string[] {
  return baseAnimationNames(animations).filter((n) => !n.startsWith('_'))
}

/**
 * The animation entry edits go to when animating `name` facing `view`: the
 * facing's own version ("walk@up"), a mirrored facing's source version, or
 * the shared one ("walk").
 */
export function editTarget(doc: RigDoc, animations: Record<string, RigAnimation>, name: string, view: RigView | null): { key: string; own: boolean; perFacing: boolean } {
  if (view) {
    const own = viewAnimationName(name, view)
    if (animations[own]) return { key: own, own: !!doc.animations[own], perFacing: true }
    const { source, mirrored } = viewSource(doc, view)
    if (mirrored && animations[viewAnimationName(name, source)]) {
      const key = viewAnimationName(name, source)
      return { key, own: !!doc.animations[key], perFacing: true }
    }
  }
  return { key: name, own: !!doc.animations[name], perFacing: false }
}

/** The animation that plays for a name and facing. */
export function playedAnimation(doc: RigDoc, animations: Record<string, RigAnimation>, name: string | null, view: RigView | null): RigAnimation | null {
  if (!name) return null
  return (view ? animationForView(doc, animations, name, view) : animations[name]) ?? null
}

/** Animations as a facing sees them (layers look up their base for the same facing). */
export function viewAnimations(doc: RigDoc, animations: Record<string, RigAnimation>, view: RigView | null): Record<string, RigAnimation> {
  if (!view) return animations
  return new Proxy(animations, { get: (t, k) => (typeof k === 'string' ? animationForView(doc, t, k, view) : undefined) })
}

export interface Ticks {
  poses: Pose[]
  frameOfTick: number[]
  /** First tick of each frame. */
  tickOfFrame: number[]
}

/** A composed frame as the editor draws it (mirrored facings flipped). */
export interface ShownFrame {
  color: ComposedFrame['color']
  owner: Int16Array
  parts: Record<string, PlacedPart>
  /** Pose of the parts (values without springs) for posing. */
  pose: Pose
}

function flipOwner(owner: Int16Array, width: number, height: number, originX: number): Int16Array {
  const out = new Int16Array(owner.length)
  const axis = Math.round(originX * 2) - 1
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tx = axis - x
    if (tx >= 0 && tx < width) out[y * width + tx] = owner[y * width + x]!
  }
  return out
}

/**
 * Composes frames of one document for the editor. Make one per document
 * revision and image set (`key`); it caches ticks and frames.
 */
export class FrameSource {
  readonly composer: RigComposer
  private ticks = new Map<string, Ticks>()
  private frames = new Map<string, ShownFrame>()

  constructor(
    readonly doc: RigDoc,
    readonly animations: Record<string, RigAnimation>,
    readonly lookup: RigImageLookup,
    composer?: RigComposer,
  ) {
    this.composer = composer ?? new RigComposer(lookup)
  }

  ticksOf(anim: RigAnimation, view: RigView | null, name: string): Ticks {
    const key = `${name}|${view ?? ''}`
    let t = this.ticks.get(key)
    if (!t) {
      const rig = viewRigOf(this.doc, view)
      const r = this.composer.animationTicks(rig, anim, viewAnimations(this.doc, this.animations, view))
      const tickOfFrame: number[] = []
      r.frameOfTick.forEach((f, i) => {
        if (tickOfFrame[f] === undefined) tickOfFrame[f] = i
      })
      t = { ...r, tickOfFrame }
      this.ticks.set(key, t)
    }
    return t
  }

  /** The rest pose (anim null) or one tick of an animation, composed. */
  frame(view: RigView | null, anim: RigAnimation | null, name: string, tick: number, options: { overrides?: RigOverrides } = {}): ShownFrame {
    const key = `${name}|${view ?? ''}|${anim ? tick : 'rest'}|${JSON.stringify(options.overrides ?? null)}`
    let f = this.frames.get(key)
    if (f) return f
    const rig = viewRigOf(this.doc, view)
    let pose: Pose
    let valuePose: Pose
    if (!anim) {
      pose = restPose(rig)
      valuePose = pose
    } else {
      const ticks = this.ticksOf(anim, view, name)
      const t = Math.max(0, Math.min(ticks.poses.length - 1, tick))
      pose = ticks.poses[t]!
      valuePose = evaluateLayered(rig, anim, ticks.frameOfTick[t] ?? 0, viewAnimations(this.doc, this.animations, view))
    }
    const composed = this.composer.compose(rig, pose, { normals: false, overrides: options.overrides })
    const mirrored = isMirrored(this.doc, view)
    const originX = rigOrigin(this.doc)[0]
    f = mirrored
      ? { color: mirrorImage(composed.color, originX), owner: flipOwner(composed.owner, composed.color.width, composed.color.height, originX), parts: mirrorPlacements(composed.parts, originX), pose: valuePose }
      : { color: composed.color, owner: composed.owner, parts: composed.parts, pose: valuePose }
    if (this.frames.size > 400) this.frames.clear()
    this.frames.set(key, f)
    return f
  }

  /** One frame without simulating springs (fast: for live previews while dragging). */
  quick(view: RigView | null, anim: RigAnimation | null, frame: number): ShownFrame {
    const rig = viewRigOf(this.doc, view)
    const pose = anim ? evaluateLayered(rig, anim, frame, viewAnimations(this.doc, this.animations, view)) : restPose(rig)
    const composed = this.composer.compose(rig, pose, { normals: false })
    if (!isMirrored(this.doc, view)) return { color: composed.color, owner: composed.owner, parts: composed.parts, pose }
    const originX = rigOrigin(this.doc)[0]
    return { color: mirrorImage(composed.color, originX), owner: flipOwner(composed.owner, composed.color.width, composed.color.height, originX), parts: mirrorPlacements(composed.parts, originX), pose }
  }

  /** Placements without mirroring (for posing math, which works in the drawn facing's coordinates). */
  placeUnmirrored(view: RigView | null, anim: RigAnimation | null, name: string, tick: number): Record<string, PlacedPart> {
    const rig = viewRigOf(this.doc, view)
    if (!anim) return this.composer.place(rig, restPose(rig))
    const ticks = this.ticksOf(anim, view, name)
    return this.composer.place(rig, ticks.poses[Math.max(0, Math.min(ticks.poses.length - 1, tick))]!)
  }
}

/** Animation name without a facing suffix. */
export function baseName(key: string): string {
  return splitAnimationName(key).name
}

export type { Vec2 }
