/**
 * Placement lint, measured where the truth is: the running game's own
 * colliders (tile solids, terrain, static bodies), with every object put
 * back where the scene file has it. Answers "does each thing that should
 * stand stand on something, and is anything stuck in a wall or off the
 * map?" (rules and wording: shared/placement.ts). Run on request (play_game
 * reports it when the game starts); cheap: a shape cast and an overlap test
 * per object, one pass over each map's painted cells. In 3D it also asks
 * "can the player leave the playable area?": a walk over the ground from
 * the player's start, on a coarse grid, through every gap and over every
 * wall its jump clears, until it reaches an edge with nothing below (or
 * finds none), and it names wall-like objects that have no collision.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { Box3, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { SceneDoc, Entity as SceneEntity } from '@shared/scene'
import { entityLayers, sceneLayers } from '@shared/layers2d/ops'
import { kit2dItem, parseKitSprite } from '@shared/kit2d/catalog'
import {
  DROP_GAP, FLOAT_GAP, FLOATS_TAG, GROUND_WALKERS, GROUNDED_TAG, LOOK_DOWN, SINK_DEPTH,
  kitItemStands, placementLines, tileIssueLines, tilePlacementIssues, type PlacementIssue,
} from '@shared/placement'
import type { BodyImpl, PhysicsWorld } from './physics/world'
import type { EntityImpl, SceneWorld } from './world'

/** What a reachability check gets: the scene's player (its scene-file position) and the pickups to test. */
export interface ReachQuestion {
  world: SceneWorld
  /** The platformer hero, where the scene file puts it, with its behavior's parameters. */
  player: { id: string; at: Vector3; params: Record<string, unknown> } | null
  pickups: { id: string; at: Vector3 }[]
}

/** Ids of the pickups that cannot be reached, or null when it cannot tell (no side-view map, no hero). */
export type ReachabilityHook = (question: ReachQuestion) => readonly string[] | null

export interface PlacementInput {
  doc: SceneDoc
  world: SceneWorld
  physics: PhysicsWorld
  /** "Unreachable pickups": the level generator's reachability check (placement-reach.ts), when given. */
  reachability?: ReachabilityHook
}

interface Pose {
  position: Vector3
  quaternion: Quaternion
}

const _s = new Vector3()
const _e = new Euler()

/** World pose of every entity as the scene file places it (before anything moved). */
export function authoredPoses(entities: readonly SceneEntity[]): Map<string, Pose> {
  const byId = new Map(entities.map((e) => [e.id, e]))
  const world = new Map<string, Matrix4>()
  const matrixOf = (e: SceneEntity, depth = 0): Matrix4 => {
    const cached = world.get(e.id)
    if (cached) return cached
    const { position: p, rotation: r, scale: s } = e.transform
    const local = new Matrix4().compose(
      new Vector3(p[0], p[1], p[2]),
      new Quaternion().setFromEuler(_e.set(MathUtils.degToRad(r[0]), MathUtils.degToRad(r[1]), MathUtils.degToRad(r[2]), 'XYZ')),
      new Vector3(s[0], s[1], s[2]),
    )
    const parent = e.parent ? byId.get(e.parent) : undefined
    const out = parent && depth < 64 ? new Matrix4().multiplyMatrices(matrixOf(parent, depth + 1), local) : local
    world.set(e.id, out)
    return out
  }
  const out = new Map<string, Pose>()
  for (const e of entities) {
    const position = new Vector3()
    const quaternion = new Quaternion()
    matrixOf(e).decompose(position, quaternion, _s)
    out.set(e.id, { position, quaternion })
  }
  return out
}

type Role = { stands: boolean; falls: boolean; pickup: boolean; mover: boolean }

const tagsOf = (e: SceneEntity): string[] => {
  const tags = (e.components as { tags?: unknown }).tags
  return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : []
}
const behaviorsOf = (e: SceneEntity): Record<string, Record<string, unknown>> => (e.components.behaviors ?? {}) as Record<string, Record<string, unknown>>
/** Has something of its own to show or simulate (a "thing", not a folder). */
const isThing = (e: SceneEntity): boolean => {
  const c = e.components
  return !!(c.sprite || c.model || c.mesh || c.body || c.collider || c.tilemap || c.terrain || Object.keys(behaviorsOf(e)).length)
}

