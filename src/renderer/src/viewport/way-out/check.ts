/**
 * The editor's way-out check: builds a Rapier world from the scene's
 * colliders (protocol.ts) and runs the same walk the placement lint runs in
 * Play (runtime/way-out.ts), asking for every way out. One world, kept:
 * terrain colliders stay between checks while their triangles do. Runs in
 * the worker (way-out.worker.ts); tests run it directly.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { PLAYERS_3D, rapierQueries, walkWayOut, wallsNear, wayMover, type WayBody } from '@runtime/way-out'
import type { ShapeDesc } from '@runtime/physics/colliders'
import type { WayResult, WayScene } from './protocol'

/** Ways out told back at most. */
const MAX_EXITS = 16

let ready: Promise<void> | null = null

/** Rapier ready (once). */
export function rapierReady(): Promise<void> {
  ready ??= RAPIER.init()
  return ready
}
let world: RAPIER.World | null = null
let ground: RAPIER.RigidBody | null = null
let events: RAPIER.EventQueue | null = null
const terrains = new Map<string, { collider: RAPIER.Collider; body: WayBody }>()
let solids: RAPIER.Collider[] = []
const bodies = new Map<number, WayBody>()

function descOf(shape: ShapeDesc): RAPIER.ColliderDesc | null {
  switch (shape.kind) {
    case 'cuboid':
      return RAPIER.ColliderDesc.cuboid(shape.hx, shape.hy, shape.hz)
    case 'roundCuboid':
      return RAPIER.ColliderDesc.roundCuboid(shape.hx, shape.hy, shape.hz, shape.radius)
    case 'ball':
      return RAPIER.ColliderDesc.ball(shape.radius)
    case 'capsule':
      return RAPIER.ColliderDesc.capsule(shape.halfHeight, shape.radius)
    case 'cylinder':
      return RAPIER.ColliderDesc.cylinder(shape.halfHeight, shape.radius)
    case 'cone':
      return RAPIER.ColliderDesc.cone(shape.halfHeight, shape.radius)
    case 'hull':
      return RAPIER.ColliderDesc.convexHull(shape.points)
    case 'trimesh':
      return shape.indices.length >= 3 ? RAPIER.ColliderDesc.trimesh(shape.vertices, shape.indices) : null
  }
}

function build(scene: WayScene): void {
  world ??= new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  ground ??= world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  for (const c of solids) world.removeCollider(c, false)
  solids = []
  bodies.clear()
  const keep = new Set(scene.terrains.map((t) => t.key))
  for (const [key, t] of terrains) {
    if (keep.has(key)) continue
    world.removeCollider(t.collider, false)
    terrains.delete(key)
  }
  for (const t of scene.terrains) {
    let known = terrains.get(t.key)
    if (!known && t.indices.length >= 3) {
      const collider = world.createCollider(RAPIER.ColliderDesc.trimesh(t.positions, t.indices), ground)
      known = { collider, body: { id: t.id, name: t.name, top: Number.NaN, terrain: true } }
      terrains.set(t.key, known)
    }
    if (known) bodies.set(known.collider.handle, known.body)
  }
  for (const s of scene.solids) {
    const desc = descOf(s.shape)
    if (!desc) continue
    desc.setTranslation(s.position[0], s.position[1], s.position[2])
    desc.setRotation({ x: s.rotation[0], y: s.rotation[1], z: s.rotation[2], w: s.rotation[3] })
    const collider = world.createCollider(desc, ground)
    solids.push(collider)
    bodies.set(collider.handle, { id: s.id, name: s.name, top: s.top, terrain: false })
  }
  // The query structures follow the colliders after a step (nothing here moves).
  events ??= new RAPIER.EventQueue(true)
  world.step(events)
}

/** Every way out of the play area for the scene (null: the player stands on nothing). Await `rapierReady` first. */
export function checkWayOut(scene: WayScene): WayResult | null {
  build(scene)
  const { player } = scene
  if (!(PLAYERS_3D as readonly string[]).includes(player.behavior)) return null
  const q = rapierQueries(world!, player.radius, (collider) => bodies.get(collider.handle) ?? null)
  const [x, y, z] = player.at
  const ground0 = q.ground(x, z, y + 1).y
  if (ground0 === null || Number.isNaN(ground0)) return null
  const walk = walkWayOut({ x, z }, ground0, wayMover(player.behavior, player.params), q, { all: true })
  return {
    state: walk.state,
    exits: walk.exits.slice(0, MAX_EXITS).map((e) => ({
      edge: e.edge,
      from: e.from,
      over: e.over ? { id: e.over.id, name: e.over.name } : null,
      near: wallsNear(q, e).slice(0, 3).map((b) => ({ id: b.id, name: b.name })),
    })),
  }
}

