/**
 * Retargeting: plays a clip made for one skeleton on another.
 *
 *   const plan = planRetarget(libraryRig, modelRig, { sourceMap, targetMap })
 *   const clip = retargetClip(plan, libraryClip)       // tracks for the model's bones
 *
 * How (world-space rotation transfer with rest-pose correction):
 *  - bones are paired through the humanoid slots (skeleton.ts) on both
 *    sides, plus bones that simply share a name;
 *  - each paired bone takes the source bone's rotation *change from its rest
 *    pose*, in model space: target = Δsource · C · targetRest, where C turns
 *    the target bone onto the source's rest direction (an A-pose arm is
 *    lifted onto the library's T-pose before the motion is applied);
 *  - the hips (and root) move like the source's, scaled by the ratio of hip
 *    heights, so a short character takes shorter steps and stays on the
 *    ground;
 *  - feet are solved with two-bone IK onto the source's foot path (scaled
 *    the same way), which removes sliding and floating caused by different
 *    leg proportions; hands optionally too (two-handed holds);
 *  - when the two skeletons are the same (names, rest pose, lengths) the
 *    clip is used as it is.
 *
 * Pure: plain data in, plain data out; three.js is used for math only.
 */
import { Quaternion, Vector3 } from 'three'
import type { MotionClip, MotionTrack, Rig } from './glb'
import { HUMANOID_AIM, HUMANOID_PARENT, mapHumanoid, SLOT_GROUPS, type HumanoidMapping } from './skeleton'

export interface RetargetOptions {
  /** Feet: `ik` follows the source's foot path (default), `fk` copies leg rotations only. */
  feet?: 'ik' | 'fk'
  /** Hands: `fk` copies arm rotations (default), `ik` reaches the source's hand positions (two-handed holds). */
  hands?: 'ik' | 'fk'
  /** Hips: `scale` moves them by the ratio of hip heights (default), `keep` copies the source's movement in meters. */
  hips?: 'scale' | 'keep'
  /** Frames per second when the clip's tracks do not share key times. Default 30. */
  fps?: number
}

export type RetargetMode = 'same' | 'retarget' | 'names' | 'none'

export interface RetargetPair {
  source: number
  target: number
  slot: string | null
}

export interface RetargetReport {
  mode: RetargetMode
  /** What happens, in one plain sentence. */
  summary: string
  sourceScheme: string
  targetScheme: string
  /** Slots and how the model's bones were found: slot -> { bone, how, source bone }. */
  slots: { slot: string; target: string | null; source: string | null; how: string | null }[]
  /** Hip movement scale (model hip height / library hip height). */
  scale: number
  /** Degrees the library's facing was turned to match the model (0 when both follow glTF). */
  facingTurn: number
  /** Bones whose rest pose differs from the library's and is corrected, with the angle in degrees. */
  corrected: { bone: string; degrees: number }[]
  /** Plain warnings: "left arm not mapped (it will not move)", ... */
  warnings: string[]
  /** Model bones that receive motion. */
  driven: number
}

export interface RetargetPlan {
  source: Rig
  target: Rig
  sourceMap: HumanoidMapping
  targetMap: HumanoidMapping
  options: Required<RetargetOptions>
  mode: RetargetMode
  pairs: RetargetPair[]
  report: RetargetReport
  /** Internal precomputed data. */
  data: PlanData
}

interface RigData {
  parent: number[]
  restT: Vector3[]
  restR: Quaternion[]
  restS: Vector3[]
  /** Model-space rest rotation and position, and accumulated scale. */
  worldR: Quaternion[]
  worldP: Vector3[]
  worldS: Vector3[]
  index: Map<string, number>
}

interface PlanData {
  src: RigData
  dst: RigData
  /** Rotation turning the source's model space into the target's. */
  align: Quaternion
  alignInv: Quaternion
  /** Per target node: rest correction C (null = none) for paired nodes. */
  correction: (Quaternion | null)[]
  /** Per target node: paired source node (-1 none). */
  sourceOf: number[]
  /** Target nodes whose position follows the source (hips, root): source node index. */
  movers: { target: number; source: number }[]
  groundS: Vector3
  groundT: Vector3
  scale: number
  legs: { thigh: number; calf: number; foot: number; srcFoot: number; offset: Vector3; pole: Vector3 }[]
  arms: { thigh: number; calf: number; foot: number; srcFoot: number; offset: Vector3; pole: Vector3 }[]
}

