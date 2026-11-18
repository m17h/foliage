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
import { Box3, Euler, MathUtils, Matrix4, Quaternion, Vector3, type Mesh, type Object3D } from 'three'
import type { SceneDoc, Entity as SceneEntity } from '@shared/scene'
import { entityLayers, sceneLayers } from '@shared/layers2d/ops'
import { kit2dItem, parseKitSprite } from '@shared/kit2d/catalog'
import {
  DROP_GAP, FLOAT_GAP, FLOATS_TAG, GROUND_WALKERS, GROUNDED_TAG, LOOK_DOWN, SINK_DEPTH,
  kitItemStands, ownerOf, placementLines, tileIssueLines, tilePlacementIssues, type PlacementIssue,
} from '@shared/placement'
import type { BodyImpl, PhysicsWorld } from './physics/world'
import type { EntityImpl, SceneWorld } from './world'
import { PLAYERS_3D, colliderBox, rapierQueries, shapeRadius, walkWayOut, wallsNear, wayMover, type WayBody, type WayQueries, type WayWalk } from './way-out'

/** What a reachability check gets: the scene's player (its scene-file position) and the pickups to test. */
export interface ReachQuestion {
  world: SceneWorld
  /** The platformer hero, where the scene file puts it, with its behavior's parameters. */
  player: { id: string; at: Vector3; params: Record<string, unknown> } | null
  pickups: { id: string; at: Vector3 }[]
}

/** Ids of the pickups that cannot be reached, or null when it cannot tell (no side-view map, no hero). */
export type ReachabilityHook = (question: ReachQuestion) => readonly string[] | null

/** Pits of the hero's side-view map that a short hop can't leave (the map object, the pit's floor in the world and its cells). */
export type PitHook = (question: Omit<ReachQuestion, 'pickups'>) => readonly { id: string; name: string; at: [number, number, number]; x0: number; x1: number; row: number }[] | null

export interface PlacementInput {
  doc: SceneDoc
  world: SceneWorld
  physics: PhysicsWorld
  /** "Unreachable pickups": the level generator's reachability check (placement-reach.ts), when given. */
  reachability?: ReachabilityHook
  /** "Pits a short hop can't leave": the same check with quick taps of jump (placement-reach.ts), when given. */
  pits?: PitHook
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
    const standsOn = (collider: RAPIER.Collider) => {
      const other = physics.bodyOfCollider(collider)
      return !!other && !other.entity.destroyed && other.entity.active && !family(other.entity as EntityImpl) && !walkerBody(other)
    }
    const cast = (lift: number) => {
      const from = { x: probe.position.x, y: probe.position.y + lift, z: probe.position.z }
      const found = physics.world.castShape(from, probe.rotation, DOWN, probe.shape, 0, LOOK_DOWN + lift, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, body?.raw, standsOn)
      return found ? Math.max(0, found.time_of_impact - lift) : null
    }
    // A shape that starts a hair inside the ground, centred over it, can miss it (Rapier): then again from just above.
    let gap: number | null = cast(0) ?? cast(SINK_DEPTH)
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
  const pits = player && input.pits ? input.pits({ world, player }) : null
  if (pits) for (const p of pits) issues.push({ id: p.id, name: p.name, at: p.at, problem: { kind: 'pit', x0: p.x0, x1: p.x1, row: p.row } })

  if (!planar && gravityOn) issues.push(...boundsIssues(doc, world, physics, poses, disabled, issues))

  return placementLines(issues, tileLines, planar)
}

// --- 3D: can the player leave the playable area? ----------------------------------------------------

/** Names of things meant to keep the player in. */
const WALL_NAME = /(^|[^a-z])(wall|walls|fence|fences|barrier|railing|palisade|rampart|boundary|border)([^a-z]|$)/i
/** Climbable walls told at most. */
const MAX_CLIMBABLE = 3
/** A drop (m) past a wall that counts as falling out of the level (as the characters' "respawn after a fall" of 8 m does, with room). */
const FALL_DROP = 5

