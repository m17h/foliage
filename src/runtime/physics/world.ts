/**
 * Physics: the Rapier world, bodies and colliders created from `body` /
 * `collider` components, transform sync, collision events, queries and the
 * character controller.
 *
 * Transform rules (checked once per fixed step):
 *   dynamic    physics moves the entity. If game code changed the entity's
 *              transform since the last step, that is a teleport: the body
 *              jumps there (velocity kept).
 *   kinematic  follows the entity's transform (moved by game code); it pushes
 *              dynamic bodies but is not pushed back.
 *   static     follows the entity's transform when game code moves it; it
 *              never moves on its own.
 * A collider without a body gets a static body. Colliders scale with the
 * entity; a scale change rebuilds the shape.
 *
 * Planar mode (2D scenes): every body lives on the z = 0 plane of the physics
 * world whatever its entity's Z (Z is only draw order), dynamic bodies move
 * only along X and Y and turn only around Z, characters move in the plane,
 * and queries are projected onto the plane.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Object3D, Quaternion, Vector3, type BufferGeometry } from 'three'
import type { BodyComponent, BodyKind, ColliderComponent, MeshShape } from '@shared/scene'
import { BodyComponentSchema } from '@shared/scene'
import type { Body, Character, CharacterMoveOptions, CharacterOptions, Collider, Entity, JointApi, JointOptions, Physics, QueryOptions, RaycastHit } from '../api'
import type { JointSystem } from './joints'
import { planCollider, roundedBoxOf, type ColliderPlan, type ModelShape, type SpriteBox } from './colliders'
import { beginChains, matrixVersion, updateChain } from '../render/scan'

/** What physics needs to know about an entity. Implemented by the runtime's entity. */
export interface PhysicsEntity {
  readonly id: string
  readonly name: string
  readonly object3D: Object3D
  readonly active: boolean
  readonly destroyed: boolean
  readonly api: Entity
  meshComponent(): import('@shared/scene').MeshComponent | undefined
  /** The sprite's quad (local, before scale) for `auto` colliders, or null without a loaded sprite. */
  spriteBox(): SpriteBox | null
  /** The model's rest pose (local, before scale) for `auto` and `mesh` colliders, or null without a loaded model. */
  modelShape?(): ModelShape | null
}

let rapierReady: Promise<void> | null = null

/** Loads Rapier's WebAssembly once. */
export function initPhysics(): Promise<void> {
  rapierReady ??= RAPIER.init().then(() => undefined)
  return rapierReady
}

let warmed = false

/**
 * The first step of a page's first physics world takes 50 to 100 ms: the browser compiles Rapier's code as it is
 * first used. A small world used once while the scene's files are read takes that out of the first frame played.
 */
export function warmPhysics(): boolean {
  if (warmed || !rapierReady) return false
  warmed = true
  try {
    const world = new RAPIER.World({ x: 0, y: -10, z: 0 })
    const events = new RAPIER.EventQueue(true)
    const { ColliderDesc } = RAPIER
    world.createCollider(ColliderDesc.cuboid(20, 0.5, 20))
    world.createCollider(ColliderDesc.trimesh(new Float32Array([-9, 0.6, -9, 9, 0.6, -9, 0, 0.6, 9]), new Uint32Array([0, 2, 1])))
    const box = [-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0, 0.5, 0, 0, -0.5, 0.5]
    const shapes = [ColliderDesc.ball(0.5), ColliderDesc.cuboid(0.5, 0.5, 0.5), ColliderDesc.capsule(0.5, 0.3), ColliderDesc.cylinder(0.5, 0.3), ColliderDesc.convexHull(new Float32Array(box))]
    shapes.forEach((shape, i) => {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(i * 0.9 - 2, 0.9, 0))
      if (shape) world.createCollider(shape.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body)
    })
    const walker = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(4, 1.4, 0))
    const legs = world.createCollider(ColliderDesc.capsule(0.5, 0.3), walker)
    const controller = world.createCharacterController(0.01)
    for (let i = 0; i < 3; i++) {
      controller.computeColliderMovement(legs, { x: 0.1, y: -0.1, z: 0 })
      const move = controller.computedMovement()
      walker.setNextKinematicTranslation({ x: 4 + move.x, y: 1.4 + move.y, z: move.z })
      world.step(events)
      events.drainCollisionEvents(() => {})
    }
    world.castRay(new RAPIER.Ray({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }), 10, true)
    events.free()
    world.free()
    return true
  } catch {
    // Only a head start: the game's own world says what is wrong.
    return false
  }
}

const RIGID_BODY_TYPE: Record<BodyKind, RAPIER.RigidBodyType> = {
  dynamic: RAPIER.RigidBodyType.Dynamic,
  static: RAPIER.RigidBodyType.Fixed,
  kinematic: RAPIER.RigidBodyType.KinematicPositionBased,
}

/** Gap the character controller keeps between the character and the world, in meters. */
const CHARACTER_OFFSET = 0.02
/** Seconds after leaving the ground that a character still steps up (a step up takes a few moves). */
const STEP_GRACE = 0.1
/** Leeway (radians, 5°) over a character's steepest slope before ground is too steep to stand (and jump) on. */
const SLOPE_LEEWAY = 0.09
/** How fast a character slides off another one's head (m/s). */
const OFF_HEAD_SPEED = 3

const _pos = new Vector3()
const _quat = new Quaternion()
const _scale = new Vector3()
/** Tops found by `solidSpans`, per collider handle. */
const _spanTops = new Map<number, number>()
/** Seconds a 3D character keeps going with what it stood on after leaving it (riding). */
const RIDE_GRACE = 0.15
const _ridePos = new Vector3()
const _rideQuat = new Quaternion()
const _rideTurn = new Quaternion()
const _rideArm = new Vector3()
const _m = new Matrix4()
const _parentQuat = new Quaternion()
const _v = new Vector3()

/** Physics state of one entity. Implements the public `Body` and `Collider`. */
export class BodyImpl implements Body {
  readonly velocity = new Vector3()
  readonly angularVelocity = new Vector3()
  collider: ColliderImpl | null = null
  /** Values written by the last sync; a difference means game code changed them. */
  readonly syncedPosition = new Vector3()
  readonly syncedQuaternion = new Quaternion()
  readonly syncedWorldPosition = new Vector3()
  readonly syncedWorldQuaternion = new Quaternion()
  readonly syncedScale = new Vector3(1, 1, 1)
  readonly syncedVelocity = new Vector3()
  readonly syncedAngularVelocity = new Vector3()
  /** World matrix version (render/scan.ts) the synced values were read from; -1: read again. */
  syncedMatrixVersion = -1
  forced = false
  enabled = true
  character: CharacterImpl | null = null
  /**
   * A character put somewhere by hand (the editor's paused game): it shows exactly there, and its next move
   * first frees it from what it touches, as at the start of the game (`placeCharacter`).
   */
  unsettled = false
  /**
   * Render interpolation (local transform). `sim*` is the simulation state
   * after the last fixed step, `prev*` the state before it; between frames
   * the entity shows a blend of both (`shown*`).
   */
  readonly prevPosition = new Vector3()
  readonly prevQuaternion = new Quaternion()
  readonly simPosition = new Vector3()
  readonly simQuaternion = new Quaternion()
  readonly shownPosition = new Vector3()
  readonly shownQuaternion = new Quaternion()
  /** The entity currently shows the blended pose. */
  shown = false
  /** At least one fixed step ran since the body was created. */
  stepped = false
  /** Jump to the current pose instead of blending from the previous one (teleport, spawn, enable). */
  snap = true
  private _kind: BodyKind
  private _mass: number
  private _lockRotation: boolean

  constructor(
    readonly physics: PhysicsWorld,
    readonly entity: PhysicsEntity,
    readonly raw: RAPIER.RigidBody,
    component: BodyComponent,
  ) {
    this._kind = component.kind
    this._mass = component.mass
    this._lockRotation = component.lockRotation
  }

  get kind(): BodyKind {
    return this._kind
  }
  set kind(kind: BodyKind) {
    if (!(kind in RIGID_BODY_TYPE)) throw new TypeError(`body.kind must be "dynamic", "kinematic" or "static" (got ${String(kind)}).`)
    if (kind === this._kind) return
    if (this.character && kind === 'dynamic') throw new Error(`Entity "${this.entity.name}" is a character; its body must stay kinematic.`)
    this._kind = kind
    this.raw.setBodyType(RIGID_BODY_TYPE[kind], true)
    this.physics.markTeleport(this)
  }

  get mass(): number {
    return this._mass
  }
  set mass(mass: number) {
    if (!(mass > 0)) throw new RangeError(`body.mass must be a positive number of kilograms (got ${String(mass)}).`)
    this._mass = mass
    this.collider?.raw.setMass(mass)
  }

  get gravityScale(): number {
    return this.raw.gravityScale()
  }
  set gravityScale(value: number) {
    this.raw.setGravityScale(value, true)
  }

  get linearDamping(): number {
    return this.raw.linearDamping()
  }
  set linearDamping(value: number) {
    this.raw.setLinearDamping(Math.max(0, value))
  }

  get angularDamping(): number {
    return this.raw.angularDamping()
  }
  set angularDamping(value: number) {
    this.raw.setAngularDamping(Math.max(0, value))
  }

