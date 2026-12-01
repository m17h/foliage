/**
 * Joints in the running game (shared/joint/format.ts): Rapier impulse joints
 * made from `joint` components when a scene loads and when objects spawn,
 * removed when either side is destroyed, remade when a setting changes
 * (the editor during Play, `entity.joint.set`, `physics.connect`).
 *
 * Frames: the joint's frame on each body is chosen so the two coincide in
 * the world when the joint is made, so a hinge's angle and a slider's
 * position start at 0 wherever the objects stand, and limits, springs and
 * motors are measured from that start. The joint's X axis is the hinge or
 * slide axis. 2D scenes (planar physics) keep everything on the z = 0
 * plane: hinges turn around Z, slide axes and anchors lose their Z.
 *
 * Joints between bodies that do not move (static, kinematic) do nothing,
 * which is fine: a static post holding a dynamic plank is the usual case.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { MathUtils, Quaternion, Vector3 } from 'three'
import { jointOf, jointSettings, JointComponentSchema, resolveJointTarget, type JointComponent, type JointKind, type JointSettings } from '@shared/joint/format'
import type { Entity, JointApi, JointOptions } from '../api'
import type { BodyImpl, PhysicsEntity, PhysicsWorld } from './world'

/** What joints need to know about an entity (the runtime's entity). */
export interface JointEntity extends PhysicsEntity {
  readonly body: BodyImpl | null
  readonly components: Record<string, unknown>
}

export interface JointHost {
  readonly physics: PhysicsWorld
  /** A live entity by id. */
  entity(id: string): JointEntity | null
  warn(entity: JointEntity, message: string): void
}

/** Velocity motors hold their speed this firmly (Rapier's acceleration-based motor: strength is a real torque or force). */
const MOTOR_GAIN = 100
/** Spring-only joints (no motor): strong enough to hold any weight. */
const UNLIMITED = 1e9

const X = new Vector3(1, 0, 0)
const _a = new Vector3()
const _b = new Vector3()
const _q1 = new Quaternion()
const _q2 = new Quaternion()
const _qr = new Quaternion()

const vec = (v: { x: number; y: number; z: number }, out = new Vector3()) => out.set(v.x, v.y, v.z)
const quat = (r: { x: number; y: number; z: number; w: number }, out = new Quaternion()) => out.set(r.x, r.y, r.z, r.w)
const plain = (v: Vector3) => ({ x: v.x, y: v.y, z: v.z })
const plainQ = (q: Quaternion) => ({ x: q.x, y: q.y, z: q.z, w: q.w })

export class JointImpl implements JointApi {
  raw: RAPIER.ImpulseJoint | null = null
  /** The other side (null: the world). */
  targetEntity: JointEntity | null = null
  settings: JointSettings
  /** Joint frames in each body's space (1: the target or the world, 2: this object). */
  readonly anchor1 = new Vector3()
  readonly anchor2 = new Vector3()
  readonly frame1 = new Quaternion()
  readonly frame2 = new Quaternion()
  /** Broken for good (`break()`, or a side was destroyed). */
  broken = false
  /** 2D: the bodies this joint keeps on the plane itself (PhysicsWorld.holdOnPlane). */
  held: BodyImpl[] = []

  constructor(
    private readonly system: JointSystem,
    readonly owner: JointEntity,
    public component: JointComponent,
  ) {
    this.settings = jointSettings(component, system.host.physics.planar ? '2d' : '3d')
  }

  get kind(): JointKind {
    return this.settings.kind
  }

  get target(): Entity | null {
    return this.targetEntity?.api ?? null
  }

  get connected(): boolean {
    return !this.broken && !!this.raw && this.raw.isValid()
  }

  private bodies(): { b1: RAPIER.RigidBody; b2: RAPIER.RigidBody } | null {
    if (!this.connected) return null
    return { b1: this.raw!.body1(), b2: this.raw!.body2() }
  }

  get angle(): number {
    if (this.settings.kind !== 'hinge') return 0
    const bodies = this.bodies()
    if (!bodies) return 0
    // Relative rotation of the two joint frames; its turn around the frame's X axis.
    const f1 = quat(bodies.b1.rotation(), _q1).multiply(this.frame1)
    const f2 = quat(bodies.b2.rotation(), _q2).multiply(this.frame2)
    const rel = _qr.copy(f1).invert().multiply(f2)
    let angle = 2 * Math.atan2(rel.x, rel.w)
    if (angle > Math.PI) angle -= 2 * Math.PI
    if (angle < -Math.PI) angle += 2 * Math.PI
    return MathUtils.radToDeg(angle)
  }