const DEG = 180 / Math.PI

function rigData(rig: Rig): RigData {
  const n = rig.nodes.length
  const d: RigData = { parent: [], restT: [], restR: [], restS: [], worldR: [], worldP: [], worldS: [], index: new Map() }
  for (let i = 0; i < n; i++) {
    const node = rig.nodes[i]!
    d.parent[i] = node.parent
    d.restT[i] = new Vector3(...node.t)
    d.restR[i] = new Quaternion(...node.r).normalize()
    d.restS[i] = new Vector3(...node.s)
    d.index.set(node.name, i)
    const p = node.parent
    if (p < 0) {
      d.worldR[i] = d.restR[i]!.clone()
      d.worldP[i] = d.restT[i]!.clone()
      d.worldS[i] = d.restS[i]!.clone()
    } else {
      d.worldR[i] = d.worldR[p]!.clone().multiply(d.restR[i]!)
      d.worldP[i] = d.restT[i]!.clone().multiply(d.worldS[p]!).applyQuaternion(d.worldR[p]!).add(d.worldP[p]!)
      d.worldS[i] = d.worldS[p]!.clone().multiply(d.restS[i]!)
    }
  }
  return d
}

/** A rotation turning `from`'s basis into `to`'s (both orthonormal: left, up). */
function basisRotation(fromLeft: Vector3, fromUp: Vector3, toLeft: Vector3, toUp: Vector3): Quaternion {
  const basis = (left: Vector3, up: Vector3) => {
    const u = up.clone().normalize()
    const l = left.clone().sub(u.clone().multiplyScalar(left.dot(u))).normalize()
    const f = new Vector3().crossVectors(l, u)
    const m = new Quaternion()
    // Rotation matrix with columns l, u, f.
    const e = [l.x, l.y, l.z, u.x, u.y, u.z, f.x, f.y, f.z]
    const trace = e[0]! + e[4]! + e[8]!
    // Matrix is column-major: m00 = e0, m10 = e1, m20 = e2, m01 = e3, ...
    const m00 = e[0]!, m10 = e[1]!, m20 = e[2]!, m01 = e[3]!, m11 = e[4]!, m21 = e[5]!, m02 = e[6]!, m12 = e[7]!, m22 = e[8]!
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1)
      m.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s)
    } else if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
      m.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s)
    } else if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
      m.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s)
    } else {
      const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
      m.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s)
    }
    return m.normalize()
  }
  const a = basis(fromLeft, fromUp)
  const b = basis(toLeft, toUp)
  return b.multiply(a.invert())
}

function angleOf(q: Quaternion): number {
  return 2 * Math.acos(Math.min(1, Math.abs(q.w))) * DEG
}