  get lockRotation(): boolean {
    return this._lockRotation
  }
  set lockRotation(value: boolean) {
    this._lockRotation = value
    this.physics.applyRotationLock(this)
  }

  get sleeping(): boolean {
    return this.raw.isSleeping()
  }

  wakeUp(): void {
    this.raw.wakeUp()
  }

  /** Applies pending velocity writes so an impulse adds to them. */
  private flushVelocity(): void {
    this.physics.planarizeVelocity(this)
    if (!this.velocity.equals(this.syncedVelocity)) this.raw.setLinvel(this.velocity, true)
    if (!this.angularVelocity.equals(this.syncedAngularVelocity)) this.raw.setAngvel(this.angularVelocity, true)
  }

  private readVelocity(): void {
    const v = this.raw.linvel()
    this.velocity.set(v.x, v.y, v.z)
    this.syncedVelocity.copy(this.velocity)
    const w = this.raw.angvel()
    this.angularVelocity.set(w.x, w.y, w.z)
    this.syncedAngularVelocity.copy(this.angularVelocity)
  }

  applyImpulse(impulse: Vector3, worldPoint?: Vector3): void {
    this.flushVelocity()
    if (worldPoint) this.raw.applyImpulseAtPoint(impulse, worldPoint, true)
    else this.raw.applyImpulse(impulse, true)
    this.readVelocity()
  }

  applyForce(force: Vector3, worldPoint?: Vector3): void {
    if (worldPoint) this.raw.addForceAtPoint(force, worldPoint, true)
    else this.raw.addForce(force, true)
    this.forced = true
  }

  applyTorqueImpulse(impulse: Vector3): void {
    this.flushVelocity()
    this.raw.applyTorqueImpulse(impulse, true)
    this.readVelocity()
  }

  teleport(position: Vector3, rotation?: Quaternion): void {
    const object = this.entity.object3D
    const parent = object.parent
    if (parent && !isIdentityRoot(parent)) {
      parent.updateWorldMatrix(true, false)
      object.position.copy(parent.worldToLocal(_v.copy(position)))
      if (rotation) object.quaternion.copy(parent.getWorldQuaternion(_parentQuat).invert().multiply(rotation))
    } else {
      object.position.copy(position)
      if (rotation) object.quaternion.copy(rotation)
    }
    object.updateMatrixWorld(true)
    this.physics.applyEntityPose(this)
  }

  stop(): void {
    this.velocity.set(0, 0, 0)
    this.angularVelocity.set(0, 0, 0)
    this.raw.setLinvel(this.velocity, true)
    this.raw.setAngvel(this.angularVelocity, true)
    this.syncedVelocity.set(0, 0, 0)
    this.syncedAngularVelocity.set(0, 0, 0)
  }
}

/** True for parents whose world matrix is the identity (the scene and the entity root group). */
function isIdentityRoot(object: Object3D): boolean {
  return object.userData.identityRoot === true
}

export class ColliderImpl implements Collider {
  constructor(
    public raw: RAPIER.Collider,
    public shape: Collider['shape'],
    readonly component: ColliderComponent,
  ) {}

  get trigger(): boolean {
    return this.raw.isSensor()
  }
  set trigger(value: boolean) {
    this.component.trigger = value
    this.raw.setSensor(value)
  }

  get friction(): number {
    return this.raw.friction()
  }
  set friction(value: number) {
    this.component.friction = Math.max(0, value)
    this.raw.setFriction(this.component.friction)
  }

  get bounciness(): number {
    return this.raw.restitution()
  }
  set bounciness(value: number) {
    this.component.bounciness = Math.min(1, Math.max(0, value))
    this.raw.setRestitution(this.component.bounciness)
  }
}

/**
 * Besides the default pairs (dynamic with anything), kinematic bodies also
 * interact with static and kinematic ones, so characters (kinematic) touch
 * static triggers and walls. Static-static pairs never report.
 */
const COLLISION_TYPES =
  RAPIER.ActiveCollisionTypes.DEFAULT | RAPIER.ActiveCollisionTypes.KINEMATIC_FIXED | RAPIER.ActiveCollisionTypes.KINEMATIC_KINEMATIC

export class CharacterImpl implements Character {
  grounded = false
  /** Its collider is a box with edges rounded this much (meters) instead of its own shape; null: its own shape. */
  roundedBox: number | null = null
  readonly velocity = new Vector3()
  private readonly desired = new Vector3()
  /** 3D: whether it may stand (and jump) on other characters' heads (see CharacterOptions.standOnCharacters). */
  private standOnCharacters = false
  /** 3D: the widest sidestep (m) it takes round something met head-on (see CharacterOptions.slipAround). */
  private slipAround = 0
  /** Up component of the steepest ground it stands on (see configure). */
  private flattest = Math.cos(Math.PI / 4 + 0.09)
  /** Sliding off another character's head: the horizontal push still to apply (m/s). */
  private readonly offHead = new Vector3()
  /** Its step settings (null: it never steps up). */
  private autostep: { step: number; minWidth: number } | null = null
  /** Where its collider's center and its origin ended its last move (3D; for turning swings). */
  private lastCenter: { x: number; y: number; z: number } | null = null
  private lastOrigin: { x: number; y: number; z: number } | null = null
  /** Seconds since it last stood on ground (3D). */
  private sinceGround = 0
  /** 3D: the moving (non-static) body it stood on after its last move, and where that body was then. */
  private ride: { body: BodyImpl; pos: Vector3; quat: Quaternion } | null = null
  /** The collider `supportUnder` found holding it up (3D). */
  private support: RAPIER.Collider | null = null
  /** Whether autostep is on in the controller now (null: not set yet). */
  private stepping: boolean | null = null

  constructor(
    private readonly physics: PhysicsWorld,
    readonly body: BodyImpl,
    readonly raw: RAPIER.KinematicCharacterController,
  ) {}

  get entity(): Entity {
    return this.body.entity.api
  }

  configure(options: CharacterOptions): void {
    const step = options.stepHeight ?? 0.35
    const slope = options.maxSlope ?? Math.PI / 4
    const snap = options.snapToGround ?? 0.3
    // Room needed on top of a step before stepping up. A sliver (5 cm) let the round bottom roll over the
    // rest of an edge, so a 0.35 m step height climbed 0.5 m benches, and made it hang at some steps it
    // should take; about its own radius (at most 0.2 m: stair treads are deeper) climbs cleanly.
    const shape = this.body.collider?.raw.shape as { radius?: number; halfExtents?: { x: number; z: number } } | undefined
    const half = shape?.radius ?? (shape?.halfExtents ? Math.min(shape.halfExtents.x, shape.halfExtents.z) : 0.3)
    // 2D keeps its tuned sliver (its platformer is stress-tested on tile steps with it).
    const minWidth = options.stepMinWidth ?? (this.physics.planar ? 0.05 : Math.min(0.2, Math.max(0.05, half)))
    this.autostep = step > 0 ? { step, minWidth } : null
    this.stepping = null
    this.raw.setMaxSlopeClimbAngle(slope)
    this.raw.setMinSlopeSlideAngle(Math.min(Math.PI / 2, slope + 0.05))
    if (snap > 0) this.raw.enableSnapToGround(snap)
    else this.raw.disableSnapToGround()
    this.raw.setApplyImpulsesToDynamicBodies(options.pushBodies ?? true)
    this.raw.setCharacterMass(this.body.mass)
    this.standOnCharacters = options.standOnCharacters ?? false
    this.slipAround = Math.max(0, options.slipAround ?? 0)
    // What faces up less than this is too steep to stand on (a little leeway over its steepest slope).
    this.flattest = Math.cos(Math.min(Math.PI / 2, slope + SLOPE_LEEWAY))
  }

