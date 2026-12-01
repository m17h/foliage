/**
 * Joints: an object with a physics body held to another object, or to a
 * fixed point in the world, by a hinge, a slider, a rope, a spring, a ball
 * joint or a weld. Swinging doors, chains, rope bridges, hanging lamps,
 * wrecking balls, see-saws, drawbridges and pendulums are a `joint`
 * component the user tunes in the inspector and drags in the view, instead
 * of physics code.
 *
 *   "joint": { "kind": "hinge", "to": "door-frame", "anchor": [-0.5, 0, 0] }
 *   "joint": { "kind": "rope", "anchor": [0, 0.5, 0], "length": 3 }
 *   "joint": { "kind": "slider", "to": "rail", "axis": [1, 0, 0], "limits": [0, 4], "motorSpeed": 1, "motorStrength": 50 }
 *
 * Anchors are in each object's own space (they scale and turn with it). The
 * other side's anchor (`targetAnchor`) is worked out where `anchor` is when
 * the game starts unless it is given, so "connect them where they are" needs
 * one point. Without `to`, the joint holds the object to the world
 * (`targetAnchor`, if given, is then a world point). Hinge angles, limits
 * and turning speeds are degrees; slider and rope values are meters.
 *
 * 2D scenes: physics runs on the z = 0 plane, so a hinge always turns
 * around Z, sliders and ropes stay in the plane and anchors' Z is ignored.
 *
 * Old projects may already keep their own data under `joint`: only an
 * object with a joint `kind` (or that names `to`, `anchor` or `axis`) is read
 * as a joint; anything else stays custom data (see `JointFieldSchema`).
 */
import { z } from 'zod'

export type JointPoint = [number, number, number]

export const JOINT_KINDS = ['hinge', 'slider', 'rope', 'spring', 'ball', 'fixed'] as const
export type JointKind = (typeof JOINT_KINDS)[number]

/** Other names people (and the AI) use for the same joints. */
export const JOINT_KIND_ALIASES: Record<string, JointKind> = {
  revolute: 'hinge',
  pin: 'hinge',
  prismatic: 'slider',
  distance: 'rope',
  chain: 'rope',
  spherical: 'ball',
  weld: 'fixed',
}

/** Plain words for each kind (inspector, Find, the AI's reference). */
export const JOINT_KIND_INFO: Record<JointKind, { label: string; hint: string }> = {
  hinge: { label: 'Hinge', hint: 'Turns around one axis: doors, see-saws, drawbridges, pendulums, wheels' },
  slider: { label: 'Slider', hint: 'Slides along one axis: sliding doors, pistons, lifts on a rail' },
  rope: { label: 'Rope', hint: 'Never further apart than its length; slack closer: ropes, chains, wrecking balls' },
  spring: { label: 'Spring', hint: 'Pulled back to its length, bouncing: bungees, springy lamps, soft links' },
  ball: { label: 'Ball', hint: 'Turns any way around one point: hanging lamps, chain links, ragdoll joints' },
  fixed: { label: 'Weld', hint: 'Holds the two together as they are: parts that break off later' },
}

/** Kinds that turn or slide along an axis (axis, limits, motor and spring settings apply). */
export const AXIS_KINDS: readonly JointKind[] = ['hinge', 'slider']

/** Zod 4 numbers are finite already (no Infinity or NaN). */
const finite = z.number()

/** A point or direction: [x, y, z], [x, y] (2D, z 0) or { x, y, z? }; always stored as [x, y, z]. */
const PointSchema = z
  .union([z.tuple([finite, finite, finite]), z.tuple([finite, finite]), z.object({ x: finite, y: finite, z: finite.optional() })])
  .transform((p): JointPoint => (Array.isArray(p) ? [p[0], p[1], p[2] ?? 0] : [p.x, p.y, p.z ?? 0]))