/** What the lint expects of an object; null: not checked. */
function roleOf(e: SceneEntity, doc: SceneDoc, gravityOn: boolean): Role | null {
  const c = e.components
  if (c.tilemap || c.terrain || c.camera || c.light && !c.sprite && !c.model && !c.mesh) return null
  const tags = tagsOf(e)
  if (tags.includes(FLOATS_TAG) || tags.includes('tilemap-part')) return null
  const behaviors = behaviorsOf(e)
  const names = Object.keys(behaviors)
  const walker = names.some((n) => GROUND_WALKERS.has(n) && !(n === 'Patroller' && behaviors[n]?.gravity === 0))
  const gravityBody = c.body?.kind === 'dynamic' && c.body.gravityScale !== 0
  const kit = c.sprite?.image ? parseKitSprite(c.sprite.image) : null
  const kitItem = kit ? kit2dItem(kit.id) : null
  const kitStands = doc.mode === '2d' && kit?.view === 'side' && !!kitItem && kitItemStands(kitItem)
  const falls = gravityOn && (gravityBody || walker)
  const stands = gravityOn && (falls || kitStands || tags.includes(GROUNDED_TAG))
  const pickup = names.includes('Pickup') || kitItem?.category === 'items'
  const mover = !!c.body && c.body.kind !== 'static' && !(c.collider?.trigger)
  if (!stands && !pickup && !mover) return null
  return { stands, falls, pickup, mover }
}

/** A Rapier shape at a pose, for the queries. */
interface Probe {
  shape: RAPIER.Shape
  position: { x: number; y: number; z: number }
  rotation: { x: number; y: number; z: number; w: number }
  /** Pickups: their middle (a point inside ground can't be reached). */
  center: { x: number; y: number; z: number }
}

const _q = new Quaternion()
const _q2 = new Quaternion()
const _v = new Vector3()
const _v2 = new Vector3()

/** The object's collider put back where the scene file has the object. */
function colliderProbe(body: BodyImpl, pose: Pose, planar: boolean): Probe | null {
  const raw = body.collider?.raw
  if (!raw) return null
  const bt = body.raw.translation()
  const br = body.raw.rotation()
  const ct = raw.translation()
  const cr = raw.rotation()
  // The collider relative to its body now, then placed on the body's authored pose.
  const inv = _q.set(br.x, br.y, br.z, br.w).invert()
  const local = _v.set(ct.x - bt.x, ct.y - bt.y, ct.z - bt.z).applyQuaternion(inv)
  const localRot = _q2.copy(inv).multiply(new Quaternion(cr.x, cr.y, cr.z, cr.w))
  const p = _v2.copy(local).applyQuaternion(pose.quaternion).add(pose.position)
  const r = pose.quaternion.clone().multiply(localRot)
  const position = { x: p.x, y: p.y, z: planar ? 0 : p.z }
  return { shape: raw.shape, position, rotation: { x: r.x, y: r.y, z: r.z, w: r.w }, center: position }
}