  move(velocity: Vector3, dt: number, options?: CharacterMoveOptions): void {
    const body = this.body
    const collider = body.collider
    if (!collider || body.entity.destroyed || !body.entity.active || !(dt > 0)) return
    const planar = this.physics.planar
    // 3D: carried by what it stands on (a moving platform, a lift, a turning disc): moved along with it
    // directly, before its own move (through the controller, the platform's motion counts as a collision:
    // the carry came out doubled or stopped). Its body goes along too, so it is not pushed out of what it
    // stands on as if game code had put it there (it bounced).
    const carry = planar ? null : this.rideCarry()
    if (carry) {
      this.physics.syncCharacterStart(body)
      this.physics.moveCharacterBy(body, carry)
      const t = body.raw.translation()
      body.raw.setTranslation({ x: t.x + carry.x, y: t.y + carry.y, z: t.z + carry.z }, true)
      this.physics.world.propagateModifiedBodyPositionsToColliders()
      if (this.lastOrigin) this.lastOrigin = { x: this.lastOrigin.x + carry.x, y: this.lastOrigin.y + carry.y, z: this.lastOrigin.z + carry.z }
      if (this.lastCenter) this.lastCenter = { x: this.lastCenter.x + carry.x, y: this.lastCenter.y + carry.y, z: this.lastCenter.z + carry.z }
    }
    this.physics.syncCharacterStart(body)
    if (!planar) this.blockTurnSwing(collider.raw)
    this.desired.copy(velocity).multiplyScalar(dt)
    if (this.offHead.lengthSq() > 0) this.desired.addScaledVector(this.offHead, dt)
    if (planar) this.desired.z = 0
    const through = options?.passThrough
    const filter = through
      ? (other: RAPIER.Collider) => {
          const owner = this.physics.bodyOfCollider(other)
          return !owner || !through(owner.entity.api)
        }
      : undefined
    // Steps up only from the ground (or just after: a step up is done over a few moves): in the air,
    // stepping lifted a jump against a wall onto its top.
    const step = !!this.autostep && (planar || this.sinceGround <= STEP_GRACE)
    if (step !== this.stepping) {
      if (step) this.raw.enableAutostep(this.autostep!.step, this.autostep!.minWidth, false)
      else this.raw.disableAutostep()
      this.stepping = step
    }
    this.raw.computeColliderMovement(collider.raw, this.desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, filter)
    // 3D: running into another character's rounded top must not carry it up over them (sliding on the
    // slant turned the run into a climb: over enemies, and with them over walls). Rising more than asked
    // against a character, it moves again without the push into them.
    if (!planar && this.raw.computedMovement().y > this.desired.y + 1e-4 && this.withoutPushIntoCharacters()) {
      this.raw.computeColliderMovement(collider.raw, this.desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, filter)
    }
    // 3D: jammed where sloping ground meets a wall (the slope pushes it into the wall, the wall back, and
    // Rapier's move cancels out): it goes along the crease between them, the way it was going.
    if (!planar && this.alongCrease()) {
      this.raw.computeColliderMovement(collider.raw, this.desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, filter)
    }
    // 3D: stopped dead by something it meets nearly head-on (a post, a crate, a door's edge) that a short
    // sidestep clears: it slips round that side instead of standing there pushing.
    if (!planar && this.slipAround > 0 && this.slipSide(collider.raw, filter)) {
      this.raw.computeColliderMovement(collider.raw, this.desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, filter)
    }
    const computed = this.raw.computedMovement()
    const moved = { x: computed.x, y: computed.y, z: planar ? 0 : computed.z }
    this.grounded = this.raw.computedGrounded()
    // 3D: grounded only on something under it that faces up. Rapier also calls a character grounded
    // when it is pressed between a wall and another character in mid-air, so jumping again there climbed
    // walls; and another character's head is no ground either (it slides off it) unless allowed.
    this.offHead.set(0, 0, 0)
    if (this.grounded && !planar) {
      const under = this.supportUnder(collider.raw, moved)
      if (under !== 'ground') this.grounded = false
      if (under && under !== 'ground') {
        const from = under.translation()
        const t = collider.raw.translation()
        const away = this.offHead.set(t.x + moved.x - from.x, 0, t.z + moved.z - from.z)
        if (away.lengthSq() < 1e-6) this.entity.getForward(away).setY(0)
        away.normalize().multiplyScalar(OFF_HEAD_SPEED)
      }
    }
    this.sinceGround = this.grounded ? 0 : this.sinceGround + dt
    if (!planar) this.rememberRide()
    // Its own speed (animations and footsteps read it): what the ride carried is not walking.
    this.velocity.set(moved.x / dt, moved.y / dt, moved.z / dt)
    this.physics.moveCharacterBy(body, moved)
    const c = collider.raw.translation()
    const b = body.raw.translation()
    this.lastCenter = { x: c.x + moved.x, y: c.y + moved.y, z: c.z + moved.z }
    this.lastOrigin = { x: b.x + moved.x, y: b.y + moved.y, z: b.z + moved.z }
  }

  /**
   * 3D: a collider set off the character's axis swings round as it turns, with nothing stopping it (into
   * a wall or under a cliff's ground). Where turning moved the collider since the last move, that swing is
   * moved like any other movement: the collider goes as far as it is free to, the character's origin
   * makes up the rest.
   */
  private blockTurnSwing(own: RAPIER.Collider): void {
    const last = this.lastCenter
    const origin = this.lastOrigin
    if (!last || !origin) return
    const body = this.body.raw
    const b = body.translation()
    // Moved by game code (a teleport, or a parent moving it): nothing to carry over.
    if (Math.abs(b.x - origin.x) + Math.abs(b.y - origin.y) + Math.abs(b.z - origin.z) > 1e-4) return
    const c = own.translation()
    const swing = { x: c.x - last.x, y: c.y - last.y, z: c.z - last.z }
    if (Math.abs(swing.x) + Math.abs(swing.y) + Math.abs(swing.z) < 1e-4) return
    // Turning only swings it round its axis: never further than twice its distance from the axis.
    const arm = Math.hypot(c.x - b.x, c.z - b.z)
    if (arm < 1e-3 || Math.hypot(swing.x, swing.y, swing.z) > 2 * arm + 1e-3) return
    const back = { x: b.x - swing.x, y: b.y - swing.y, z: b.z - swing.z }
    body.setTranslation(back, true)
    this.physics.world.propagateModifiedBodyPositionsToColliders()
    this.raw.computeColliderMovement(own, swing, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS)
    const free = this.raw.computedMovement()
    const end = { x: back.x + free.x, y: back.y + free.y, z: back.z + free.z }
    body.setTranslation(end, true)
    body.setNextKinematicTranslation(end)
    this.physics.world.propagateModifiedBodyPositionsToColliders()
    this.physics.moveCharacterBy(this.body, { x: free.x - swing.x, y: free.y - swing.y, z: free.z - swing.z })
    this.body.syncedWorldPosition.set(end.x, end.y, end.z)
  }

  /**
   * 3D riding: how far what it stood on after its last move has carried it since (sideways; a body
   * that turned also swings it round), or null. Rising and sinking are left to the move itself: the
   * ground pushing up and snapping down already follow a lift.
   */
  private rideCarry(): Vector3 | null {
    const ride = this.ride
    if (!ride || ride.body.entity.destroyed || !ride.body.entity.active) return null
    const object = ride.body.entity.object3D
    object.updateWorldMatrix(true, false)
    object.matrixWorld.decompose(_ridePos, _rideQuat, _scale)
    const own = this.body.entity.object3D
    own.updateWorldMatrix(true, false)
    _rideArm.setFromMatrixPosition(own.matrixWorld).sub(ride.pos)
    // Where its spot on the body went: moved with the body, and turned with it.
    _rideTurn.copy(ride.quat).invert().premultiply(_rideQuat)
    const carry = _rideArm.clone().applyQuaternion(_rideTurn).add(_ridePos).sub(ride.pos).sub(_rideArm)
    carry.y = 0
    // A teleported platform (a jump of more than 2 m in a step) drops whoever stood on it.
    if (carry.lengthSq() < 1e-12 || carry.lengthSq() > 4) return null
    return carry
  }

  /** 3D riding: after a move, what it stands on (if that can move) and where it is now. */
  private rememberRide(): void {
    const body = this.grounded && this.support ? this.physics.bodyOfCollider(this.support) : null
    const rides = !!body && body !== this.body && !body.character && body.kind !== 'static'
    // Just off it (a bump, a step of the snap, the start of a jump): still going with it for a moment.
    const keep = !this.grounded && !!this.ride && this.sinceGround <= RIDE_GRACE
    if (!rides && !keep) {
      this.ride = null
      return
    }
    const object = (rides ? body! : this.ride!.body).entity.object3D
    object.updateWorldMatrix(true, false)
    object.matrixWorld.decompose(_ridePos, _rideQuat, _scale)
    this.ride = { body: rides ? body! : this.ride!.body, pos: _ridePos.clone(), quat: _rideQuat.clone() }
  }

  /**
   * After a move that hardly got anywhere while touching ground and a wall: points `desired` along the
   * line where the two meet (their normals' cross product), the way the wanted move goes along it.
   */
  private alongCrease(): boolean {
    const want = Math.hypot(this.desired.x, this.desired.z)
    if (want < 1e-4) return false
    const got = this.raw.computedMovement()
    if (Math.hypot(got.x, got.z) > want * 0.35) return false
    const dx = this.desired.x / want
    const dz = this.desired.z / want
    let ground: { x: number; y: number; z: number } | null = null
    let wall: { x: number; y: number; z: number } | null = null
    for (let i = 0, n = this.raw.numComputedCollisions(); i < n; i++) {
      const hit = this.raw.computedCollision(i)
      if (!hit) continue
      const m = hit.normal1
      if (m.y >= this.flattest) ground ??= { x: m.x, y: m.y, z: m.z }
      else if (Math.abs(m.y) < 0.35) wall ??= { x: m.x, y: m.y, z: m.z }
    }
    if (!ground || !wall) return false
    // Ground that leans away from the wall can't jam it.
    if (ground.x * wall.x + ground.z * wall.z > 0) return false
    let cx = ground.y * wall.z - ground.z * wall.y
    let cy = ground.z * wall.x - ground.x * wall.z
    let cz = ground.x * wall.y - ground.y * wall.x
    const len = Math.hypot(cx, cy, cz)
    if (len < 1e-3) return false
    cx /= len
    cy /= len
    cz /= len
    const along = cx * dx + cz * dz
    if (Math.abs(along) < 0.2) return false // pushing straight into the wall: stopping is right
    const sign = along > 0 ? 1 : -1
    this.desired.set(cx * sign * want, cy * sign * want + Math.min(0, this.desired.y), cz * sign * want)
    return true
  }