const _box = new Box3()

/** World box of an object's own drawing, without its child objects. */
function ownBox(entity: EntityImpl, out = new Box3()): Box3 {
  out.makeEmpty()
  const children = new Set<Object3D>(entity.childEntities.map((c) => c.object3D))
  entity.object3D.updateWorldMatrix(true, true)
  const visit = (o: Object3D) => {
    if (o !== entity.object3D && children.has(o)) return
    const mesh = o as Mesh
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const b = mesh.geometry.boundingBox
      if (b) out.union(_box.copy(b).applyMatrix4(mesh.matrixWorld))
    }
    for (const c of o.children) visit(c)
  }
  visit(entity.object3D)
  return out
}

/** Distance between two boxes across the ground (0 when they overlap). */
function gapXZ(a: Box3, b: Box3): number {
  const dx = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x)
  const dz = Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z)
  return Math.hypot(dx, dz)
}

/**
 * Three kinds of lines: the player can walk or jump off the world from its start (the first edge
 * found, with the walls of the gap or the wall it jumps over); a wall that holds the player in can
 * be climbed from a crate or prop next to it; wall-like objects anyone walks through.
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
  const playerEntity = world.getEntity(player.id)
  if (!pose || !playerEntity) return issues
  const behavior = PLAYERS_3D.find((b) => behaviorsOf(player)[b])!
  const mover = wayMover(behavior, world.resolvedParams(player.id, behavior) ?? {})
  // A body as wide as the player's own collider, measured around its middle.
  const radius = shapeRadius(playerEntity.body?.collider?.raw.shape)
  const owner = ownerOf(doc)
  const met = new Map<BodyImpl, WayBody>()
  /** Each object's box (a copy: all its solid parts). */
  const boxes = new Map<string, Box3>()
  const bodyOf = (collider: RAPIER.Collider): WayBody | null => {
    const body = physics.bodyOfCollider(collider)
    if (!body || body.entity.destroyed || !body.entity.active || body.kind === 'dynamic' || body.character || body.entity.api.behaviors.some((b) => GROUND_WALKERS.has(b))) return null
    let found = met.get(body)
    if (!found) {
      const entity = body.entity as EntityImpl
      const who = owner(entity.id)
      // The collider's own shape (rotated, a mesh, or nothing drawn at all); what is drawn when it has none.
      const shaped = colliderBox(collider)
      const own = shaped ? new Box3(new Vector3(...shaped.min), new Vector3(...shaped.max)) : ownBox(entity)
      const box = boxes.get(who.id)
      if (box) box.union(own)
      else if (!own.isEmpty()) boxes.set(who.id, own.clone())
      const all = boxes.get(who.id)
      found = { id: who.id, name: who.name, top: all && !all.isEmpty() ? all.max.y : Number.NaN, terrain: !!entity.terrain }
      met.set(body, found)
    }
    return found
  }
  const q = rapierQueries(physics.world, radius, bodyOf)
  const start = pose.position
  const ground0 = q.ground(start.x, start.z, start.y + 1).y
  if (ground0 === null || Number.isNaN(ground0)) return issues
  const walk = walkWayOut({ x: start.x, z: start.z }, ground0, mover, q)
  if (walk.state === 'open') {
    const exit = walk.exits[0]!
    // Out over a wall that only a crate or prop next to it gets the player onto: that is what to say.
    const climbs = exit.over ? climbableIssues(doc, world, disabled, player.id, walk, q, mover, radius, owner, bodyOf, boxes, poses) : []
    const climbed = climbs.find((c) => c.id === exit.over!.id)
    if (climbed) issues.push(climbed)
    else {
      const between = exit.over ? [] : wallsNear(q, exit).slice(0, 2).map((b) => b.name)
      issues.push({ id: player.id, name: player.name, at: at(pose), problem: { kind: 'escapes', edge: exit.edge, over: exit.over, clears: mover.clears, between } })
    }
  } else if (walk.state === 'closed') {
    issues.push(...climbableIssues(doc, world, disabled, player.id, walk, q, mover, radius, owner, bodyOf, boxes, poses))
  }
  return issues
}

