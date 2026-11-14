/**
 * Follow-through for chains (scarves, capes, tails, ears, hair): each part
 * with a `spring` is simulated as a weight on a stick hanging from its joint.
 * Its tip is pulled towards where the animation puts it, lags when the joint
 * moves, overshoots and settles; gravity pulls it down and the character's
 * own movement (the animation's `speed`) blows it back. The result is added
 * to the part's animated rotation, frame by frame, so the motion is baked
 * into the composed frames.
 *
 * Loops are simulated several cycles and the last one is kept, so the first
 * and last frames join up. Deterministic.
 */
import type { PlacedPart } from './compose'
import type { Pose } from './evaluate'
import type { RigAnimation, RigDoc, RigPart, Vec2 } from './format'

const SUBSTEPS = 6

export interface SpringContext {
  /** Places all parts for a pose (the composer's `place`). */
  place(pose: Pose): Record<string, PlacedPart>
  /** End of a part relative to its pivot, in its own coordinates. */
  end(part: RigPart): Vec2
}

const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180

/**
 * Adds spring offsets to the rotations of spring parts in `poses` (one pose
 * per tick of the animation, holds already expanded). Parents are solved
 * before children, so a chain whips.
 */
export function applySprings(rig: RigDoc, anim: RigAnimation | null, poses: Pose[], ctx: SpringContext): void {
  const springs = rig.parts.filter((p) => p.spring)
  if (!springs.length || !poses.length) return
  const order = new Map(rig.parts.map((p, i) => [p.name, i]))
  const depth = (p: RigPart) => {
    let d = 0
    let parent = p.parent
    while (parent && d < 50) {
      d++
      parent = rig.parts.find((x) => x.name === parent)?.parent ?? null
    }
    return d
  }
  springs.sort((a, b) => depth(a) - depth(b) || order.get(a.name)! - order.get(b.name)!)
  const fps = anim?.fps ?? 10
  const wind = anim?.speed ? -anim.speed / fps : 0
  const loop = anim?.loop ?? true
  const n = poses.length
  for (const part of springs) {
    const spring = part.spring!
    const e = ctx.end(part)
    const length = Math.hypot(e[0], e[1]) || 1
    // Joint and animated tip of every tick (placements include springs solved so far).
    const joints: Vec2[] = []
    const tips: Vec2[] = []
    const angles: number[] = []
    for (const pose of poses) {
      const placed = ctx.place(pose)[part.name]
      if (!placed) return
      const m = placed.matrix
      joints.push(placed.pivot)
      const tx = m[0] * e[0] + m[1] * e[1]
      const ty = m[2] * e[0] + m[3] * e[1]
      tips.push([placed.pivot[0] + tx, placed.pivot[1] + ty])
      angles.push((Math.atan2(ty, tx) * 180) / Math.PI)
    }
    let p: Vec2 = [...tips[0]!]
    let v: Vec2 = [0, 0]
    const cycles = loop && n > 1 ? 4 : 1
    const result = new Array<number>(n).fill(0)
    for (let c = 0; c < cycles; c++) {
      for (let i = 0; i < n; i++) {
        const next = loop ? (i + 1) % n : Math.min(n - 1, i + 1)
        for (let s = 0; s < SUBSTEPS; s++) {
          const u = s / SUBSTEPS
          const jx = joints[i]![0] + (joints[next]![0] - joints[i]![0]) * u
          const jy = joints[i]![1] + (joints[next]![1] - joints[i]![1]) * u
          const gx = tips[i]![0] + (tips[next]![0] - tips[i]![0]) * u
          const gy = tips[i]![1] + (tips[next]![1] - tips[i]![1]) * u
          const k = spring.stiffness / SUBSTEPS
          const damp = 1 - spring.damping / SUBSTEPS * 2
          v = [
            (v[0] + (gx - p[0]) * k + (wind * spring.drag * 0.15) / SUBSTEPS) * damp,
            (v[1] + (gy - p[1]) * k + spring.gravity / SUBSTEPS) * damp,
          ]
          p = [p[0] + v[0], p[1] + v[1]]
          // Keep the stick's length.
          const dx = p[0] - jx
          const dy = p[1] - jy
          const d = Math.hypot(dx, dy) || 1
          p = [jx + (dx / d) * length, jy + (dy / d) * length]
        }
        if (c === cycles - 1) {
          const j = joints[next]!
          const simulated = (Math.atan2(p[1] - j[1], p[0] - j[0]) * 180) / Math.PI
          result[next] = wrap(simulated - angles[next]!)
        }
      }
    }
    if (!loop) result[0] = 0
    // Pixel art: whole degrees are plenty; small jitters below a degree would only flicker.
    for (let i = 0; i < n; i++) poses[i]![part.name]!.rot += Math.round(result[i]!)
  }
}