  /**
   * After a move that hardly got anywhere against something in the way: when a sidestep of at most
   * `slipAround` meters to one side clears it (nothing beside it, nothing ahead from there), turns most of
   * the wanted move toward that side (in `desired`) and says so. A long wall or a corner has no such
   * side: it stops there as before.
   */
  private slipSide(own: RAPIER.Collider, filter: ((c: RAPIER.Collider) => boolean) | undefined): boolean {
    const want = Math.hypot(this.desired.x, this.desired.z)
    if (want < 1e-4) return false
    const got = this.raw.computedMovement()
    if (Math.hypot(got.x, got.z) > want * 0.35) return false
    const dx = this.desired.x / want
    const dz = this.desired.z / want
    // Something in the way (its side faces back against the move), and which side the contact pushes to.
    let lean = 0
    let blocked = false
    for (let i = 0, n = this.raw.numComputedCollisions(); i < n; i++) {
      const hit = this.raw.computedCollision(i)
      if (!hit) continue
      const nx = hit.normal1.x
      const nz = hit.normal1.z
      const len = Math.hypot(nx, nz)
      if (len < 0.5) continue // ground or a ceiling
      if ((nx * dx + nz * dz) / len < -0.3) {
        blocked = true
        lean += (nx * dz - nz * dx) / len
      }
    }
    if (!blocked) return false
    const world = this.physics.world
    const at = own.translation()
    const rot = own.rotation()
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
    const ahead = want + CHARACTER_OFFSET * 2 + 0.05
    const shape = own.shape as unknown as { radius?: number; halfHeight?: number; halfExtents?: { y: number } }
    const tall = shape.halfHeight !== undefined ? shape.halfHeight + (shape.radius ?? 0) : (shape.halfExtents?.y ?? 0.5)
    const body = this.body.raw
    // The side it leans to first (the contact pushes it that way), then the other; the shortest sidestep that clears.
    const first = lean >= 0 ? 1 : -1
    for (const side of [first, -first]) {
      // Right of the way it goes is (dz, -dx).
      const sx = dz * side
      const sz = -dx * side
      for (const part of [1 / 3, 2 / 3, 1]) {
        const reach = this.slipAround * part
        // Nothing beside it on the way out there (a wall alongside, a hall's side), at knee and chest height.
        let side_free = true
        for (const h of [-tall * 0.5, tall * 0.4]) {
          const ray = new RAPIER.Ray({ x: at.x, y: at.y + h, z: at.z }, { x: sx, y: 0, z: sz })
          if (world.castRay(ray, reach + 0.2, true, flags, undefined, own, body, filter)) side_free = false
        }
        if (!side_free) break
        const beside = { x: at.x + sx * reach, y: at.y, z: at.z + sz * reach }
        if (world.intersectionWithShape(beside, rot, own.shape, flags, undefined, own, body, filter)) continue
        if (world.castShape(beside, rot, { x: dx, y: 0, z: dz }, own.shape, 0, ahead, false, flags, undefined, own, body, filter)) continue
        // Clear from there: most of the move goes sideways, a little still forward (it hugs the obstacle round).
        this.desired.x = (sx * 0.8 + dx * 0.2) * want
        this.desired.z = (sz * 0.8 + dz * 0.2) * want
        return true
      }
    }
    return false
  }

  /**
   * After a move that rose against another character: takes the part of the wanted move that pushes into
   * them (across their slanted surface) out of `desired`. False when no character was in the way.
   */
  private withoutPushIntoCharacters(): boolean {
    let changed = false
    for (let i = 0, n = this.raw.numComputedCollisions(); i < n; i++) {
      const hit = this.raw.computedCollision(i)
      if (!hit?.collider || !this.physics.bodyOfCollider(hit.collider)?.character) continue
      // normal1: their surface's normal; flat, it says which way their side faces.
      const nx = hit.normal1.x
      const nz = hit.normal1.z
      const len = Math.hypot(nx, nz)
      if (len < 1e-4) continue
      const into = (this.desired.x * nx + this.desired.z * nz) / len
      if (into >= 0) continue
      this.desired.x -= (into * nx) / len
      this.desired.z -= (into * nz) / len
      changed = true
    }
    return changed
  }

  /**
   * What holds it up, from a short cast of its own shape down from where it ends up: 'ground', the
   * collider of another character it would only stand on (a head), or null (nothing under it).
   */
  private supportUnder(own: RAPIER.Collider, moved: { x: number; y: number; z: number }): 'ground' | RAPIER.Collider | null {
    const world = this.physics.world
    const t = own.translation()
    const at = { x: t.x + moved.x, y: t.y + moved.y, z: t.z + moved.z }
    const down = { x: 0, y: -1, z: 0 }
    const reach = CHARACTER_OFFSET * 2 + 0.08
    const isCharacter = (c: RAPIER.Collider) => !!this.physics.bodyOfCollider(c)?.character
    // Touching something beside it (a wall) while moving along it is no hit (stopAtPenetration off); what
    // holds it up faces up no steeper than it can walk (normal1: the surface normal of what it hits), so a
    // slope too steep to walk up can't be hopped up either.
    const cast = (keep?: (c: RAPIER.Collider) => boolean) => world.castShape(at, own.rotation(), down, own.shape, 0, reach, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, own, this.body.raw, keep)
    const flat = (hit: ReturnType<typeof cast>) => !!hit?.collider && hit.normal1.y >= this.flattest
    const first = cast()
    this.support = null
    if (!first?.collider) return null
    if (!isCharacter(first.collider)) {
      if (!flat(first)) return null
      this.support = first.collider
      return 'ground'
    }
    if (this.standOnCharacters && flat(first)) return 'ground'
    // On a character (its head or its shoulder): ground only if real ground holds it up as well.
    return flat(cast((c) => !isCharacter(c))) ? 'ground' : first.collider
  }
}

export interface CollisionEvent {
  a: BodyImpl
  b: BodyImpl
  started: boolean
  trigger: boolean
}

export interface PhysicsCallbacks {
  warn(entity: PhysicsEntity, message: string): void
  geometry(shape: MeshShape): BufferGeometry
}

export class PhysicsWorld implements Physics {
  readonly RAPIER = RAPIER
  readonly world: RAPIER.World
  readonly gravity = new Vector3(0, -9.81, 0)
  private readonly syncedGravity = new Vector3(0, -9.81, 0)
  private readonly events: RAPIER.EventQueue
  readonly bodies = new Set<BodyImpl>()
  private readonly byCollider = new Map<number, BodyImpl>()
  private readonly teleports = new Set<BodyImpl>()
  /** 2D scenes: bodies stay on the z = 0 plane (see the file comment). Set before bodies are created. */
  planar = false
  /** The running scene's joints (physics/joints.ts); set by the scene. */
  joints: JointSystem | null = null

  constructor(private readonly callbacks: PhysicsCallbacks) {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    this.events = new RAPIER.EventQueue(true)
  }

  // --- creation ---------------------------------------------------------------------

  /**
   * Creates the body and collider of an entity from its components. The
   * entity's world matrix must be up to date.
   */
  attach(entity: PhysicsEntity, bodyComponent: BodyComponent | undefined, colliderComponent: ColliderComponent | undefined): BodyImpl | null {
    if (!bodyComponent && !colliderComponent) return null
    const component = bodyComponent ?? BodyComponentSchema.parse({ kind: 'static' })
    entity.object3D.matrixWorld.decompose(_pos, _quat, _scale)
    if (this.planar) _pos.z = 0
    const desc = new RAPIER.RigidBodyDesc(RIGID_BODY_TYPE[component.kind])
      .setTranslation(_pos.x, _pos.y, _pos.z)
      .setRotation({ x: _quat.x, y: _quat.y, z: _quat.z, w: _quat.w })
      .setGravityScale(component.gravityScale)
      .setLinearDamping(component.linearDamping)
      .setAngularDamping(component.angularDamping)
    if (component.lockRotation) desc.lockRotations()
    else if (this.planar) desc.enabledRotations(false, false, true)
    if (this.planar) desc.enabledTranslations(true, true, false)
    const raw = this.world.createRigidBody(desc)
    const body = new BodyImpl(this, entity, raw, component)
    body.syncedPosition.copy(entity.object3D.position)
    body.syncedQuaternion.copy(entity.object3D.quaternion)
    body.syncedWorldPosition.copy(_pos)
    body.syncedWorldQuaternion.copy(_quat)
    body.syncedScale.copy(_scale)
    if (colliderComponent) this.buildCollider(body, { ...colliderComponent }, _scale)
    this.bodies.add(body)
    if (!entity.active) this.setEnabled(body, false)
    return body
  }

  /** Planar mode: velocities written by game code keep to the plane (Rapier would integrate a locked axis it is given). */
  planarizeVelocity(body: BodyImpl): void {
    if (!this.planar) return
    body.velocity.z = 0
    body.angularVelocity.x = 0
    body.angularVelocity.y = 0
  }

  /** Physics rotation follows `lockRotation`; in planar mode an unlocked body turns only around Z. */
  applyRotationLock(body: BodyImpl): void {
    if (body.lockRotation) body.raw.lockRotations(true, true)
    else if (this.planar) body.raw.setEnabledRotations(false, false, true, true)
    else body.raw.lockRotations(false, true)
  }