const KindSchema = z
  .string()
  .transform((value, ctx) => {
    const kind = value.trim().toLowerCase()
    if ((JOINT_KINDS as readonly string[]).includes(kind)) return kind as JointKind
    const alias = JOINT_KIND_ALIASES[kind]
    if (alias) return alias
    ctx.issues.push({ code: 'custom', message: `Unknown joint kind "${value}". Use one of: ${JOINT_KINDS.join(', ')}.`, input: value })
    return z.NEVER
  })

export const JointComponentSchema = z
  .looseObject({
    kind: KindSchema,
    /** Id of the object it is connected to; omitted or null: a fixed point in the world. */
    to: z.string().min(1).max(300).nullable().optional(),
    /** Where the joint is on this object, in its own space. Omitted: its origin. */
    anchor: PointSchema.optional(),
    /** Where the joint is on the other object (its own space), or a world point without `to`. Omitted: where `anchor` is at the start. */
    targetAnchor: PointSchema.optional(),
    /** Hinge: the axis it turns around; slider: the way it slides. This object's own space. Omitted: up (hinge), right (slider). 2D hinges always turn around Z. */
    axis: PointSchema.optional(),
    /** Hinge: [min, max] degrees from where it starts (within -180..180); slider: [min, max] meters. Omitted: free. */
    limits: z.tuple([finite, finite]).optional(),
    /** Hinge: degrees per second; slider: meters per second. Runs while `motorStrength` > 0. */
    motorSpeed: finite.optional(),
    /** How hard the motor drives (0: no motor). */
    motorStrength: z.number().min(0).optional(),
    /** Hinge, slider: how strongly it is pulled back to `rest` (0: not at all). Spring: how stiff the spring is. */
    spring: z.number().min(0).optional(),
    /** Slows the spring's bounce (omitted: a little bounce that settles). */
    damping: z.number().min(0).optional(),
    /** Hinge: the angle the spring pulls to (degrees); slider: the position (meters). */
    rest: finite.optional(),
    /** Rope: the longest it gets; spring: its relaxed length (meters). Omitted: the distance at the start. */
    length: z.number().positive().optional(),
    /** The two connected objects collide with each other (off: they pass through each other, which keeps chains calm). */
    collide: z.boolean().optional(),
  })
  .refine((j) => !j.limits || j.limits[0] <= j.limits[1], { message: 'limits must be [min, max] with min <= max.', path: ['limits'] })

export type JointComponent = z.output<typeof JointComponentSchema>

/** True for a value meant as a joint: a plain object with a `kind`, or that names `to`, `anchor` or `axis`. */
export function looksLikeJoint(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  if (typeof v.kind !== 'string') return false
  const kind = v.kind.trim().toLowerCase()
  return (JOINT_KINDS as readonly string[]).includes(kind) || kind in JOINT_KIND_ALIASES || 'to' in v || 'anchor' in v || 'axis' in v
}

/**
 * The scene's `joint` field: a joint is checked (its mistakes are reported);
 * anything that is not meant as one is kept untouched as custom data, so
 * projects that used the key for their own data keep loading.
 */
export const JointFieldSchema = z.unknown().transform((value, ctx) => {
  if (!looksLikeJoint(value)) return value
  const parsed = JointComponentSchema.safeParse(value)
  if (parsed.success) return parsed.data
  for (const issue of parsed.error.issues) ctx.issues.push({ ...issue, input: value } as never)
  return z.NEVER
})