/**
 * Walls that hold the player in (the walk stopped at them and never stood past them) that a
 * crate or prop next to them lets it climb: from the prop's top the jump gets onto the wall (its
 * top is within the jump and step), and the prop is near enough for a running jump.
 */
function climbableIssues(
  doc: SceneDoc,
  world: SceneWorld,
  disabled: (e: SceneEntity) => boolean,
  playerId: string,
  walk: WayWalk,
  q: WayQueries,
  mover: ReturnType<typeof wayMover>,
  radius: number,
  owner: (id: string) => { id: string; name: string },
  bodyOf: (collider: RAPIER.Collider) => WayBody | null,
  boxes: Map<string, Box3>,
  poses: Map<string, Pose>,
): PlacementIssue[] {
  // The walls that hold it in: whatever they are (a wall, a fence, a rock, a building, an invisible
  // collider), past them is the void: nothing below, or a drop of more than FALL_DROP. Past them on
  // ground (a next area, a level exit, a yard) climbing may be the way on: not told.
  const walls = new Map<string, WayBody>()
  const checked = new Set<string>()
  for (const h of walk.holds) {
    if (checked.has(h.body.id) || h.body.terrain || checked.size > 200) continue
    const box = boxes.get(h.body.id)
    // A wall the jump clears from the ground is a way out of its own (the "can leave" line).
    if (!box || box.isEmpty() || box.max.y - h.g <= mover.clears) continue
    const top = box.max.y + 1
    // Along the way it was stopped, over the wall until past it (at most a few meters thick).
    let past: { y: number | null } | null = null
    let over = false
    for (let d = 0.25; d <= 8; d += 0.25) {
      const g = q.ground(h.x + h.dx * d, h.z + h.dz * d, top)
      const wall = g.y !== null && (Number.isNaN(g.y) || g.body?.id === h.body.id)
      if (wall) over = true
      else if (over) {
        past = g
        break
      }
    }
    if (!past) continue
    checked.add(h.body.id)
    if (past.y === null || past.y < h.g - FALL_DROP) walls.set(h.body.id, h.body)
  }
  if (!walls.size) return []

  // Things to stand on: solid objects that are not walls holding it in, ground, or characters.
  const props = new Map<string, { id: string; name: string; box: Box3 }>()
  for (const e of doc.entities) {
    const c = e.components
    if (e.id === playerId || disabled(e) || !c.collider || c.collider.trigger || c.terrain || c.tilemap) continue
    if (Object.keys(behaviorsOf(e)).some((b) => GROUND_WALKERS.has(b))) continue
    const entity = world.getEntity(e.id)
    const raw = entity?.body?.collider?.raw
    if (!entity || entity.destroyed || !entity.active || !raw) continue
    const who = owner(e.id)
    if (walls.has(who.id)) continue
    // Static ones as the walk knows them; one that can be pushed is stood on too.
    const dynamic = entity.body!.kind === 'dynamic'
    if (!dynamic) bodyOf(raw)
    const box = dynamic ? ownBox(entity) : boxes.get(who.id)
    // A top to stand on: as wide as the player (not a post or a lamp).
    if (!box || box.isEmpty() || box.max.y - box.min.y < 0.2 || Math.min(box.max.x - box.min.x, box.max.z - box.min.z) < radius * 1.5) continue
    const known = props.get(who.id)
    if (known) known.box.union(box)
    else props.set(who.id, { ...who, box: box.clone() })
  }

  // How far a running jump carries it while the feet are still high enough to step onto a top `rise` above the takeoff.
  const lift = mover.clears - mover.step
  const reach = (rise: number): number => {
    const h = Math.max(0, rise - mover.step)
    if (h > lift) return -1
    const v = Math.sqrt(2 * mover.gravity * lift)
    const t = (v + Math.sqrt(Math.max(0, v * v - 2 * mover.gravity * h))) / mover.gravity
    return mover.speed * t + radius
  }

  // Props it gets onto: from the ground it walks, then from props it got onto (crates stacked as steps).
  const tops = new Map<string, number>()
  const near = walk.size * 0.75 + radius
  for (const p of props.values()) {
    const top = p.box.max.y
    for (const c of walk.cells) {
      const dx = Math.max(0, p.box.min.x - c.x, c.x - p.box.max.x)
      const dz = Math.max(0, p.box.min.z - c.z, c.z - p.box.max.z)
      if (Math.hypot(dx, dz) <= near && top - c.g <= mover.clears && top > c.g - 0.05) {
        tops.set(p.id, top)
        break
      }
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    let more = false
    for (const p of props.values()) {
      if (tops.has(p.id)) continue
      for (const r of props.values()) {
        const from = tops.get(r.id)
        if (from === undefined) continue
        const rise = p.box.max.y - from
        if (rise <= mover.clears && gapXZ(r.box, p.box) <= Math.max(0, reach(rise))) {
          tops.set(p.id, p.box.max.y)
          more = true
          break
        }
      }
    }
    if (!more) break
  }

  /**
   * How far the wall is from the prop's edge, along the way a running jump from its top would go: a
   * body-wide ball from the middle of its top out to the jump's reach meets the wall's own collider
   * (any shape) first. Null: out of reach, or something else is in the way.
   */
  const gapTo = (p: { box: Box3 }, top: number, wall: WayBody, rise: number): number | null => {
    const far = reach(rise)
    if (far < 0) return null
    const cx = (p.box.min.x + p.box.max.x) / 2
    const cz = (p.box.min.z + p.box.max.z) / 2
    const hx = (p.box.max.x - p.box.min.x) / 2
    const hz = (p.box.max.z - p.box.min.z) / 2
    const y = top + Math.max(radius + 0.05, Math.min(0.5, rise / 2))
    let best: number | null = null
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      const dx = Math.cos(a)
      const dz = Math.sin(a)
      // From the middle to the edge of its top this way.
      const edge = Math.min(Math.abs(dx) > 1e-6 ? hx / Math.abs(dx) : Infinity, Math.abs(dz) > 1e-6 ? hz / Math.abs(dz) : Infinity)
      const hit = q.blocked(cx, y, cz, dx, dz, edge + far)
      if (!hit || hit.body.id !== wall.id) continue
      const gap = Math.max(0, hit.distance - edge + radius)
      if (best === null || gap < best) best = gap
    }
    return best
  }

  const issues: PlacementIssue[] = []
  for (const wall of walls.values()) {
    if (issues.length >= MAX_CLIMBABLE) break
    const wallBox = boxes.get(wall.id)!
    let best: { prop: { id: string; name: string }; over: number; gap: number; top: number } | null = null
    for (const p of props.values()) {
      const top = tops.get(p.id)
      if (top === undefined || top >= wallBox.max.y) continue
      const rise = wallBox.max.y - top
      if (rise > mover.clears) continue
      const gap = gapTo(p, top, wall, rise)
      if (gap === null) continue
      const over = mover.clears - rise
      if (!best || over > best.over) best = { prop: p, over, gap, top }
    }
    if (!best) continue
    const pose = poses.get(wall.id)
    const center = wallBox.getCenter(new Vector3())
    issues.push({
      id: wall.id,
      name: wall.name,
      at: pose ? [pose.position.x, pose.position.y, pose.position.z] : [center.x, center.y, center.z],
      problem: {
        kind: 'climbable',
        from: { id: best.prop.id, name: best.prop.name },
        top: best.top,
        gap: best.gap,
        wallTop: wallBox.max.y,
        reaches: best.top + mover.clears,
        // Far enough that a running jump from it no longer gets onto the wall.
        away: reach(wallBox.max.y - best.top) + 0.1,
      },
    })
  }
  return issues
}

const round = (v: number) => Math.round(v * 100) / 100