  /** Rebuilds an `auto` collider (its sprite finished loading or changed image), or a model's `mesh` collider. */
  refitCollider(body: BodyImpl): void {
    const shape = body.collider?.component.shape
    if (!body.collider || !this.bodies.has(body) || (shape !== 'auto' && !(shape === 'mesh' && body.entity.modelShape))) return
    this.buildCollider(body, body.collider.component, body.syncedScale)
  }

  /**
   * Gives a body a collider made from new settings (the editor changed its collider during Play), or
   * none (null). Shapes come from the entity as it is now (mesh, sprite, model, scale); the body,
   * its velocity, joints and character stay.
   */
  rebuildCollider(body: BodyImpl, component: ColliderComponent | null): void {
    if (!this.bodies.has(body) || this.customShapes.has(body)) return
    if (!component) {
      if (!body.collider) return
      this.byCollider.delete(body.collider.raw.handle)
      this.world.removeCollider(body.collider.raw, true)
      body.collider = null
      return
    }
    // The world scale the body was last synced with (applyEntityPose / the step keep it current).
    const scale = body.syncedScale
    if (body.collider) {
      // The collider object stays (game code may hold it): its settings change, then its shape is made again.
      Object.assign(body.collider.component, component)
      for (const key of Object.keys(body.collider.component) as (keyof ColliderComponent)[]) if (!(key in component)) delete body.collider.component[key]
      this.buildCollider(body, body.collider.component, scale)
    } else {
      this.buildCollider(body, { ...component }, scale)
    }
    body.raw.wakeUp()
  }

  private buildCollider(body: BodyImpl, component: ColliderComponent, scale: Vector3): void {
    let plan = planCollider(component, body.entity.meshComponent(), scale, body.kind, this.callbacks.geometry, body.entity.spriteBox(), body.entity.modelShape?.() ?? null)
    // Characters that asked for it stand on a rounded box of the same bounds (2D platformers: no corner catching).
    const rounding = body.character?.roundedBox
    if (rounding !== undefined && rounding !== null) {
      const shape = roundedBoxOf(plan.shape, rounding)
      if (shape) plan = { ...plan, shape }
    }
    if (plan.warning) this.callbacks.warn(body.entity, plan.warning)
    const desc = colliderDesc(plan)
    if (!desc) {
      this.callbacks.warn(body.entity, 'could not build its collider shape; it has no collider.')
      return
    }
    desc
      .setTranslation(plan.offset[0], plan.offset[1], plan.offset[2])
      .setFriction(component.friction)
      .setRestitution(component.bounciness)
      .setSensor(component.trigger)
      .setMass(body.mass)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      .setActiveCollisionTypes(COLLISION_TYPES)
    const raw = this.world.createCollider(desc, body.raw)
    if (body.collider) {
      this.byCollider.delete(body.collider.raw.handle)
      this.world.removeCollider(body.collider.raw, true)
      body.collider.raw = raw
      body.collider.shape = plan.label
    } else {
      body.collider = new ColliderImpl(raw, plan.label, component)
    }
    this.byCollider.set(raw.handle, body)
  }