/** The object's joint, or null when its `joint` is missing or not a joint. */
export function jointOf(components: Record<string, unknown> | undefined | null): JointComponent | null {
  const value = components?.joint
  if (!looksLikeJoint(value)) return null
  const parsed = JointComponentSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Every setting of a joint, defaults filled in. */
export interface JointSettings {
  kind: JointKind
  to: string | null
  anchor: JointPoint
  targetAnchor: JointPoint | null
  /** Length 1 (2D hinge: always [0, 0, 1] in world space, see `planarAxis`). */
  axis: JointPoint
  limits: [number, number] | null
  motorSpeed: number
  motorStrength: number
  spring: number
  damping: number
  rest: number
  length: number | null
  collide: boolean
}

/** Hinge limits are kept within this (degrees): a hinge turning further is free instead. */
export const HINGE_LIMIT = 180

const normalized = (v: JointPoint | undefined, fallback: JointPoint): JointPoint => {
  if (!v) return fallback
  const len = Math.hypot(v[0], v[1], v[2])
  return len > 1e-9 ? [v[0] / len, v[1] / len, v[2] / len] : fallback
}

/** Default damping for a spring of this stiffness: some bounce, settling within a few swings. */
export function defaultDamping(spring: number): number {
  return spring > 0 ? Math.sqrt(spring) : 0
}

/** A joint with its defaults filled in (`mode` 2d: anchors and axes on the plane, hinges around Z). */
export function jointSettings(joint: JointComponent, mode: '2d' | '3d' = '3d'): JointSettings {
  const flat = mode === '2d'
  const kind = joint.kind as JointKind
  const anchor: JointPoint = joint.anchor ? [joint.anchor[0], joint.anchor[1], flat ? 0 : joint.anchor[2]] : [0, 0, 0]
  const target: JointPoint | null = joint.targetAnchor ? [joint.targetAnchor[0], joint.targetAnchor[1], flat ? 0 : joint.targetAnchor[2]] : null
  let axis = normalized(joint.axis, kind === 'slider' ? [1, 0, 0] : flat ? [0, 0, 1] : [0, 1, 0])
  if (flat && kind === 'slider') axis = normalized([axis[0], axis[1], 0], [1, 0, 0])
  if (flat && kind === 'hinge') axis = [0, 0, 1]
  let limits: [number, number] | null = joint.limits ? [joint.limits[0], joint.limits[1]] : null
  if (limits && kind === 'hinge') limits = [Math.max(-HINGE_LIMIT, limits[0]), Math.min(HINGE_LIMIT, limits[1])]
  if (limits && limits[0] > limits[1]) limits = null
  const spring = joint.spring ?? (kind === 'spring' ? 30 : 0)
  return {
    kind,
    to: joint.to ?? null,
    anchor,
    targetAnchor: target,
    axis,
    limits,
    motorSpeed: joint.motorSpeed ?? 0,
    motorStrength: joint.motorStrength ?? 0,
    spring,
    damping: joint.damping ?? defaultDamping(spring),
    rest: joint.rest ?? 0,
    length: joint.length ?? null,
    collide: joint.collide ?? false,
  }
}

/**
 * The object a joint's `to` names, as it is found in a running scene or in
 * the editor: inside a copy of a reusable object (ids "<copy>/<part>") a
 * part of the same copy first (the object file's own ids), then the id as
 * written. Null when nothing has that id.
 */
export function resolveJointTarget(selfId: string, to: string, has: (id: string) => boolean): string | null {
  for (let i = selfId.lastIndexOf('/'); i > 0; i = selfId.lastIndexOf('/', i - 1)) {
    const candidate = `${selfId.slice(0, i)}/${to}`
    if (candidate !== selfId && has(candidate)) return candidate
  }
  return has(to) ? to : null
}

/** A new joint's starting settings (Add › Joint): a hinge to the world at the object's origin. */
export function defaultJoint(kind: JointKind = 'hinge'): JointComponent {
  return { kind } as JointComponent
}

/**
 * Copies made together (Duplicate, Paste): a joint naming another object
 * that was copied with it names that object's copy instead. Changes
 * `components` in place.
 */
export function remapJointTarget(components: Record<string, unknown>, ids: ReadonlyMap<string, string>): void {
  const joint = components.joint
  if (!looksLikeJoint(joint)) return
  const to = (joint as { to?: unknown }).to
  if (typeof to === 'string' && ids.has(to)) components.joint = { ...(joint as object), to: ids.get(to) }
}
