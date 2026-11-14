/**
 * The bones an animation stack drives on one model copy: their rest pose as
 * flat arrays, their names, and body-part masks derived from the engine's
 * humanoid slots (src/shared/motion/skeleton.ts) through the bone mapping,
 * so "upper body" means the same thing on the engine's skeleton, Mixamo,
 * Rigify or VRM. Bones the mapping does not name (twist bones, a weapon
 * bone) take the weight of their nearest mapped ancestor.
 */
import type { Object3D } from 'three'
import { mapHumanoid, type HumanoidMapping } from '@shared/motion'
import { rigFromObject } from '../motion'

/** Body parts a layer can be limited to. */
export const BODY_MASKS = ['full', 'upperBody', 'lowerBody', 'arms', 'leftArm', 'rightArm', 'head', 'spine'] as const
export type BodyMaskName = (typeof BODY_MASKS)[number]

/** A body part, bone names (each with everything under it), or bone weights 0..1 (each with everything under it). */
export type MaskInput = BodyMaskName | readonly string[] | Readonly<Record<string, number>>

/** Weight per humanoid slot for each named mask (slots not listed: 0; fingers follow their hand). */
const SLOT_WEIGHTS: Record<Exclude<BodyMaskName, 'full'>, Record<string, number>> = {
  upperBody: { spine_01: 0.6, spine_02: 0.9, spine_03: 1, neck_01: 1, Head: 1, clavicle_l: 1, upperarm_l: 1, lowerarm_l: 1, hand_l: 1, clavicle_r: 1, upperarm_r: 1, lowerarm_r: 1, hand_r: 1 },
  lowerBody: { root: 1, pelvis: 1, spine_01: 0.4, spine_02: 0.1, thigh_l: 1, calf_l: 1, foot_l: 1, ball_l: 1, thigh_r: 1, calf_r: 1, foot_r: 1, ball_r: 1 },
  arms: { clavicle_l: 1, upperarm_l: 1, lowerarm_l: 1, hand_l: 1, clavicle_r: 1, upperarm_r: 1, lowerarm_r: 1, hand_r: 1 },
  leftArm: { clavicle_l: 1, upperarm_l: 1, lowerarm_l: 1, hand_l: 1 },
  rightArm: { clavicle_r: 1, upperarm_r: 1, lowerarm_r: 1, hand_r: 1 },
  head: { neck_01: 0.5, Head: 1 },
  spine: { spine_01: 1, spine_02: 1, spine_03: 1 },
}

/** Slots whose bones count as legs for `layer.lowerBody` (the weight of the legs of an upper/full-body action). */
const LEG_SLOTS = ['root', 'pelvis', 'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r']

export class AnimRig {
  /** Driven objects (bones; every named node for models without a skeleton). */
  readonly nodes: Object3D[]
  readonly names: string[]
  readonly index = new Map<string, number>()
  readonly parent: Int32Array
  /** Rest pose: position (3), quaternion (4), scale (3) per node. */
  readonly restT: Float32Array
  readonly restR: Float32Array
  readonly restS: Float32Array
  readonly mapping: HumanoidMapping
  /** The skeleton is a humanoid: body-part masks mean what they say. */
  readonly humanoid: boolean
  /** Node index of each humanoid slot (absent when unmapped). */
  readonly slot = new Map<string, number>()
  private readonly masks = new Map<string, Float32Array>()
  readonly legs: Float32Array

  constructor(root: Object3D, mapping?: HumanoidMapping | null) {
    const nodes: Object3D[] = []
    root.traverse((o) => {
      if ((o as { isBone?: boolean }).isBone && o.name) nodes.push(o)
    })
    if (nodes.length === 0) root.traverse((o) => o !== root && o.name && nodes.push(o))
    this.nodes = nodes
    this.names = nodes.map((n) => n.name)
    nodes.forEach((n, i) => this.index.set(n.name, i))
    const n = nodes.length
    this.parent = new Int32Array(n).fill(-1)
    this.restT = new Float32Array(n * 3)
    this.restR = new Float32Array(n * 4)
    this.restS = new Float32Array(n * 3)
    const at = new Map(nodes.map((o, i) => [o, i]))
    nodes.forEach((o, i) => {
      let p = o.parent
      while (p && !at.has(p)) p = p.parent
      this.parent[i] = p ? at.get(p)! : -1
      o.position.toArray(this.restT, i * 3)
      o.quaternion.toArray(this.restR, i * 4)
      o.scale.toArray(this.restS, i * 3)
    })
    this.mapping = mapping ?? mapHumanoid(rigFromObject(root))
    this.humanoid = this.mapping.humanoid
    for (const [slot, bone] of Object.entries(this.mapping.slots)) {
      const i = this.index.get(bone)
      if (i !== undefined) this.slot.set(slot, i)
    }
    this.legs = this.fromSlots(Object.fromEntries(LEG_SLOTS.map((s) => [s, 1])), true)
  }

  get count(): number {
    return this.nodes.length
  }

  /** Index of a node by name (three's spelling or the file's), or -1. */
  find(name: string): number {
    return this.index.get(name) ?? this.index.get(name.replace(/[\s.:/[\]]/g, '')) ?? -1
  }

  /** Per-node weights 0..1 of a mask (cached for named masks). Non-humanoids get the whole body for body parts. */
  mask(input: MaskInput = 'full'): Float32Array {
    if (typeof input === 'string') {
      let cached = this.masks.get(input)
      if (!cached) {
        if (input === 'full' || !this.humanoid || !(input in SLOT_WEIGHTS)) cached = new Float32Array(this.count).fill(1)
        else cached = this.fromSlots(SLOT_WEIGHTS[input as Exclude<BodyMaskName, 'full'>], input === 'lowerBody')
        this.masks.set(input, cached)
      }
      return cached
    }
    const weights: Record<string, number> = Array.isArray(input) ? Object.fromEntries((input as readonly string[]).map((b) => [b, 1])) : (input as Record<string, number>)
    const out = new Float32Array(this.count).fill(-1)
    for (const [bone, w] of Object.entries(weights)) {
      const i = this.find(bone) >= 0 ? this.find(bone) : (this.slot.get(bone) ?? -1)
      if (i >= 0) out[i] = Math.min(1, Math.max(0, Number.isFinite(w) ? w : 0))
    }
    return this.inherit(out, 0)
  }

  /** Weights from humanoid slot weights; unmapped bones inherit from their nearest mapped ancestor. */
  private fromSlots(weights: Record<string, number>, rootsCount: boolean): Float32Array {
    const out = new Float32Array(this.count).fill(-1)
    for (const [slot, i] of this.slot) out[i] = weights[slot] ?? 0
    // Fingers follow their hand.
    for (const [slot, i] of this.slot) if (/^(thumb|index|middle|ring|pinky)_0\d_[lr]$/.test(slot)) out[i] = -1
    return this.inherit(out, rootsCount ? 1 : 0)
  }

  private inherit(out: Float32Array, rootValue: number): Float32Array {
    // Nodes are in traversal order (parents first).
    for (let i = 0; i < out.length; i++) {
      if (out[i]! >= 0) continue
      const p = this.parent[i]!
      out[i] = p >= 0 ? out[p]! : rootValue
    }
    return out
  }
}