  /**
   * A static body for an entity whose colliders are added one by one with
   * `addShape` (terrains: heightfield tiles, tree trunks and rocks). Raycasts
   * and collisions report the entity like any other.
   */
  attachStatic(entity: PhysicsEntity): BodyImpl {
    entity.object3D.updateWorldMatrix(true, false)
    entity.object3D.matrixWorld.decompose(_pos, _quat, _scale)
    const raw = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(_pos.x, _pos.y, _pos.z))
    const body = new BodyImpl(this, entity, raw, BodyComponentSchema.parse({ kind: 'static' }))
    body.syncedPosition.copy(entity.object3D.position)
    body.syncedQuaternion.copy(entity.object3D.quaternion)
    body.syncedWorldPosition.copy(_pos)
    // Only the position is followed (shapes are axis-aligned): never resync rotation or scale.
    body.syncedWorldQuaternion.set(0, 0, 0, 1)
    body.syncedScale.copy(_scale)
    this.bodies.add(body)
    this.customShapes.add(body)
    if (!entity.active) this.setEnabled(body, false)
    return body
  }

  /** Bodies made by `attachStatic`: their shapes are never rebuilt from components. */
  private readonly customShapes = new Set<BodyImpl>()

  /** Adds a collider to a body (in the body's space). */
  addShape(body: BodyImpl, desc: RAPIER.ColliderDesc): RAPIER.Collider {
    desc.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS).setActiveCollisionTypes(COLLISION_TYPES)
    const raw = this.world.createCollider(desc, body.raw)
    this.byCollider.set(raw.handle, body)
    return raw
  }

  removeShape(collider: RAPIER.Collider): void {
    this.byCollider.delete(collider.handle)
    this.world.removeCollider(collider, false)
  }

  /** Wakes every dynamic body (the ground under resting ones changed). */
  wakeAll(): void {
    for (const body of this.bodies) if (body.raw.isDynamic()) body.raw.wakeUp()
  }

  /**
   * Ground rose under bodies (a terrain edit while playing): moving bodies
   * inside `area` (world x/z) whose bottom is now below `groundAt` stand on it
   * instead of staying buried.
   */
  liftOnto(area: { minX: number; minZ: number; maxX: number; maxZ: number }, groundAt: (x: number, z: number) => number | null): void {
    for (const body of this.bodies) {
      const raw = body.raw
      if (raw.isFixed() || this.customShapes.has(body)) continue
      const p = raw.translation()
      if (p.x < area.minX || p.x > area.maxX || p.z < area.minZ || p.z > area.maxZ) continue
      const ground = groundAt(p.x, p.z)
      if (ground === null) continue
      let below = 0.5
      const c = raw.numColliders() ? raw.collider(0) : null
      const shape = c?.shape as { type?: number; radius?: number; halfHeight?: number; halfExtents?: { y: number } } | undefined
      if (shape?.type === RAPIER.ShapeType.Ball) below = shape.radius!
      else if (shape?.type === RAPIER.ShapeType.Capsule) below = shape.halfHeight! + shape.radius!
      else if (shape?.type === RAPIER.ShapeType.Cuboid) below = shape.halfExtents!.y
      else if (shape?.type === RAPIER.ShapeType.RoundCuboid) below = shape.halfExtents!.y + (shape as { borderRadius?: number }).borderRadius!
      if (p.y - below >= ground - 0.02) continue
      raw.setTranslation({ x: p.x, y: ground + below + 0.02, z: p.z }, true)
    }
  }

  detach(body: BodyImpl): void {
    if (this.customShapes.delete(body)) for (const [handle, owner] of this.byCollider) if (owner === body) this.byCollider.delete(handle)
    if (!this.bodies.delete(body)) return
    if (body.character) {
      this.world.removeCharacterController(body.character.raw)
      body.character = null
    }
    if (body.collider) this.byCollider.delete(body.collider.raw.handle)
    this.teleports.delete(body)
    this.onPlane.delete(body)
    this.world.removeRigidBody(body.raw)
  }

  setEnabled(body: BodyImpl, enabled: boolean): void {
    if (body.enabled === enabled) return
    body.enabled = enabled
    body.raw.setEnabled(enabled)
    // Coming back: start from wherever the entity is now.
    if (enabled) this.markTeleport(body)
  }

  markTeleport(body: BodyImpl): void {
    this.teleports.add(body)
  }

  /** The entity got a new parent: its place in the world is the same, only its numbers changed. */
  reparented(body: BodyImpl): void {
    const { z } = body.entity.object3D.position
    body.simPosition.z = z
    body.prevPosition.z = z
    this.markTeleport(body)
  }

  /** Moves the body to the entity's current world pose immediately. */
  applyEntityPose(body: BodyImpl): void {
    const object = body.entity.object3D
    object.matrixWorld.decompose(_pos, _quat, _scale)
    if (this.planar) _pos.z = 0
    if (this.customShapes.has(body)) _quat.set(0, 0, 0, 1)
    if (body.kind === 'kinematic') {
      body.raw.setTranslation(_pos, true)
      body.raw.setRotation(_quat, true)
      body.raw.setNextKinematicTranslation(_pos)
      body.raw.setNextKinematicRotation(_quat)
    } else {
      body.raw.setTranslation(_pos, true)
      body.raw.setRotation(_quat, true)
    }
    body.syncedPosition.copy(object.position)
    body.syncedQuaternion.copy(object.quaternion)
    body.syncedWorldPosition.copy(_pos)
    body.syncedWorldQuaternion.copy(_quat)
    body.syncedMatrixVersion = matrixVersion(object)
    body.snap = true
    if (!nearlyEqualVec(_scale, body.syncedScale)) this.rescale(body, _scale)
  }

  // --- render interpolation --------------------------------------------------------
  //
  // Physics runs at 60 steps per second; screens refresh faster. Bodies are
  // drawn between their last two simulated poses so motion is smooth:
  //   restorePoses()        start of a frame: put the simulation poses back
  //   beginStepPoses()      before each fixed step: remember the pose
  //   endStepPoses()        after each fixed step: record the new pose
  //   showInterpolated(a)   after the fixed steps: show the blend for update,
  //                         lateUpdate and rendering
  // A transform written by game code while the blend is shown replaces the
  // simulation pose and snaps (no glide).

  restorePoses(): void {
    for (const body of this.bodies) {
      if (!body.shown) continue
      body.shown = false
      const object = body.entity.object3D
      if (object.position.equals(body.shownPosition)) object.position.copy(body.simPosition)
      else if (this.planar && object.position.x === body.shownPosition.x && object.position.y === body.shownPosition.y) {
        // 2D: only z (draw order) was written. The simulation keeps its own x and y; taking the shown
        // (blended) ones would move the body and push it out of what it touches (it slid upward).
        this.zWritten(body)
        object.position.set(body.simPosition.x, body.simPosition.y, object.position.z)
        body.simPosition.z = object.position.z
        body.prevPosition.z = object.position.z
      } else {
        body.simPosition.copy(object.position)
        body.prevPosition.copy(object.position)
      }
      if (object.quaternion.equals(body.shownQuaternion)) object.quaternion.copy(body.simQuaternion)
      else {
        body.simQuaternion.copy(object.quaternion)
        body.prevQuaternion.copy(object.quaternion)
      }
    }
  }

  private zWarned = false
  /** Game code changed a body's z in a 2D scene: physics ignores it (z = 0 plane); said once per game. */
  private zWritten(body: BodyImpl): void {
    if (this.zWarned) return
    this.zWarned = true
    this.callbacks.warn(
      body.entity,
      'changed its z in a 2D scene. Physics stays on the z = 0 plane, so only what draws in front changed. To draw things lower on screen in front, turn on "Sort by where things stand" (scene "sort2d": "feet") instead of changing z.',
    )
  }

  beginStepPoses(): void {
    for (const body of this.bodies) {
      if (!body.enabled) continue
      const object = body.entity.object3D
      if (this.planar && body.stepped && object.position.z !== body.simPosition.z) this.zWritten(body)
      body.prevPosition.copy(object.position)
      body.prevQuaternion.copy(object.quaternion)
    }
  }

  endStepPoses(): void {
    for (const body of this.bodies) {
      if (!body.enabled) continue
      const object = body.entity.object3D
      body.simPosition.copy(object.position)
      body.simQuaternion.copy(object.quaternion)
      if (body.snap || !body.stepped) {
        body.prevPosition.copy(body.simPosition)
        body.prevQuaternion.copy(body.simQuaternion)
        body.snap = false
      }
      body.stepped = true
    }
  }

  showInterpolated(alpha: number): void {
    const t = Math.min(1, Math.max(0, alpha))
    for (const body of this.bodies) {
      if (!body.enabled || !body.stepped || body.entity.destroyed) continue
      // Nothing moved (fixed and sleeping bodies): the entity already shows that pose.
      if (body.prevPosition.equals(body.simPosition) && body.prevQuaternion.equals(body.simQuaternion)) continue
      body.shownPosition.lerpVectors(body.prevPosition, body.simPosition, t)
      body.shownQuaternion.slerpQuaternions(body.prevQuaternion, body.simQuaternion, t)
      const object = body.entity.object3D
      object.position.copy(body.shownPosition)
      object.quaternion.copy(body.shownQuaternion)
      body.shown = true
    }
  }

  private rescale(body: BodyImpl, scale: Vector3): void {
    body.syncedScale.copy(scale)
    if (body.collider) this.buildCollider(body, body.collider.component, scale)
  }

  // --- stepping ----------------------------------------------------------------------

  /** Writes game-code changes into the physics world. `root` is the object holding all entities. */
  private beforeStep(root: Object3D): void {
    // World matrices of the bodies (and what they hang from) only: the rest of the scene is updated
    // before drawing. Only what moved is recomputed; each recomputed matrix gets a new version (render/scan.ts).
    beginChains()
    for (const body of this.bodies) if (body.enabled) updateChain(body.entity.object3D, root)
    if (!this.gravity.equals(this.syncedGravity)) {
      this.world.gravity = { x: this.gravity.x, y: this.gravity.y, z: this.gravity.z }
      this.syncedGravity.copy(this.gravity)
    }
    for (const body of this.bodies) {
      if (!body.enabled) continue
      const object = body.entity.object3D
      if (this.teleports.has(body)) {
        this.applyEntityPose(body)
        continue
      }
      const version = matrixVersion(object)
      if (body.kind === 'dynamic') {
        if (!object.position.equals(body.syncedPosition) || !object.quaternion.equals(body.syncedQuaternion)) {
          // Game code moved a dynamic body: teleport it.
          this.applyEntityPose(body)
        } else if (version < 0 || version !== body.syncedMatrixVersion) {
          object.matrixWorld.decompose(_pos, _quat, _scale)
          if (!nearlyEqualVec(_scale, body.syncedScale)) this.rescale(body, _scale)
          body.syncedMatrixVersion = version
        }
        this.planarizeVelocity(body)
        if (!body.velocity.equals(body.syncedVelocity)) {
          body.raw.setLinvel(body.velocity, true)
          body.syncedVelocity.copy(body.velocity)
        }
        if (!body.angularVelocity.equals(body.syncedAngularVelocity)) {
          body.raw.setAngvel(body.angularVelocity, true)
          body.syncedAngularVelocity.copy(body.angularVelocity)
        }
      } else {
        // Fixed and kinematic bodies whose world matrix did not change since the last sync: nothing to write.
        if (version >= 0 && version === body.syncedMatrixVersion) continue
        body.syncedMatrixVersion = version
        object.matrixWorld.decompose(_pos, _quat, _scale)
        if (this.planar) _pos.z = 0
        if (this.customShapes.has(body)) _quat.set(0, 0, 0, 1)
        if (!nearlyEqualVec(_scale, body.syncedScale)) this.rescale(body, _scale)
        if (_pos.equals(body.syncedWorldPosition) && _quat.equals(body.syncedWorldQuaternion)) continue
        if (body.kind === 'kinematic') {
          body.raw.setNextKinematicTranslation(_pos)
          body.raw.setNextKinematicRotation(_quat)
        } else {
          body.raw.setTranslation(_pos, true)
          body.raw.setRotation(_quat, true)
        }
        body.syncedWorldPosition.copy(_pos)
        body.syncedWorldQuaternion.copy(_quat)
        body.syncedPosition.copy(object.position)
        body.syncedQuaternion.copy(object.quaternion)
      }
    }
    this.teleports.clear()
  }

  /** Writes physics results back to the entities. */
  private afterStep(): void {
    for (const body of this.bodies) {
      if (!body.enabled) continue
      if (body.forced) {
        body.raw.resetForces(false)
        body.forced = false
      }
      if (body.kind !== 'dynamic') {
        if (body.kind === 'kinematic') {
          const v = body.raw.linvel()
          body.velocity.set(v.x, v.y, v.z)
          body.syncedVelocity.copy(body.velocity)
        }
        continue
      }
      if (body.raw.isSleeping()) continue
      const t = body.raw.translation()
      const r = body.raw.rotation()
      const object = body.entity.object3D
      const parent = object.parent
      // Planar: physics runs at z = 0; the entity keeps its own Z (draw order).
      const worldZ = this.planar ? object.matrixWorld.elements[14]! : t.z
      if (parent && !isIdentityRoot(parent)) {
        _pos.set(t.x, t.y, worldZ)
        _quat.set(r.x, r.y, r.z, r.w)
        _m.copy(parent.matrixWorld).invert()
        object.position.copy(_pos.applyMatrix4(_m))
        parent.matrixWorld.decompose(_v, _parentQuat, _scale)
        object.quaternion.copy(_parentQuat.invert().multiply(_quat))
      } else {
        object.position.set(t.x, t.y, worldZ)
        object.quaternion.set(r.x, r.y, r.z, r.w)
      }
      body.syncedPosition.copy(object.position)
      body.syncedQuaternion.copy(object.quaternion)
      body.syncedWorldPosition.set(t.x, t.y, t.z)
      body.syncedWorldQuaternion.set(r.x, r.y, r.z, r.w)
      const v = body.raw.linvel()
      body.velocity.set(v.x, v.y, v.z)
      body.syncedVelocity.copy(body.velocity)
      const w = body.raw.angvel()
      body.angularVelocity.set(w.x, w.y, w.z)
      body.syncedAngularVelocity.copy(body.angularVelocity)
    }
  }

  /**
   * Planar mode: jointed dynamic bodies (physics/joints.ts): how many joints hold each, and the
   * rotation it had apart from turning around Z (a sprite flipped by Y keeps its flip). Rapier's joints
   * go wrong on bodies with locked axes (a hinge stalls part way, a hinged bridge thrashes), so these
   * move freely and are put back on the plane after each step instead.
   */
  private readonly onPlane = new Map<BodyImpl, { count: number; base: Quaternion }>()

  /** A joint starts (+1) or stops (-1) holding a body; planar mode only. */
  holdOnPlane(body: BodyImpl, change: 1 | -1): void {
    if (!this.planar) return
    const held = this.onPlane.get(body)
    const count = (held?.count ?? 0) + change
    if (count > 0) {
      if (held) held.count = count
      else {
        const r = body.raw.rotation()
        this.onPlane.set(body, { count, base: new Quaternion(r.x, r.y, r.z, r.w) })
        body.raw.setEnabledTranslations(true, true, true, true)
        body.raw.setEnabledRotations(true, true, true, true)
      }
    } else if (held && this.onPlane.delete(body) && this.bodies.has(body)) {
      const t = body.raw.translation()
      body.raw.setTranslation({ x: t.x, y: t.y, z: 0 }, false)
      body.raw.setEnabledTranslations(true, true, false, true)
      this.applyRotationLock(body)
    }
  }

  private backOntoPlane(): void {
    for (const [body, { base }] of this.onPlane) {
      const raw = body.raw
      if (!raw.isValid() || raw.isSleeping()) continue
      const t = raw.translation()
      if (t.z !== 0) raw.setTranslation({ x: t.x, y: t.y, z: 0 }, false)
      const v = raw.linvel()
      if (v.z !== 0) raw.setLinvel({ x: v.x, y: v.y, z: 0 }, false)
      const w = raw.angvel()
      const locked = body.lockRotation
      if (w.x !== 0 || w.y !== 0 || (locked && w.z !== 0)) raw.setAngvel({ x: 0, y: 0, z: locked ? 0 : w.z }, false)
      // Its turn around Z since it was held (the twist of current * base⁻¹), on top of its base rotation.
      const r = raw.rotation()
      const rel = _quat.set(r.x, r.y, r.z, r.w).multiply(_parentQuat.copy(base).invert())
      const len = Math.hypot(rel.z, rel.w)
      const twist = locked || len < 1e-9 ? _parentQuat.set(0, 0, 0, 1) : _parentQuat.set(0, 0, rel.z / len, rel.w / len)
      const next = twist.multiply(base)
      if (Math.abs(next.x - r.x) + Math.abs(next.y - r.y) + Math.abs(next.z - r.z) + Math.abs(next.w - r.w) > 1e-7) raw.setRotation(next, false)
    }
  }

  /**
   * One fixed step: sync game-code changes in, simulate, sync results out.
   * Returns the collision events of this step (valid until the next step).
   */
  step(root: Object3D, dt: number): readonly CollisionEvent[] {
    this.beforeStep(root)
    this.world.timestep = dt
    stepWorld(this.world, this.events)
    if (this.onPlane.size) this.backOntoPlane()
    this.afterStep()
    const out = this.stepEvents
    out.length = 0
    this.events.drainCollisionEvents(this.onCollisionEvent)
    return out
  }

  /**
   * Puts colliders added since the last step (a tileset that arrived while a title card holds the game)
   * into the scene queries (raycasts, shape casts) without moving anything: a step a millionth of a second
   * long, for the paused game's checks.
   */
  refreshQueries(): void {
    const saved = this.world.timestep
    this.world.timestep = 1e-6
    try {
      this.world.step()
    } finally {
      this.world.timestep = saved
    }
  }

  /** Pooled event objects and the reused list returned by `step`. */
  private readonly eventPool: CollisionEvent[] = []
  private readonly stepEvents: CollisionEvent[] = []
  private readonly onCollisionEvent = (h1: number, h2: number, started: boolean) => {
    const a = this.byCollider.get(h1)
    const b = this.byCollider.get(h2)
    if (!a || !b || a === b || !a.collider || !b.collider) return
    const trigger = a.collider.raw.isSensor() || b.collider.raw.isSensor()
    const index = this.stepEvents.length
    let event = this.eventPool[index]
    if (!event) this.eventPool.push((event = { a, b, started, trigger }))
    else {
      event.a = a
      event.b = b
      event.started = started
      event.trigger = trigger
    }
    this.stepEvents.push(event)
  }

  // --- characters --------------------------------------------------------------------

  connect(entity: Entity, joint: JointOptions & { kind: string }): JointApi {
    if (!this.joints) throw new Error('physics.connect: no scene is running.')
    if (!entity || typeof entity !== 'object' || !('object3D' in entity)) throw new TypeError('physics.connect(entity, { kind, to }) needs an entity first.')
    if (!joint || typeof joint !== 'object') throw new TypeError('physics.connect(entity, joint) needs joint settings like { kind: "hinge", to: other }.')
    return this.joints.connect(entity, joint)
  }

  addCharacter(entity: Entity, options: CharacterOptions = {}): Character {
    const body = entity.body as BodyImpl | null
    if (!body || !body.collider) {
      throw new Error(
        `physics.addCharacter: entity "${entity.name}" has no collider. Give it a collider component (e.g. "collider": { "shape": "capsule", "size": [0.5, 1.8, 0.5] }) and a kinematic body.`,
      )
    }
    if (body.kind === 'dynamic') {
      throw new Error(`physics.addCharacter: entity "${entity.name}" has a dynamic body. Characters need "body": { "kind": "kinematic" }.`)
    }
    if (body.collider.trigger) throw new Error(`physics.addCharacter: entity "${entity.name}" has a trigger collider; characters need a solid one.`)
    if (body.kind === 'static') body.kind = 'kinematic'
    if (!body.character) {
      const raw = this.world.createCharacterController(CHARACTER_OFFSET)
      raw.setUp({ x: 0, y: 1, z: 0 })
      body.character = new CharacterImpl(this, body, raw)
    }
    const rounding = options.shape === 'rounded-box' ? Math.max(0, options.rounding ?? 0.04) : null
    if (body.character.roundedBox !== rounding) {
      body.character.roundedBox = rounding
      this.buildCollider(body, body.collider.component, body.syncedScale)
    }
    body.character.configure(options)
    // Just put somewhere by hand (a behavior starting again there): it stays exactly there until its next move.
    if (!body.unsettled) this.syncCharacterStart(body, true)
    return body.character
  }

  /**
   * Rapier's character controller cannot recover when it starts touching or
   * inside geometry, so a character placed (or teleported) into the ground is
   * lifted until it is free; gravity and ground snapping put it back down.
   */
  private depenetrate(body: BodyImpl): void {
    const collider = body.collider?.raw
    if (!collider) return
    const shape = collider.shape
    const rotation = collider.rotation()
    const base = collider.translation()
    const STEP = 0.025
    const MAX_STEPS = 60
    let k = 0
    for (; k < MAX_STEPS; k++) {
      const position = { x: base.x, y: base.y + k * STEP, z: base.z }
      const hit = this.world.intersectionWithShape(position, rotation, shape, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, collider, body.raw)
      if (!hit) break
    }
    if (k === MAX_STEPS) return
    const lift = k * STEP + CHARACTER_OFFSET * 2
    this.moveCharacterBy(body, { x: 0, y: lift, z: 0 })
    const object = body.entity.object3D
    object.updateWorldMatrix(true, false)
    object.matrixWorld.decompose(_pos, _quat, _scale)
    if (this.planar) _pos.z = 0
    body.raw.setTranslation(_pos, true)
    body.raw.setNextKinematicTranslation(_pos)
    this.world.propagateModifiedBodyPositionsToColliders()
    body.syncedWorldPosition.copy(_pos)
    body.syncedPosition.copy(object.position)
  }

  /**
   * A character put somewhere by hand while the game is paused: its collider goes exactly there and it is
   * freed from what it touches (lifted a little) at its next move, not at once. Lifted at once, the paused
   * game showed it 4 cm higher than it was put (its skin above the ground twice), so "Start here" never
   * matched; the game start lifts it the same way at its first move.
   */
  placeCharacter(body: BodyImpl): void {
    const object = body.entity.object3D
    object.updateWorldMatrix(true, false)
    object.matrixWorld.decompose(_pos, _quat, _scale)
    if (this.planar) _pos.z = 0
    body.raw.setTranslation(_pos, true)
    body.raw.setRotation(_quat, true)
    this.world.propagateModifiedBodyPositionsToColliders()
    body.unsettled = true
  }

  /** Puts the character's collider where its entity is before computing a move (game code may have moved it). */
  syncCharacterStart(body: BodyImpl, force = false): void {
    const object = body.entity.object3D
    object.updateWorldMatrix(true, false)
    object.matrixWorld.decompose(_pos, _quat, _scale)
    if (this.planar) _pos.z = 0
    const t = body.raw.translation()
    // Physics keeps positions in float32: far from the origin its rounding alone differs from the entity's
    // position by more than 1e-6 (2e-6 at 30 m), which must not count as "moved by game code" (the lift
    // below then made characters hop 4 cm every few steps, e.g. while pushing into a wall).
    const rounding = 1e-6 + 5e-7 * Math.max(Math.abs(_pos.x), Math.abs(_pos.y), Math.abs(_pos.z))
    if (force || body.unsettled || Math.abs(t.x - _pos.x) + Math.abs(t.y - _pos.y) + Math.abs(t.z - _pos.z) > rounding) {
      body.unsettled = false
      body.raw.setTranslation(_pos, true)
      body.raw.setRotation(_quat, true)
      this.world.propagateModifiedBodyPositionsToColliders()
      this.depenetrate(body)
    }
  }

  /** Moves a character entity by a world-space displacement. */
  moveCharacterBy(body: BodyImpl, delta: { x: number; y: number; z: number }): void {
    const object = body.entity.object3D
    const parent = object.parent
    if (parent && !isIdentityRoot(parent)) {
      object.getWorldPosition(_pos)
      _pos.x += delta.x
      _pos.y += delta.y
      _pos.z += delta.z
      object.position.copy(parent.worldToLocal(_pos))
    } else {
      object.position.x += delta.x
      object.position.y += delta.y
      object.position.z += delta.z
    }
  }

  // --- queries -----------------------------------------------------------------------

  private filterFor(options: QueryOptions | undefined): {
    flags: RAPIER.QueryFilterFlags | undefined
    predicate: (collider: RAPIER.Collider) => boolean
  } {
    const exclude = options?.exclude
    const excluded = exclude === undefined ? null : Array.isArray(exclude) ? (exclude as readonly Entity[]) : [exclude as Entity]
    const predicate = (collider: RAPIER.Collider) => {
      const body = this.byCollider.get(collider.handle)
      if (!body || body.entity.destroyed) return false
      return excluded === null || !excluded.includes(body.entity.api)
    }
    return { flags: options?.includeTriggers ? undefined : RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, predicate }
  }

  /** The body a Rapier collider belongs to (character move filters). */
  bodyOfCollider(collider: RAPIER.Collider): BodyImpl | null {
    return this.byCollider.get(collider.handle) ?? null
  }

  raycast(origin: Vector3, direction: Vector3, maxDistance = 1000, options?: QueryOptions): RaycastHit | null {
    const planar = this.planar
    const dz = planar ? 0 : direction.z
    const length = Math.hypot(direction.x, direction.y, dz)
    if (!(length > 0)) {
      throw new RangeError(planar ? 'physics.raycast(origin, direction): in a 2D scene the direction needs an X or Y part.' : 'physics.raycast(origin, direction): direction must not be zero.')
    }
    const dir = { x: direction.x / length, y: direction.y / length, z: dz / length }
    const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: planar ? 0 : origin.z }, dir)
    const { flags, predicate } = this.filterFor(options)
    const hit = this.world.castRayAndGetNormal(ray, maxDistance, true, flags, undefined, undefined, undefined, predicate)
    if (!hit) return null
    const body = this.byCollider.get(hit.collider.handle)
    if (!body) return null
    const distance = hit.timeOfImpact
    return {
      entity: body.entity.api,
      distance,
      // Planar: the point keeps the origin's Z so it lines up with what is drawn there.
      point: new Vector3(origin.x + dir.x * distance, origin.y + dir.y * distance, origin.z + dir.z * distance),
      normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
    }
  }

  /**
   * What is solid along the vertical line at `x` (2D scenes, Z 0) between `yBottom` and `yTop`, for effect
   * particles that land (runtime/effects/plane.ts): pushes a [top, bottom] pair per collider of a fixed body
   * (tiles, level pieces; moving things and triggers are left out). Two rays: down for the tops, up for the bottoms.
   */
  solidSpans = (x: number, yTop: number, yBottom: number, out: number[]): void => {
    const height = yTop - yBottom
    if (!(height > 0)) return
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
    const tops = _spanTops
    tops.clear()
    this.world.intersectionsWithRay(new RAPIER.Ray({ x, y: yTop, z: 0 }, { x: 0, y: -1, z: 0 }), height, true, (hit) => {
      tops.set(hit.collider.handle, yTop - hit.timeOfImpact)
      return true
    }, flags)
    if (!tops.size) return
    this.world.intersectionsWithRay(new RAPIER.Ray({ x, y: yBottom, z: 0 }, { x: 0, y: 1, z: 0 }), height, true, (hit) => {
      const top = tops.get(hit.collider.handle)
      if (top !== undefined) {
        out.push(top, yBottom + hit.timeOfImpact)
        tops.delete(hit.collider.handle)
      }
      return true
    }, flags)
    // Hit going down but not up (open shapes): a surface of no thickness.
    for (const top of tops.values()) out.push(top, top)
  }

  sphereCast(origin: Vector3, direction: Vector3, radius: number, maxDistance = 1000, options?: QueryOptions): RaycastHit | null {
    if (!(radius > 0)) throw new RangeError(`physics.sphereCast(origin, direction, radius): radius must be positive (got ${String(radius)}).`)
    const planar = this.planar
    const dz = planar ? 0 : direction.z
    const length = Math.hypot(direction.x, direction.y, dz)
    if (!(length > 0)) throw new RangeError('physics.sphereCast(origin, direction, radius): direction must not be zero.')
    const dir = { x: direction.x / length, y: direction.y / length, z: dz / length }
    const { flags, predicate } = this.filterFor(options)
    const from = { x: origin.x, y: origin.y, z: planar ? 0 : origin.z }
    // Touching something at the start and moving away from it is no hit (a camera leaving a wall it rests against).
    const hit = this.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, dir, new RAPIER.Ball(radius), 0, maxDistance, false, flags, undefined, undefined, undefined, predicate)
    if (!hit) return null
    const body = this.byCollider.get(hit.collider.handle)
    if (!body) return null
    const distance = hit.time_of_impact
    // The ball's own normal (it is never turned, so its local frame is the world's) points at what it hit.
    const n = hit.normal1
    return {
      entity: body.entity.api,
      distance,
      // The sphere's center when it touches.
      point: new Vector3(from.x + dir.x * distance, from.y + dir.y * distance, from.z + dir.z * distance),
      normal: new Vector3(-n.x, -n.y, -n.z),
    }
  }

  private overlap(shape: RAPIER.Shape, center: Vector3, rotation: Quaternion | undefined, options?: QueryOptions): Entity[] {
    const { flags, predicate } = this.filterFor(options)
    const found = new Set<Entity>()
    const rot = rotation ? { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w } : { x: 0, y: 0, z: 0, w: 1 }
    this.world.intersectionsWithShape(
      { x: center.x, y: center.y, z: this.planar ? 0 : center.z },
      rot,
      shape,
      (collider) => {
        const body = this.byCollider.get(collider.handle)
        if (body) found.add(body.entity.api)
        return true
      },
      flags,
      undefined,
      undefined,
      undefined,
      predicate,
    )
    return [...found]
  }

  overlapSphere(center: Vector3, radius: number, options?: QueryOptions): Entity[] {
    if (!(radius > 0)) throw new RangeError(`physics.overlapSphere(center, radius): radius must be positive (got ${String(radius)}).`)
    return this.overlap(new RAPIER.Ball(radius), center, undefined, options)
  }

  overlapBox(center: Vector3, size: Vector3, rotation?: Quaternion, options?: QueryOptions): Entity[] {
    return this.overlap(
      new RAPIER.Cuboid(Math.max(1e-4, Math.abs(size.x) / 2), Math.max(1e-4, Math.abs(size.y) / 2), Math.max(1e-4, Math.abs(size.z) / 2)),
      center,
      rotation,
      options,
    )
  }

  overlapPoint(point: Vector3, options?: QueryOptions): Entity[] {
    const { flags, predicate } = this.filterFor(options)
    const found = new Set<Entity>()
    this.world.intersectionsWithPoint(
      { x: point.x, y: point.y, z: this.planar ? 0 : point.z },
      (collider) => {
        const body = this.byCollider.get(collider.handle)
        if (body) found.add(body.entity.api)
        return true
      },
      flags,
      undefined,
      undefined,
      undefined,
      predicate,
    )
    return [...found]
  }

  dispose(): void {
    this.bodies.clear()
    this.byCollider.clear()
    this.teleports.clear()
    this.events.free()
    this.world.free()
  }
}