/** Plans how clips of `source` play on `target`. Mappings are computed when not given. */
export function planRetarget(
  source: Rig,
  target: Rig,
  options: RetargetOptions & { sourceMap?: HumanoidMapping; targetMap?: HumanoidMapping } = {},
): RetargetPlan {
  const opts: Required<RetargetOptions> = { feet: options.feet ?? 'ik', hands: options.hands ?? 'fk', hips: options.hips ?? 'scale', fps: options.fps ?? 30 }
  const sourceMap = options.sourceMap ?? mapHumanoid(source)
  const targetMap = options.targetMap ?? mapHumanoid(target)
  const src = rigData(source)
  const dst = rigData(target)
  const warnings: string[] = []
  const humanoid = sourceMap.humanoid && targetMap.humanoid

  // Pairs: slots first, then shared names.
  const pairs: RetargetPair[] = []
  const pairedT = new Set<number>()
  const pairedS = new Set<number>()
  const slotRows: RetargetReport['slots'] = []
  if (humanoid) {
    for (const g of SLOT_GROUPS) {
      for (const slot of g.slots) {
        const tName = targetMap.slots[slot] ?? null
        const sName = sourceMap.slots[slot] ?? null
        if (!tName && !sName) continue
        slotRows.push({ slot, target: tName, source: sName, how: tName ? (targetMap.how[slot] ?? null) : null })
        if (!tName || !sName) continue
        const t = dst.index.get(tName)
        const s = src.index.get(sName)
        if (t === undefined || s === undefined || pairedT.has(t) || pairedS.has(s)) continue
        pairs.push({ source: s, target: t, slot })
        pairedT.add(t)
        pairedS.add(s)
      }
    }
    // The root slot (not in SLOT_GROUPS).
    const tRoot = targetMap.slots.root ? dst.index.get(targetMap.slots.root) : undefined
    const sRoot = sourceMap.slots.root ? src.index.get(sourceMap.slots.root) : undefined
    if (tRoot !== undefined && sRoot !== undefined && !pairedT.has(tRoot) && !pairedS.has(sRoot)) {
      pairs.push({ source: sRoot, target: tRoot, slot: 'root' })
      pairedT.add(tRoot)
      pairedS.add(sRoot)
    }
  }
  target.nodes.forEach((node, t) => {
    if (pairedT.has(t) || !node.bone) return
    const s = src.index.get(node.name)
    if (s === undefined || pairedS.has(s) || !source.nodes[s]!.bone) return
    pairs.push({ source: s, target: t, slot: null })
    pairedT.add(t)
    pairedS.add(s)
  })

  // Same skeleton: same paired names, same rest rotations and lengths.
  const same =
    pairs.length > 0 &&
    pairs.every((p) => source.nodes[p.source]!.name === target.nodes[p.target]!.name) &&
    pairs.every((p) => src.restR[p.source]!.angleTo(dst.restR[p.target]!) < 0.5 / DEG && src.restT[p.source]!.distanceTo(dst.restT[p.target]!) <= 0.01 * Math.max(0.01, src.restT[p.source]!.length()))

  const sourceOf = target.nodes.map(() => -1)
  for (const p of pairs) sourceOf[p.target] = p.source
  const correction: (Quaternion | null)[] = target.nodes.map(() => null)
  const corrected: RetargetReport['corrected'] = []
  let align = new Quaternion()
  let scale = 1
  const movers: PlanData['movers'] = []
  const groundS = new Vector3()
  const groundT = new Vector3()
  const legs: PlanData['legs'] = []
  const arms: PlanData['arms'] = []
  let mode: RetargetMode = pairs.length === 0 ? 'none' : same ? 'same' : humanoid ? 'retarget' : 'names'

  const slotT = (slot: string) => (targetMap.slots[slot] ? dst.index.get(targetMap.slots[slot]!) : undefined)
  const slotS = (slot: string) => (sourceMap.slots[slot] ? src.index.get(sourceMap.slots[slot]!) : undefined)

  if (mode === 'retarget') {
    // Facing: left/up bases of both rest poses.
    const side = (d: RigData, get: (s: string) => number | undefined) => {
      const l = get('upperarm_l') ?? get('thigh_l')
      const r = get('upperarm_r') ?? get('thigh_r')
      const hips = get('pelvis')!
      const top = get('Head') ?? get('neck_01') ?? get('spine_03') ?? get('spine_01')!
      const left = l !== undefined && r !== undefined ? d.worldP[l]!.clone().sub(d.worldP[r]!) : new Vector3(1, 0, 0)
      const up = d.worldP[top]!.clone().sub(d.worldP[hips]!)
      return { left, up }
    }
    const a = side(src, slotS)
    const b = side(dst, slotT)
    align = basisRotation(a.left, a.up, b.left, b.up)
    if (angleOf(align) < 10) align.identity()

    // Ground and hip heights.
    const ground = (d: RigData, get: (s: string) => number | undefined) => {
      const hips = d.worldP[get('pelvis')!]!
      let low = Infinity
      for (const s of ['foot_l', 'foot_r', 'ball_l', 'ball_r']) {
        const i = get(s)
        if (i !== undefined) low = Math.min(low, d.worldP[i]!.y)
      }
      if (!Number.isFinite(low)) low = Math.min(0, hips.y)
      return new Vector3(hips.x, low, hips.z)
    }
    groundS.copy(ground(src, slotS))
    groundT.copy(ground(dst, slotT))
    const hs = src.worldP[slotS('pelvis')!]!.y - groundS.y
    const ht = dst.worldP[slotT('pelvis')!]!.y - groundT.y
    scale = opts.hips === 'keep' || !(hs > 1e-4) || !(ht > 1e-4) ? 1 : ht / hs

    // Rest correction per paired bone: turn the target bone onto the source's rest direction.
    const corrOfSlot = new Map<string, Quaternion>()
    const order = [...pairs].sort((p, q) => p.target - q.target)
    for (const p of order) {
      const aim = p.slot ? HUMANOID_AIM[p.slot] : undefined
      const ta = aim ? slotT(aim) : undefined
      const sa = aim ? slotS(aim) : undefined
      let c: Quaternion | null = null
      if (ta !== undefined && sa !== undefined) {
        const dt = dst.worldP[ta]!.clone().sub(dst.worldP[p.target]!)
        const ds = src.worldP[sa]!.clone().sub(src.worldP[p.source]!).applyQuaternion(align)
        if (dt.lengthSq() > 1e-10 && ds.lengthSq() > 1e-10) {
          c = new Quaternion().setFromUnitVectors(dt.normalize(), ds.normalize())
          if (angleOf(c) < 2) c = null
        }
      } else {
        // No aim (hands without fingers, head, toes, unmapped helpers): inherit from the nearest paired ancestor.
        for (let q = target.nodes[p.target]!.parent; q >= 0; q = target.nodes[q]!.parent) {
          if (sourceOf[q]! >= 0) {
            c = correction[q] ? correction[q]!.clone() : null
            break
          }
        }
      }
      correction[p.target] = c
      if (c && p.slot) corrOfSlot.set(p.slot, c)
      if (c && angleOf(c) >= 5 && (p.slot ? HUMANOID_AIM[p.slot] : false)) corrected.push({ bone: target.nodes[p.target]!.name, degrees: Math.round(angleOf(c)) })
    }

    // Hips and root follow the source's position.
    for (const slot of ['root', 'pelvis']) {
      const t = slotT(slot)
      const s = slotS(slot)
      if (t !== undefined && s !== undefined) movers.push({ target: t, source: s })
    }
    // A target without a root bone: the hips carry the source root's travel (they follow the source hips in model space).

    const limb = (upper: string, lower: string, end: string, pole: Vector3) => {
      const a0 = slotT(upper)
      const b0 = slotT(lower)
      const c0 = slotT(end)
      const s0 = slotS(end)
      if (a0 === undefined || b0 === undefined || c0 === undefined || s0 === undefined || sourceOf[a0]! < 0 || sourceOf[b0]! < 0) return null
      // Constant offset so the end rests where it rests on the target: its own stance width, ankle height (big feet, thick soles).
      const restGoal = src.worldP[s0]!.clone().sub(groundS).applyQuaternion(align).multiplyScalar(scale).add(groundT)
      return { thigh: a0, calf: b0, foot: c0, srcFoot: s0, offset: dst.worldP[c0]!.clone().sub(restGoal), pole }
    }
    if (opts.feet === 'ik') {
      for (const s of ['l', 'r']) {
        const leg = limb(`thigh_${s}`, `calf_${s}`, `foot_${s}`, new Vector3(0, 0, 1))
        if (leg) legs.push(leg)
      }
    }
    if (opts.hands === 'ik') {
      for (const s of ['l', 'r']) {
        const arm = limb(`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, new Vector3(0, 0, -1))
        if (arm) arms.push(arm)
      }
    }
  }

  // Warnings: what will not move.
  if (mode === 'none') warnings.push('No bone of the model matches the library: nothing will move.')
  if (humanoid || targetMap.humanoid) for (const m of targetMap.missing) warnings.push(`${capital(m)} not mapped on the model (it will not move).`)
  if (humanoid) for (const m of sourceMap.missing) warnings.push(`The library has no ${m}: the model's ${m} keeps its rest pose.`)
  if (!humanoid && pairs.length > 0) {
    const unpaired = target.nodes.filter((n, i) => n.bone && sourceOf[i]! < 0).length
    if (!targetMap.humanoid || !sourceMap.humanoid) warnings.push(`${!targetMap.humanoid ? 'The model' : 'The library'} is not recognized as a humanoid: bones are matched by name only${unpaired ? ` (${unpaired} model bones have no match)` : ''}.`)
  }
  if (scale > 0 && mode === 'retarget' && (scale < 0.5 || scale > 2)) warnings.push(`The model's legs are ${scale < 1 ? 'much shorter' : 'much longer'} than the library's (×${scale.toFixed(2)}): steps are scaled to match.`)
  const armCorrection = corrected.find((c) => c.bone === targetMap.slots.upperarm_l || c.bone === targetMap.slots.upperarm_r)
  const facingTurn = Math.round(angleOf(align))
  const summary =
    mode === 'same'
      ? 'Same skeleton as the library: clips play exactly as made.'
      : mode === 'retarget'
        ? `${sourceMap.scheme === targetMap.scheme && corrected.length === 0 && facingTurn === 0 ? `Same skeleton as the library (${targetMap.scheme}), other proportions` : `Retargeted from ${sourceMap.scheme} to ${targetMap.scheme}`}: ${pairs.length} bones paired, steps ×${scale.toFixed(2)}${armCorrection ? `, arms corrected by ${armCorrection.degrees}° (different rest pose)` : ''}${opts.feet === 'ik' ? ', feet on the library\'s foot path' : ''}.`
        : mode === 'names'
          ? `Matched ${pairs.length} bones by name.`
          : 'Nothing matches.'
  const report: RetargetReport = {
    mode,
    summary,
    sourceScheme: sourceMap.scheme,
    targetScheme: targetMap.scheme,
    slots: slotRows,
    scale: Math.round(scale * 1000) / 1000,
    facingTurn,
    corrected,
    warnings,
    driven: pairs.length,
  }
  return {
    source,
    target,
    sourceMap,
    targetMap,
    options: opts,
    mode,
    pairs,
    report,
    data: { src, dst, align, alignInv: align.clone().invert(), correction, sourceOf, movers, groundS, groundT, scale, legs, arms },
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// --- sampling ------------------------------------------------------------------------------

/** Index of the last key at or before `t` (binary search). */
function keyIndex(times: Float32Array, t: number): number {
  let lo = 0
  let hi = times.length - 1
  if (t <= times[0]!) return 0
  if (t >= times[hi]!) return hi
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid]! <= t) lo = mid
    else hi = mid
  }
  return lo
}

const _qa = new Quaternion()
const _qb = new Quaternion()

function sampleQuat(track: MotionTrack, t: number, out: Quaternion): Quaternion {
  const i = keyIndex(track.times, t)
  const v = track.values
  out.set(v[i * 4]!, v[i * 4 + 1]!, v[i * 4 + 2]!, v[i * 4 + 3]!)
  const j = i + 1
  if (track.step || j >= track.times.length) return out.normalize()
  const t0 = track.times[i]!
  const t1 = track.times[j]!
  if (t <= t0 || t1 <= t0) return out.normalize()
  _qb.set(v[j * 4]!, v[j * 4 + 1]!, v[j * 4 + 2]!, v[j * 4 + 3]!)
  return out.slerp(_qb, Math.min(1, (t - t0) / (t1 - t0))).normalize()
}

function sampleVec(track: MotionTrack, t: number, out: Vector3): Vector3 {
  const i = keyIndex(track.times, t)
  const v = track.values
  out.set(v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!)
  const j = i + 1
  if (track.step || j >= track.times.length) return out
  const t0 = track.times[i]!
  const t1 = track.times[j]!
  if (t <= t0 || t1 <= t0) return out
  const k = Math.min(1, (t - t0) / (t1 - t0))
  return out.set(out.x + (v[j * 3]! - out.x) * k, out.y + (v[j * 3 + 1]! - out.y) * k, out.z + (v[j * 3 + 2]! - out.z) * k)
}

/** Key times shared by every track, or evenly spaced frames. */
function sampleTimes(clip: MotionClip, fps: number): Float32Array {
  const first = clip.tracks[0]?.times
  if (first && clip.tracks.every((t) => t.times.length === first.length && t.times[t.times.length - 1] === first[first.length - 1])) return first
  const n = Math.max(1, Math.round(clip.duration * fps))
  const out = new Float32Array(n + 1)
  for (let i = 0; i <= n; i++) out[i] = (clip.duration * i) / n
  return out
}

// --- the solver ------------------------------------------------------------------------------

/** The clip for the target's bones. Throws nothing; returns an empty clip when nothing pairs. */
export function retargetClip(plan: RetargetPlan, clip: MotionClip): MotionClip {
  if (plan.mode === 'none') return { name: clip.name, duration: clip.duration, tracks: [] }
  if (plan.mode === 'same') return clip
  if (plan.mode === 'names') return byName(plan, clip)
  return solve(plan, clip)
}

/** Shared names: rotations as they are; positions only for top bones and when they move. */
function byName(plan: RetargetPlan, clip: MotionClip): MotionClip {
  const tracks: MotionTrack[] = []
  const { src } = plan.data
  for (const track of clip.tracks) {
    const s = src.index.get(track.node)
    if (s === undefined) continue
    const pair = plan.pairs.find((p) => p.source === s)
    if (!pair) continue
    const name = plan.target.nodes[pair.target]!.name
    if (track.path === 'quaternion') tracks.push({ ...track, node: name })
    else if (track.path === 'position') {
      const top = plan.target.nodes[pair.target]!.parent < 0 || !plan.target.nodes[plan.target.nodes[pair.target]!.parent]!.bone
      if (top || moves(track)) tracks.push({ ...track, node: name })
    }
  }
  return { name: clip.name, duration: clip.duration, tracks }
}

function moves(track: MotionTrack): boolean {
  const v = track.values
  const size = track.path === 'quaternion' ? 4 : 3
  for (let i = size; i < v.length; i++) if (Math.abs(v[i]! - v[i % size]!) > 1e-5) return true
  return false
}

function solve(plan: RetargetPlan, clip: MotionClip): MotionClip {
  const { src, dst, align, alignInv, correction, sourceOf, movers, groundS, groundT, scale, legs, arms } = plan.data
  const ns = plan.source.nodes.length
  const nt = plan.target.nodes.length
  const times = sampleTimes(clip, plan.options.fps)
  const frames = times.length
  // Tracks by source node.
  const rotTrack: (MotionTrack | null)[] = new Array(ns).fill(null)
  const posTrack: (MotionTrack | null)[] = new Array(ns).fill(null)
  for (const track of clip.tracks) {
    const i = src.index.get(track.node)
    if (i === undefined) continue
    if (track.path === 'quaternion') rotTrack[i] = track
    else if (track.path === 'position') posTrack[i] = track
  }
  // Which source nodes we need (ancestors of paired ones).
  const need = new Uint8Array(ns)
  for (const p of plan.pairs) for (let i = p.source; i >= 0 && !need[i]; i = src.parent[i]!) need[i] = 1
  for (const l of [...legs, ...arms]) for (let i = l.srcFoot; i >= 0 && !need[i]; i = src.parent[i]!) need[i] = 1

  const driven = plan.pairs.map((p) => p.target).sort((a, b) => a - b)
  const outRot = new Map<number, Float32Array>(driven.map((t) => [t, new Float32Array(frames * 4)]))
  const outPos = new Map<number, Float32Array>(movers.map((m) => [m.target, new Float32Array(frames * 3)]))

  const sR = Array.from({ length: ns }, () => new Quaternion())
  const sP = Array.from({ length: ns }, () => new Vector3())
  const sS = Array.from({ length: ns }, () => new Vector3())
  const tR = Array.from({ length: nt }, () => new Quaternion())
  const tP = Array.from({ length: nt }, () => new Vector3())
  const tS = Array.from({ length: nt }, () => new Vector3())
  const local = Array.from({ length: nt }, () => new Quaternion())
  const localT = Array.from({ length: nt }, () => new Vector3())
  const tmpQ = new Quaternion()
  const tmpV = new Vector3()
  const delta = new Quaternion()
  const restInv = src.worldR.map((q) => q.clone().invert())

  for (let f = 0; f < frames; f++) {
    const t = times[f]!
    // Source pose (model space).
    for (let i = 0; i < ns; i++) {
      if (!need[i]) continue
      const p = src.parent[i]!
      const lr = rotTrack[i] ? sampleQuat(rotTrack[i]!, t, _qa) : src.restR[i]!
      const lt = posTrack[i] ? sampleVec(posTrack[i]!, t, tmpV) : src.restT[i]!
      if (p < 0) {
        sR[i]!.copy(lr)
        sP[i]!.copy(lt)
        sS[i]!.copy(src.restS[i]!)
      } else {
        sR[i]!.copy(sR[p]!).multiply(lr)
        sP[i]!.copy(lt).multiply(sS[p]!).applyQuaternion(sR[p]!).add(sP[p]!)
        sS[i]!.copy(sS[p]!).multiply(src.restS[i]!)
      }
    }
    // Target pose, parents first.
    for (let i = 0; i < nt; i++) {
      const p = dst.parent[i]!
      const s = sourceOf[i]!
      const parentR = p < 0 ? null : tR[p]!
      if (s >= 0) {
        // Δ = align · (sourceNow · sourceRest⁻¹) · align⁻¹; desired = Δ · C · targetRest.
        delta.copy(sR[s]!).multiply(restInv[s]!)
        delta.premultiply(align).multiply(alignInv)
        tmpQ.copy(dst.worldR[i]!)
        if (correction[i]) tmpQ.premultiply(correction[i]!)
        tmpQ.premultiply(delta)
        local[i]!.copy(parentR ? parentR.clone().invert().multiply(tmpQ) : tmpQ)
      } else local[i]!.copy(dst.restR[i]!)
      localT[i]!.copy(dst.restT[i]!)
      const mover = movers.find((m) => m.target === i)
      if (mover) {
        // Desired model-space position: ground + scale · align · (source - source ground).
        const want = sP[mover.source]!.clone().sub(groundS).applyQuaternion(align).multiplyScalar(scale).add(groundT)
        if (p < 0) localT[i]!.copy(want)
        else localT[i]!.copy(want.sub(tP[p]!).applyQuaternion(tR[p]!.clone().invert()).divide(tS[p]!))
      }
      if (p < 0) {
        tR[i]!.copy(local[i]!)
        tP[i]!.copy(localT[i]!)
        tS[i]!.copy(dst.restS[i]!)
      } else {
        tR[i]!.copy(tR[p]!).multiply(local[i]!)
        tP[i]!.copy(localT[i]!).multiply(tS[p]!).applyQuaternion(tR[p]!).add(tP[p]!)
        tS[i]!.copy(tS[p]!).multiply(dst.restS[i]!)
      }
    }
    // Two-bone IK onto the source's (scaled) foot and hand paths.
    for (const limb of [...legs, ...arms]) {
      const goal = sP[limb.srcFoot]!.clone().sub(groundS).applyQuaternion(align).multiplyScalar(scale).add(groundT)
      goal.add(limb.offset)
      twoBone(plan, limb.thigh, limb.calf, limb.foot, goal, limb.pole, tR, tP, local)
    }
    for (const i of driven) {
      const q = local[i]!
      const out = outRot.get(i)!
      // Keep consecutive keys on the same hemisphere (no flips when interpolating).
      if (f > 0 && out[(f - 1) * 4]! * q.x + out[(f - 1) * 4 + 1]! * q.y + out[(f - 1) * 4 + 2]! * q.z + out[(f - 1) * 4 + 3]! * q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w)
      out.set([q.x, q.y, q.z, q.w], f * 4)
    }
    for (const [i, out] of outPos) out.set([localT[i]!.x, localT[i]!.y, localT[i]!.z], f * 3)
  }
  const tracks: MotionTrack[] = []
  for (const i of driven) tracks.push({ node: plan.target.nodes[i]!.name, path: 'quaternion', times, values: outRot.get(i)! })
  for (const [i, values] of outPos) tracks.push({ node: plan.target.nodes[i]!.name, path: 'position', times, values })
  return { name: clip.name, duration: clip.duration, tracks }
}

/**
 * Analytic two-bone IK (upper a, lower b, end c) in model space: bends the
 * middle joint and swings the chain so c reaches `goal`; c keeps the world
 * rotation it had. Updates `local` (and world rotations/positions of a, b, c).
 */
function twoBone(plan: RetargetPlan, a: number, b: number, c: number, goal: Vector3, pole: Vector3, wr: Quaternion[], wp: Vector3[], local: Quaternion[]): void {
  const { dst } = plan.data
  const A = wp[a]!.clone()
  const B = wp[b]!.clone()
  const C = wp[c]!.clone()
  const endWorld = wr[c]!.clone()
  const la = B.distanceTo(A)
  const lb = C.distanceTo(B)
  if (la < 1e-6 || lb < 1e-6) return
  const eps = 1e-4
  const ac = C.clone().sub(A)
  const ab = B.clone().sub(A)
  const at = goal.clone().sub(A)
  const lat = Math.min(Math.max(at.length(), Math.abs(la - lb) + eps), la + lb - eps)
  const clamp = (x: number) => Math.min(1, Math.max(-1, x))
  const acN = ac.clone().normalize()
  const abN = ab.clone().normalize()
  const ac_ab_0 = Math.acos(clamp(acN.dot(abN)))
  const ba_bc_0 = Math.acos(clamp(A.clone().sub(B).normalize().dot(C.clone().sub(B).normalize())))
  const ac_ab_1 = Math.acos(clamp((lb * lb - la * la - lat * lat) / (-2 * la * lat)))
  const ba_bc_1 = Math.acos(clamp((lat * lat - la * la - lb * lb) / (-2 * la * lb)))
  let axis0 = new Vector3().crossVectors(ac, ab)
  if (axis0.lengthSq() < 1e-10) axis0 = new Vector3().crossVectors(ac, pole.clone().applyQuaternion(plan.data.align))
  if (axis0.lengthSq() < 1e-10) return
  axis0.normalize()
  const r0 = new Quaternion().setFromAxisAngle(axis0, ac_ab_1 - ac_ab_0)
  const r1 = new Quaternion().setFromAxisAngle(axis0, ba_bc_1 - ba_bc_0)
  // After bending, swing the chain so A->C points at the goal.
  const acBent = (() => {
    const B1 = A.clone().add(ab.clone().applyQuaternion(r0))
    const bc = C.clone().sub(B).applyQuaternion(r0).applyQuaternion(r1)
    return B1.add(bc).sub(A)
  })()
  const r2 = new Quaternion().setFromUnitVectors(acBent.normalize(), at.lengthSq() > 1e-12 ? at.clone().normalize() : acBent)
  const newA = r2.clone().multiply(r0).multiply(wr[a]!)
  const newB = r2.clone().multiply(r1).multiply(r0).multiply(wr[b]!)
  const pa = dst.parent[a]!
  const parentR = pa < 0 ? new Quaternion() : wr[pa]!
  local[a]!.copy(parentR.clone().invert().multiply(newA))
  // b's parent is a (or a chain through a: use b's actual parent world).
  const pb = dst.parent[b]!
  const parentB = pb === a ? newA : r2.clone().multiply(r0).multiply(wr[pb]!)
  local[b]!.copy(parentB.clone().invert().multiply(newB))
  const pc = dst.parent[c]!
  const parentC = pc === b ? newB : r2.clone().multiply(r1).multiply(r0).multiply(wr[pc]!)
  local[c]!.copy(parentC.clone().invert().multiply(endWorld))
  wr[a]!.copy(newA)
  wr[b]!.copy(newB)
  wp[b]!.copy(A.clone().add(ab.applyQuaternion(r0).applyQuaternion(r2)))
  wp[c]!.copy(A.clone().add(at.normalize().multiplyScalar(lat)))
}

/** Rest pose of a rig as plain local rotations (tests, previews). */
export function restLocals(rig: Rig): Quaternion[] {
  return rig.nodes.map((n) => new Quaternion(...n.r))
}

/** Model-space position of every node of `rig` for a clip at time `t` (tests, previews, facts). */
export function posedPositions(rig: Rig, clip: MotionClip | null, t: number): Vector3[] {
  const d = rigData(rig)
  const rot = new Map<string, MotionTrack>()
  const pos = new Map<string, MotionTrack>()
  for (const track of clip?.tracks ?? []) {
    if (track.path === 'quaternion') rot.set(track.node, track)
    else if (track.path === 'position') pos.set(track.node, track)
  }
  const R: Quaternion[] = []
  const P: Vector3[] = []
  const S: Vector3[] = []
  rig.nodes.forEach((n, i) => {
    const lr = rot.get(n.name) ? sampleQuat(rot.get(n.name)!, t, new Quaternion()) : d.restR[i]!
    const lt = pos.get(n.name) ? sampleVec(pos.get(n.name)!, t, new Vector3()) : d.restT[i]!
    const p = n.parent
    if (p < 0) {
      R[i] = lr.clone()
      P[i] = lt.clone()
      S[i] = d.restS[i]!.clone()
    } else {
      R[i] = R[p]!.clone().multiply(lr)
      P[i] = lt.clone().multiply(S[p]!).applyQuaternion(R[p]!).add(P[p]!)
      S[i] = S[p]!.clone().multiply(d.restS[i]!)
    }
  })
  return P
}

/** World rotations (model space) of every node for a clip at time `t`. */
export function posedRotations(rig: Rig, clip: MotionClip | null, t: number): Quaternion[] {
  const rot = new Map<string, MotionTrack>()
  for (const track of clip?.tracks ?? []) if (track.path === 'quaternion') rot.set(track.node, track)
  const R: Quaternion[] = []
  rig.nodes.forEach((n, i) => {
    const lr = rot.get(n.name) ? sampleQuat(rot.get(n.name)!, t, new Quaternion()) : new Quaternion(...n.r)
    R[i] = n.parent < 0 ? lr.clone() : R[n.parent]!.clone().multiply(lr)
  })
  return R
}

export { HUMANOID_PARENT }