  /** World positions of the two anchors. */
  anchors(a = new Vector3(), b = new Vector3()): [Vector3, Vector3] | null {
    const bodies = this.bodies()
    if (!bodies) return null
    a.copy(this.anchor1).applyQuaternion(quat(bodies.b1.rotation(), _q1)).add(vec(bodies.b1.translation(), _b))
    b.copy(this.anchor2).applyQuaternion(quat(bodies.b2.rotation(), _q2)).add(vec(bodies.b2.translation(), _b))
    return [a, b]
  }

  get position(): number {
    if (this.settings.kind !== 'slider') return 0
    const bodies = this.bodies()
    const ends = this.anchors(new Vector3(), new Vector3())
    if (!bodies || !ends) return 0
    const axis = _a.copy(X).applyQuaternion(quat(bodies.b1.rotation(), _q1).multiply(this.frame1))
    return ends[1].sub(ends[0]).dot(axis)
  }

  get distance(): number {
    const ends = this.anchors(new Vector3(), new Vector3())
    return ends ? ends[0].distanceTo(ends[1]) : 0
  }

  get motorSpeed(): number {
    return this.settings.motorSpeed
  }
  set motorSpeed(value: number) {
    if (!Number.isFinite(value)) throw new RangeError(`joint.motorSpeed must be a number (got ${String(value)}).`)
    this.change({ motorSpeed: value })
  }

  get motorStrength(): number {
    return this.settings.motorStrength
  }
  set motorStrength(value: number) {
    if (!(value >= 0)) throw new RangeError(`joint.motorStrength must be 0 or more (got ${String(value)}).`)
    this.change({ motorStrength: value })
  }

  get limits(): readonly [number, number] | null {
    return this.settings.limits
  }
  set limits(value: readonly [number, number] | null) {
    if (value !== null && (!Array.isArray(value) || value.length !== 2 || !(value[0] <= value[1]))) throw new RangeError('joint.limits must be [min, max] (min <= max) or null.')
    this.change({ limits: value ? [value[0], value[1]] : undefined })
  }

  set(settings: JointOptions): void {
    if (!settings || typeof settings !== 'object') throw new TypeError('joint.set(settings) needs an object like { motorSpeed: 90 } or { length: 3 }.')
    const { to, ...rest } = settings
    const patch: Record<string, unknown> = { ...rest }
    if (to !== undefined) patch.to = to === null ? null : typeof to === 'string' ? to : (to as Entity).id
    this.change(patch)
  }

  break(): void {
    this.broken = true
    this.system.remove(this)
  }