/**
 * One simulation step. Rapier's `World.step` also walks every body and collider afterwards (a call from
 * WebAssembly into JavaScript for each) to find ones Rapier made by itself; this engine makes and removes
 * them all through the world, which keeps those lists current, so with thousands of colliders (fixed
 * objects, terrain trees) that walk was most of a step. The pipeline is stepped directly where its
 * signature is the known one; otherwise the world steps as usual.
 */
export function stepWorld(world: RAPIER.World, events: RAPIER.EventQueue): void {
  const w = world as unknown as Record<string, unknown> & { physicsPipeline?: { step?: (...args: unknown[]) => void } }
  const pipeline = w.physicsPipeline
  if (pipeline && typeof pipeline.step === 'function' && pipeline.step.length === 13 && 'softBodies' in w) {
    pipeline.step(w.gravity, w.integrationParameters, w.islands, w.broadPhase, w.narrowPhase, w.bodies, w.colliders, w.softBodies, w.impulseJoints, w.multibodyJoints, w.ccdSolver, events, undefined)
    return
  }
  world.step(events)
}

function nearlyEqualVec(a: Vector3, b: Vector3): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.z - b.z) < 1e-6
}

function colliderDesc(plan: ColliderPlan): RAPIER.ColliderDesc | null {
  const s = plan.shape
  switch (s.kind) {
    case 'cuboid':
      return RAPIER.ColliderDesc.cuboid(s.hx, s.hy, s.hz)
    case 'roundCuboid':
      return RAPIER.ColliderDesc.roundCuboid(s.hx, s.hy, s.hz, s.radius)
    case 'ball':
      return RAPIER.ColliderDesc.ball(s.radius)
    case 'capsule':
      return RAPIER.ColliderDesc.capsule(s.halfHeight, s.radius)
    case 'cylinder':
      return RAPIER.ColliderDesc.cylinder(s.halfHeight, s.radius)
    case 'cone':
      return RAPIER.ColliderDesc.cone(s.halfHeight, s.radius)
    case 'hull':
      return RAPIER.ColliderDesc.convexHull(s.points)
    case 'trimesh':
      return RAPIER.ColliderDesc.trimesh(s.vertices, s.indices)
  }
}