/** No collider: the lower middle of what is drawn (a sprite's drawn body, else its quad, else the object's box), at its authored place. */
function drawnProbe(entity: EntityImpl, pose: Pose, planar: boolean): { feet: Probe; lower: Probe; bottom: number; halfWidth: number } | null {
  let minX: number, maxX: number, minY: number, maxY: number, z: number
  const quad = entity.spriteBox()
  // Not the frame's empty margins: a sprite stands on its drawn feet.
  const layout = quad ? quad.fit ?? quad : null
  if (layout) {
    entity.object3D.updateWorldMatrix(true, false)
    entity.object3D.matrixWorld.decompose(_v, _q, _s)
    const sx = Math.abs(_s.x)
    const sy = Math.abs(_s.y)
    const cx = pose.position.x + layout.centerX * sx
    const cy = pose.position.y + layout.centerY * sy
    minX = cx - (layout.width * sx) / 2
    maxX = cx + (layout.width * sx) / 2
    minY = cy - (layout.height * sy) / 2
    maxY = cy + (layout.height * sy) / 2
    z = planar ? 0 : pose.position.z
  } else {
    const box = new Box3().setFromObject(entity.object3D)
    if (box.isEmpty()) return null
    // Measured now: put it back where the scene file has it.
    entity.object3D.getWorldPosition(_v)
    box.translate(_v2.copy(pose.position).sub(_v))
    minX = box.min.x
    maxX = box.max.x
    minY = box.min.y
    maxY = box.max.y
    z = planar ? 0 : (box.min.z + box.max.z) / 2
  }
  const w = maxX - minX
  const h = maxY - minY
  if (!(w > 0) || !(h > 0)) return null
  const halfWidth = Math.max(0.03, w * 0.15)
  const cx = (minX + maxX) / 2
  const depth = planar ? 0.25 : Math.max(0.03, w * 0.15)
  const feet: Probe = {
    shape: new RAPIER.Cuboid(halfWidth, 0.02, depth),
    position: { x: cx, y: minY + 0.02, z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    center: { x: cx, y: (minY + maxY) / 2, z },
  }
  const lowerHalf = Math.max(0.03, h / 4)
  const lower: Probe = {
    shape: new RAPIER.Cuboid(Math.max(0.03, w / 4), lowerHalf, depth),
    position: { x: cx, y: minY + lowerHalf, z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    center: feet.center,
  }
  return { feet, lower, bottom: minY, halfWidth }
}

const DOWN = { x: 0, y: -1, z: 0 }

/** The lint's lines (empty when everything stands where it should). */
export function placementReport(input: PlacementInput): string[] {
  const { doc, world, physics } = input
  const planar = doc.mode === '2d'
  const gravityOn = doc.gravity[1] < -1e-6 || (!planar && Math.hypot(...doc.gravity) > 1e-6)
  const poses = authoredPoses(doc.entities)
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const layerOf = planar ? entityLayers(doc) : null
  const scrolls = new Set(sceneLayers(doc).filter((l) => l.parallax[0] !== 1 || l.parallax[1] !== 1).map((l) => l.id))
  const disabled = (e: SceneEntity): boolean => {
    for (let x: SceneEntity | undefined = e, d = 0; x && d < 64; x = x.parent ? byId.get(x.parent) : undefined, d++) if (!x.enabled) return true
    return false
  }
  /** A part of another object (it moves with it): its owner is what counts. */
  const isPart = (e: SceneEntity): boolean => {
    for (let x = e.parent ? byId.get(e.parent) : undefined, d = 0; x && d < 64; x = x.parent ? byId.get(x.parent) : undefined, d++) if (isThing(x)) return true
    return false
  }

  // What to check.
  const checked: { e: SceneEntity; entity: EntityImpl; role: Role; pose: Pose }[] = []
  const candidateIds = new Set<string>()
  for (const e of doc.entities) {
    if (disabled(e) || isPart(e)) continue
    if (layerOf && scrolls.has(layerOf.get(e.id) ?? '')) continue
    const role = roleOf(e, doc, gravityOn)
    if (!role) continue
    const entity = world.getEntity(e.id)
    const pose = poses.get(e.id)
    if (!entity || entity.destroyed || !pose) continue
    checked.push({ e, entity, role, pose })
    candidateIds.add(e.id)
  }
  if (!checked.length && !world.tilemapEntities.size) return []

  const familyOf = (entity: EntityImpl) => (other: EntityImpl) => {
    for (let x: EntityImpl | null = other; x; x = x.parentEntity) if (x === entity) return true
    for (let x: EntityImpl | null = entity; x; x = x.parentEntity) if (x === other) return true
    return false
  }
  const walkerBody = (body: BodyImpl) => !!body.character || body.entity.api.behaviors.some((b) => GROUND_WALKERS.has(b))
  /** Level geometry: static colliders that are not themselves things being checked (tile solids, terrain, walls, platforms). */
  const groundPiece = (body: BodyImpl) => body.kind === 'static' && !candidateIds.has(body.entity.id) && !body.entity.api.behaviors.includes('OneWayPlatform')

  /**
   * What something is stuck in, named so the line points at the right thing: a map's solid tiles, or
   * the object by name and id (a leftover starter ground, a wall in the wrong place: that may be what to move).
   */
  const whatIs = (other: BodyImpl | null, fallback: string): string => {
    if (!other) return fallback
    const owner = other.entity as EntityImpl
    if (world.tilemapEntities.has(owner)) return `the solid tiles of map "${owner.name}"`
    return `"${owner.name}" (${owner.id})`
  }

  const issues: PlacementIssue[] = []
  const at =(pose: Pose): [number, number, number] => [pose.position.x, pose.position.y, planar ? 0 : pose.position.z]

  // Sprites' drawn boxes, for things without colliders standing on other drawn things (a crate on a crate).
  const quads: { entity: EntityImpl; minX: number; maxX: number; top: number }[] = []
  if (planar) {
    for (const entity of world.entities.values()) {
      const quad = entity.spriteBox()
      const layout = quad ? quad.fit ?? quad : null
      if (!layout || !entity.active) continue
      entity.object3D.updateWorldMatrix(true, false)
      entity.object3D.matrixWorld.decompose(_v, _q, _s)
      const cx = _v.x + layout.centerX * Math.abs(_s.x)
      const halfW = (layout.width * Math.abs(_s.x)) / 2
      quads.push({ entity, minX: cx - halfW, maxX: cx + halfW, top: _v.y + (layout.centerY + layout.height / 2) * Math.abs(_s.y) })
    }
  }

  // The maps that collide (their area), and each map's own trees and decor.
  const maps: { name: string; minX: number; maxX: number; minY: number; maxY: number }[] = []
  const tileLines: string[] = []
  for (const mapEntity of world.tilemapEntities) {
    const tilemap = mapEntity.tilemap
    const loaded = tilemap?.loaded
    if (!tilemap || !loaded || !mapEntity.active) continue
    if (layerOf && scrolls.has(layerOf.get(mapEntity.id) ?? '')) continue
    const corner = tilemap.cellToWorld(0, 0)
    const left = corner.x - 0.5
    const top = corner.y + 0.5
    const label = `"${mapEntity.name}"`
    if (tilemap.component.collider !== false) maps.push({ name: `${label} (x ${round(left)}..${round(left + tilemap.width)}, y ${round(top - tilemap.height)}..${round(top)})`, minX: left, maxX: left + tilemap.width, minY: top - tilemap.height, maxY: top })
    const resolver = tilemap.resolver
    if (resolver) tileLines.push(...tileIssueLines(label, tilePlacementIssues(loaded.doc, loaded.data, resolver)))
  }
  /** 2D with maps: outside all of them (by more than half a meter)? Then that is all there is to say about it. */
  const outsideMaps = (pose: Pose) => {
    if (!planar || !maps.length) return false
    const { x, y } = pose.position
    return !maps.some((m) => x >= m.minX - 0.5 && x <= m.maxX + 0.5 && y >= m.minY - 0.5 && y <= m.maxY + 0.5)
  }

  for (const { e, entity, role, pose } of checked) {
    const family = familyOf(entity)
    if (outsideMaps(pose)) {
      issues.push({ id: e.id, name: e.name, at: at(pose), problem: { kind: 'outside', map: maps.map((m) => m.name).join(' or ') } })
      continue
    }
    const body = entity.body
    const solid = body?.collider && !body.collider.trigger ? colliderProbe(body, pose, planar) : null
    const drawn = solid ? null : drawnProbe(entity, pose, planar)
    const sensor = !solid && body?.collider ? colliderProbe(body, pose, planar) : null

    // Stuck in solid ground or a wall (pickups: only when their middle is, a coin half in the grass is still collected).
    const insideTest = role.pickup && !solid ? null : solid ?? drawn?.lower ?? null
    let inside = false
    if (insideTest) {
      let depth = 0
      let deepest: BodyImpl | null = null
      physics.world.intersectionsWithShape(insideTest.position, insideTest.rotation, insideTest.shape, (collider) => {
        const contact = insideTest.shape.contactShape(insideTest.position, insideTest.rotation, collider.shape, collider.translation(), collider.rotation(), 0)
        if (contact && contact.distance < 0 && -contact.distance > depth) {
          depth = -contact.distance
          deepest = physics.bodyOfCollider(collider) ?? deepest
        }
        return true
      }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, body?.raw, (collider) => {
        const other = physics.bodyOfCollider(collider)
        return !!other && !other.entity.destroyed && groundPiece(other) && !family(other.entity as EntityImpl)
      })
      if (depth > SINK_DEPTH) {
        inside = true
        issues.push({ id: e.id, name: e.name, at: at(pose), problem: { kind: 'inside', depth, what: whatIs(deepest, 'solid ground or a wall') } })
      }
    }
    if (!inside && role.pickup && (sensor || drawn)) {
      const c = (sensor ?? drawn!.feet).center
      let buriedIn: BodyImpl | null = null
      let buried = false
      physics.world.intersectionsWithPoint(c, (collider) => {
        buried = true
        buriedIn = physics.bodyOfCollider(collider) ?? null
        return false
      }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, body?.raw, (collider) => {
        const other = physics.bodyOfCollider(collider)
        return !!other && groundPiece(other) && !family(other.entity as EntityImpl)
      })
      if (buried) {
        inside = true
        issues.push({ id: e.id, name: e.name, at: at(pose), problem: { kind: 'inside', depth: null, what: whatIs(buriedIn, 'solid ground') } })
      }
    }
    if (inside || !role.stands) continue

    // Standing on something.
    const probe = solid ?? drawn?.feet ?? null
    if (!probe) continue
    const hit = physics.world.castShape(probe.position, probe.rotation, DOWN, probe.shape, 0, LOOK_DOWN, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, body?.raw, (collider) => {
      const other = physics.bodyOfCollider(collider)
      return !!other && !other.entity.destroyed && other.entity.active && !family(other.entity as EntityImpl) && !walkerBody(other)
    })
    let gap: number | null = hit ? hit.time_of_impact : null
    if (drawn && (gap === null || gap > FLOAT_GAP)) {
      // Resting on another drawn thing (no collider of its own) counts.
      const minX = probe.position.x - drawn.halfWidth
      const maxX = probe.position.x + drawn.halfWidth
      for (const q of quads) {
        if (q.entity === entity || family(q.entity) || q.maxX <= minX || q.minX >= maxX) continue
        const d = drawn.bottom - q.top
        if (d >= -SINK_DEPTH && d <= FLOAT_GAP) { gap = Math.max(0, d); break }
      }
    }
    const limit = role.falls ? DROP_GAP : FLOAT_GAP
    if (gap === null || gap > limit) issues.push({ id: e.id, name: e.name, at: at(pose), problem: { kind: role.falls ? 'drops' : 'floats', gap } })
  }

  // Unreachable pickups (hook for the level generator's reachability check).
  const pickups = checked.filter((c) => c.role.pickup && !issues.some((i) => i.id === c.e.id))
  const hero = checked.find((c) => behaviorsOf(c.e).PlatformerCharacter && !issues.some((i) => i.id === c.e.id))
  const player = hero ? { id: hero.e.id, at: hero.pose.position, params: world.resolvedParams(hero.e.id, 'PlatformerCharacter') ?? {} } : null
  const unreachable = pickups.length && input.reachability ? input.reachability({ world, player, pickups: pickups.map((p) => ({ id: p.e.id, at: p.pose.position })) }) : null
  if (unreachable) for (const p of pickups) if (unreachable.includes(p.e.id)) issues.push({ id: p.e.id, name: p.e.name, at: at(p.pose), problem: { kind: 'unreachable' } })

  if (!planar && gravityOn) issues.push(...boundsIssues(doc, world, physics, poses, disabled, issues))

  return placementLines(issues, tileLines, planar)
}

// --- 3D: can the player leave the playable area? ----------------------------------------------------

/** The 3D player characters whose jump the walk below uses. */
const PLAYERS_3D = ['ThirdPersonCharacter', 'FirstPersonCharacter'] as const
/** Names of things meant to keep the player in. */
const WALL_NAME = /(^|[^a-z])(wall|walls|fence|fences|barrier|railing|palisade|rampart|boundary|border)([^a-z]|$)/i
/** Cells the walk visits at one cell size before trying a coarser one. */
const WALK_CELLS = 3000
const WALK_SIZES = [0.5, 1, 2, 4, 8]

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/**
 * Two kinds of lines: the player can walk or jump off the world from its start (the first edge
 * found, and the wall it jumps over to get there, if any), and wall-like objects anyone walks through.
 */
export function boundsIssues(
  doc: SceneDoc,
  world: SceneWorld,
  physics: PhysicsWorld,
  poses: Map<string, Pose>,
  disabled: (e: SceneEntity) => boolean,
  known: readonly PlacementIssue[] = [],
): PlacementIssue[] {
  const player = doc.entities.find((e) => !disabled(e) && PLAYERS_3D.some((b) => behaviorsOf(e)[b]))
  if (!player) return []
  const issues: PlacementIssue[] = []
  const at = (pose: Pose): [number, number, number] => [pose.position.x, pose.position.y, pose.position.z]

  // Wall-like things without collision (a wall drawn with no collider, nor any part with one).
  const solidWithin = (entity: EntityImpl, depth = 0): boolean => {
    if (entity.body?.collider && !entity.body.collider.trigger) return true
    return depth < 8 && entity.childEntities.some((c) => solidWithin(c, depth + 1))
  }
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  let passable = 0
  for (const e of doc.entities) {
    if (passable >= 3 || disabled(e) || !WALL_NAME.test(`${e.name} ${e.id}`) || !(e.components.mesh || e.components.model || e.components.copyOf)) continue
    const parent = e.parent ? byId.get(e.parent) : undefined
    if (parent && WALL_NAME.test(`${parent.name} ${parent.id}`)) continue
    const entity = world.getEntity(e.id)
    const pose = poses.get(e.id)
    if (!entity || !pose || solidWithin(entity)) continue
    const box = new Box3().setFromObject(entity.object3D)
    if (box.isEmpty()) continue
    const size = box.getSize(new Vector3())
    if (size.y < 0.8 || Math.max(size.x, size.z) < 1.5) continue
    issues.push({ id: e.id, name: e.name, at: at(pose), problem: { kind: 'passable' } })
    passable++
  }

  // The walk: only when the player stands somewhere to begin with (else "drops" already says so).
  if (known.some((i) => i.id === player.id)) return issues
  const pose = poses.get(player.id)
  if (!pose || !world.getEntity(player.id)) return issues
  const behavior = PLAYERS_3D.find((b) => behaviorsOf(player)[b])!
  const params = world.resolvedParams(player.id, behavior) ?? {}
  const third = behavior === 'ThirdPersonCharacter'
  // Measured: the default hero (jump 1.2 m, step 0.35 m) gets onto a 1.7 m wall and not a 1.8 m one.
  const clears = num(params.jumpHeight, third ? 1.2 : 1) + (third ? num(params.stepHeight, 0.35) : 0.35) + 0.2
  const walls = (collider: RAPIER.Collider) => {
    const body = physics.bodyOfCollider(collider)
    return !!body && !body.entity.destroyed && body.entity.active && body.kind !== 'dynamic' && !body.character && !body.entity.api.behaviors.some((b) => GROUND_WALKERS.has(b))
  }
  const SENSORS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  /** What the last `groundAt` stood on. */
  let under: BodyImpl | null = null
  /** Ground under (x, z) from height `top` down: its height, NaN when `top` is inside something solid, null when nothing is below. */
  const groundAt = (x: number, z: number, top: number): number | null => {
    ray.origin = { x, y: top, z }
    const hit = physics.world.castRay(ray, 100_000, true, SENSORS, undefined, undefined, undefined, walls)
    under = hit ? physics.bodyOfCollider(hit.collider) ?? null : null
    if (!hit) return null
    return hit.timeOfImpact < 1e-4 ? Number.NaN : top - hit.timeOfImpact
  }
  const ball = new RAPIER.Ball(0.3)
  const still = { x: 0, y: 0, z: 0, w: 1 }
  /** What a body-wide sphere meets moving `length` from (x, y, z) along (dx, dz). */
  const blockedBy = (x: number, y: number, z: number, dx: number, dz: number, length: number): BodyImpl | null => {
    const hit = physics.world.castShape({ x, y, z }, still, { x: dx, y: 0, z: dz }, ball, 0, length, true, SENSORS, undefined, undefined, undefined, walls)
    return hit ? physics.bodyOfCollider(hit.collider) ?? null : null
  }
  const tops = new Map<BodyImpl, number>()
  const topOf = (wall: BodyImpl): number => {
    let top = tops.get(wall)
    if (top === undefined) {
      const box = new Box3().setFromObject(wall.entity.object3D)
      top = box.isEmpty() ? Number.NaN : box.max.y
      tops.set(wall, top)
    }
    return top
  }


  const start = pose.position
  const ground0 = groundAt(start.x, start.z, start.y + 1)
  if (ground0 === null || Number.isNaN(ground0)) return issues
  const step = third ? num(params.stepHeight, 0.35) : 0.35
  const isTerrain = (body: BodyImpl | null) => !!body && !!(body.entity as EntityImpl).terrain
  interface Cell { i: number; j: number; g: number; over: { name: string; height: number } | null }
  type Walk = { edge: [number, number, number]; over: Cell['over'] } | 'closed' | 'too big'
  const STEPS: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  /**
   * Over the ground from the start, cell by cell, until it reaches a place with nothing below.
   * Without `jumps` only walking (terrain slopes, steps, gaps); with them, over every wall the jump clears.
   */
  const walk = (size: number, jumps: boolean): Walk => {
    const seen = new Set<string>(['0,0'])
    const queue: Cell[] = [{ i: 0, j: 0, g: ground0, over: null }]
    let head = 0
    while (head < queue.length) {
      if (seen.size > WALK_CELLS) return 'too big'
      const cell = queue[head++]!
      const ax = start.x + cell.i * size
      const az = start.z + cell.j * size
      for (const [di, dj] of STEPS) {
        const key = `${cell.i + di},${cell.j + dj}`
        if (seen.has(key)) continue
        // A wall taller than the jump stops it (tested above the jump's reach).
        if (blockedBy(ax, cell.g + clears + 0.35, az, di, dj, size)) continue
        // Walking only: a low wall (not the slope of a terrain) stops it too.
        const low = blockedBy(ax, cell.g + 0.5, az, di, dj, size)
        const lowWall = low && !isTerrain(low) ? low : null
        if (!jumps && lowWall) continue
        const bx = ax + di * size
        const bz = az + dj * size
        const g = groundAt(bx, bz, cell.g + clears + 0.3)
        const onto = under
        let over = cell.over
        if (!over && lowWall && Number.isFinite(topOf(lowWall))) over = { name: lowWall.entity.name, height: topOf(lowWall) - cell.g }
        if (g === null) return { edge: [bx, cell.g, bz], over }
        if (Number.isNaN(g) || g > cell.g + clears) continue
        // Up onto something that is not ground to walk on (a wall's top): only by jumping.
        const climb = g - cell.g
        if (climb > step + 0.1 && !isTerrain(onto)) {
          if (!jumps) continue
          if (!over && onto) over = { name: onto.entity.name, height: climb }
        }
        seen.add(key)
        queue.push({ i: cell.i + di, j: cell.j + dj, g, over })
      }
    }
    return 'closed'
  }
  for (const size of WALK_SIZES) {
    const walking = walk(size, false)
    if (walking === 'too big') continue
    const result = walking === 'closed' ? walk(size, true) : walking
    if (typeof result === 'object') issues.push({ id: player.id, name: player.name, at: at(pose), problem: { kind: 'escapes', edge: result.edge, over: result.over, clears } })
    // Walked everywhere it can (or jumped everywhere) without finding an edge: the play area is closed.
    if (result !== 'too big') break
  }
  return issues
}

const round = (v: number) => Math.round(v * 100) / 100