  /** Motor, spring and limit changes apply in place; anything else remakes the joint. */
  private change(patch: Record<string, unknown>): void {
    if (this.broken) return
    const next = { ...this.component, ...patch } as Record<string, unknown>
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    const parsed = JointComponentSchema.safeParse(next)
    if (!parsed.success) throw new TypeError(`joint.set: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'joint'}: ${i.message}`).join('; ')}`)
    const tuneOnly = Object.keys(patch).every((k) => ['motorSpeed', 'motorStrength', 'spring', 'damping', 'rest', 'limits'].includes(k))
    this.owner.components.joint = JSON.parse(JSON.stringify(parsed.data))
    this.component = parsed.data
    this.settings = jointSettings(parsed.data, this.system.host.physics.planar ? '2d' : '3d')
    if (tuneOnly && this.connected && (this.kind === 'hinge' || this.kind === 'slider')) {
      this.tune()
      this.raw!.body2().wakeUp()
      this.raw!.body1().wakeUp()
    } else this.system.rebuild(this)
  }

  /** Limits, motor and spring of a hinge or slider. */
  tune(): void {
    const raw = this.raw as RAPIER.UnitImpulseJoint | null
    if (!raw || (this.kind !== 'hinge' && this.kind !== 'slider')) return
    const s = this.settings
    const angular = this.kind === 'hinge'
    const unit = (v: number) => (angular ? MathUtils.degToRad(v) : v)
    if (s.limits) raw.setLimits(unit(s.limits[0]), unit(s.limits[1]))
    else if (raw.limitsEnabled()) raw.setLimits(-Infinity, Infinity)
    const motor = s.motorStrength > 0
    const spring = s.spring > 0
    raw.configureMotorModel(RAPIER.MotorModel.AccelerationBased)
    if (!motor && !spring) {
      raw.configureMotor(0, 0, 0, 0)
      raw.setMotorMaxForce(0)
      return
    }
    // A spring pulls to `rest`; a motor drives at `motorSpeed` (with a spring too: both, the spring's damping kept).
    const damping = (spring ? s.damping : 0) + (motor ? MOTOR_GAIN : 0)
    raw.configureMotor(spring ? unit(s.rest) : 0, motor ? unit(s.motorSpeed) : 0, spring ? s.spring : 0, damping)
    raw.setMotorMaxForce(motor ? s.motorStrength : UNLIMITED)
  }
}

export class JointSystem {
  /** Joints by the object that holds them. */
  readonly joints = new Map<JointEntity, JointImpl>()
  /** The world's anchor body (fixed, at the origin), made on first use. */
  private ground: RAPIER.RigidBody | null = null
  private readonly warned = new Set<string>()

  constructor(readonly host: JointHost) {}

  /** Makes the joints of newly created entities (after their bodies). `aliases`: original id -> new id of what was spawned with them. */
  created(entities: readonly JointEntity[], aliases?: ReadonlyMap<string, string>): void {
    for (const entity of entities) {
      const component = jointOf(entity.components)
      if (!component) continue
      const joint = new JointImpl(this, entity, component)
      // A joint inside what is spawned together names the new copy of its partner.
      const to = joint.settings.to
      if (to && aliases?.has(to)) {
        joint.settings.to = aliases.get(to)!
        joint.component = { ...joint.component, to: joint.settings.to }
        entity.components.joint = { ...(entity.components.joint as object), to: joint.settings.to }
      }
      this.joints.set(entity, joint)
      this.build(joint)
    }
  }

  /** The joint an object holds, or null. */
  of(entity: JointEntity): JointImpl | null {
    return this.joints.get(entity) ?? null
  }

  /** Connects an object (replacing a joint it has): `physics.connect`, the editor during Play. Null removes it. */
  set(entity: JointEntity, component: JointComponent | null): JointImpl | null {
    const old = this.joints.get(entity)
    if (old) {
      old.broken = true
      this.remove(old)
    }
    if (!component) {
      delete entity.components.joint
      return null
    }
    entity.components.joint = JSON.parse(JSON.stringify(component))
    const joint = new JointImpl(this, entity, component)
    this.joints.set(entity, joint)
    this.build(joint)
    return joint
  }

  /** `physics.connect(entity, settings)`: checks the settings like a scene file would. */
  connect(entity: Entity, options: JointOptions & { kind: string }): JointImpl {
    const owner = this.host.entity(entity.id)
    if (!owner || owner.api !== entity) throw new Error(`physics.connect: "${entity.name}" is not in the running scene (destroyed?).`)
    const { to, ...rest } = options
    const value: Record<string, unknown> = { ...rest }
    if (to !== undefined && to !== null) value.to = typeof to === 'string' ? to : (to as Entity).id
    for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key]
    const parsed = JointComponentSchema.safeParse(value)
    if (!parsed.success) throw new TypeError(`physics.connect: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'joint'}: ${i.message}`).join('; ')}`)
    return this.set(owner, parsed.data)!
  }

  /** An entity is about to be destroyed: every joint it holds or is held by lets go. */
  gone(entity: JointEntity): void {
    for (const joint of this.joints.values()) {
      if (joint.owner !== entity && joint.targetEntity !== entity) continue
      this.release(joint)
      joint.broken = true
    }
    this.joints.delete(entity)
  }

  /** Remakes a joint from its settings (where both sides are now). */
  rebuild(joint: JointImpl): void {
    this.release(joint)
    if (!joint.broken) this.build(joint)
  }

  remove(joint: JointImpl): void {
    this.release(joint)
    if (this.joints.get(joint.owner) === joint) this.joints.delete(joint.owner)
  }

  private release(joint: JointImpl): void {
    const raw = joint.raw
    joint.raw = null
    if (raw && raw.isValid()) {
      this.host.physics.world.removeImpulseJoint(raw, true)
    }
    for (const body of joint.held) this.host.physics.holdOnPlane(body, -1)
    joint.held = []
  }

  private warnOnce(entity: JointEntity, key: string, message: string): void {
    const k = `${entity.id}|${key}`
    if (this.warned.has(k)) return
    this.warned.add(k)
    this.host.warn(entity, message)
  }

  private groundBody(): RAPIER.RigidBody {
    if (!this.ground || !this.ground.isValid()) this.ground = this.host.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    return this.ground
  }

  /** Creates the Rapier joint for its settings and both sides' poses now. */
  build(joint: JointImpl): void {
    const { physics } = this.host
    const owner = joint.owner
    const s = joint.settings
    if (owner.destroyed) return
    const body2 = owner.body
    if (!body2) {
      this.warnOnce(owner, 'body', `has a joint but no physics body, so it is not connected. Give it a body (Physics, usually dynamic) and a collider.`)
      return
    }
    let target: JointEntity | null = null
    if (s.to) {
      const id = resolveJointTarget(owner.id, s.to, (id) => this.host.entity(id) !== null)
      target = id ? this.host.entity(id) : null
      if (!target) {
        this.warnOnce(owner, `to:${s.to}`, `has a joint to "${s.to}", but there is no object with that id, so it is not connected. Pick what it connects to in its Joint settings (or leave it empty to hold it to the world).`)
        return
      }
      if (target === owner) {
        this.warnOnce(owner, 'self', 'has a joint to itself, which does nothing. Pick another object, or none to hold it to the world.')
        return
      }
    }
    joint.targetEntity = target
    const planar = physics.planar
    const raw2 = body2.raw
    const p2 = vec(raw2.translation())
    const q2 = quat(raw2.rotation())
    const scale2 = body2.syncedScale
    // This object's anchor in its body's space (anchors scale with the object; bodies have no scale).
    joint.anchor2.set(s.anchor[0] * scale2.x, s.anchor[1] * scale2.y, planar ? 0 : s.anchor[2] * scale2.z)
    const world = joint.anchor2.clone().applyQuaternion(q2).add(p2)
    if (planar) world.z = 0
    // The other side: the target's body, else the world (a target without physics holds like the world, where it is).
    let raw1: RAPIER.RigidBody
    let ownAnchor1 = false
    const body1 = target?.body ?? null
    if (body1) {
      raw1 = body1.raw
      if (s.targetAnchor) {
        const sc = body1.syncedScale
        joint.anchor1.set(s.targetAnchor[0] * sc.x, s.targetAnchor[1] * sc.y, planar ? 0 : s.targetAnchor[2] * sc.z)
        ownAnchor1 = true
      }
    } else {
      raw1 = this.groundBody()
      if (s.targetAnchor && !target) {
        joint.anchor1.set(s.targetAnchor[0], s.targetAnchor[1], planar ? 0 : s.targetAnchor[2])
        ownAnchor1 = true
      } else if (s.targetAnchor && target) {
        // A target without physics: its anchor in its own space, placed in the world where it is now.
        target.object3D.updateWorldMatrix(true, false)
        const point = new Vector3(s.targetAnchor[0], s.targetAnchor[1], s.targetAnchor[2]).applyMatrix4(target.object3D.matrixWorld)
        joint.anchor1.set(point.x, point.y, planar ? 0 : point.z)
        ownAnchor1 = true
      }
    }
    const p1 = vec(raw1.translation())
    const q1 = quat(raw1.rotation())
    const q1inv = q1.clone().invert()
    if (!ownAnchor1) {
      // Ropes and springs to an object tie to its origin; everything else meets where this anchor is now.
      if (body1 && (s.kind === 'rope' || s.kind === 'spring')) joint.anchor1.set(0, 0, 0)
      else joint.anchor1.copy(world).sub(p1).applyQuaternion(q1inv)
    }
    // The joint frame: X along the axis, the same in the world on both sides now.
    let axisWorld: Vector3
    if (planar && s.kind === 'hinge') axisWorld = new Vector3(0, 0, 1)
    else {
      axisWorld = new Vector3(s.axis[0], s.axis[1], s.axis[2]).applyQuaternion(q2)
      if (planar) axisWorld.z = 0
      if (axisWorld.lengthSq() < 1e-12) axisWorld.set(1, 0, 0)
      axisWorld.normalize()
    }
    const frameWorld = new Quaternion().setFromUnitVectors(X, axisWorld)
    joint.frame2.copy(q2).invert().multiply(frameWorld)
    joint.frame1.copy(q1inv).multiply(frameWorld)
    const a1 = plain(joint.anchor1)
    const a2 = plain(joint.anchor2)
    const at1 = joint.anchor1.clone().applyQuaternion(q1).add(p1)
    const length = s.length ?? Math.max(0.001, at1.distanceTo(world))
    let data: RAPIER.JointData
    switch (s.kind) {
      case 'hinge':
        data = RAPIER.JointData.revolute(a1, a2, plain(X))
        break
      case 'slider':
        data = RAPIER.JointData.prismatic(a1, a2, plain(X))
        break
      case 'rope':
        data = RAPIER.JointData.rope(length, a1, a2)
        break
      case 'spring':
        data = RAPIER.JointData.spring(length, s.spring, s.damping, a1, a2)
        break
      case 'ball':
        data = RAPIER.JointData.spherical(a1, a2)
        break
      case 'fixed':
        data = RAPIER.JointData.fixed(a1, plainQ(joint.frame1), a2, plainQ(joint.frame2))
        break
    }
    const raw = physics.world.createImpulseJoint(data, raw1, raw2, true)
    if (s.kind === 'hinge' || s.kind === 'slider') {
      raw.setLocalFrame1?.(a1, plainQ(joint.frame1))
      raw.setLocalFrame2?.(a2, plainQ(joint.frame2))
    }
    raw.setContactsEnabled(s.collide)
    joint.raw = raw
    if (physics.planar) {
      for (const body of [body2, body1]) {
        if (!body || body.kind !== 'dynamic') continue
        physics.holdOnPlane(body, 1)
        joint.held.push(body)
      }
    }
    joint.tune()
  }
}
