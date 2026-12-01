/**
 * Navigation for a game: one navmesh (and crowd) per running 3D scene, made
 * when a walker (NavAgent) or game code (`game.nav`) first asks, ticked once
 * per fixed step by the scene world, freed when the scene ends.
 */
import { Vector3 } from 'three'
import type { Entity, Game, Navigation } from '../api'
import { findGridPath, type Point } from '../gameplay/nav'
import { NavWorld } from './navmesh'

export { NavWorld } from './navmesh'
export type { NavStatus, Member, CrowdUser } from './navmesh'

const worlds = new WeakMap<object, NavWorld>()

/** The scene's navigation (made on first use in 3D scenes); null in 2D scenes. */
export function navWorldOf(game: Game, create = true): NavWorld | null {
  if (game.sceneMode === '2d') return null
  let world = worlds.get(game)
  if (world?.isDisposed) world = undefined
  if (!world && create) worlds.set(game, (world = new NavWorld(game)))
  return world ?? null
}

/** One fixed step of the scene's navigation (before behaviors' fixedUpdate). Nothing when nobody asked for it. */
export function stepNavigation(game: Game, dt: number): void {
  const world = worlds.get(game)
  if (world && !world.isDisposed) world.tick(dt)
}

/** The scene ends: its navmesh and crowd are freed. */
export function endNavigation(game: Game): void {
  const world = worlds.get(game)
  if (!world) return
  world.dispose()
  worlds.delete(game)
}

const _a = new Vector3()
const _b = new Vector3()
const _size = new Vector3()
const _down = new Vector3(0, -1, 0)

/** Is (x, z) free to stand on for a walker of the default size, near height y (the grid search used before the navmesh is ready)? */
function openAt(game: Game, x: number, y: number, z: number, cell: number): boolean {
  if (game.sceneMode === '2d') {
    return !game.physics.overlapBox(_a.set(x, y, 0), _size.set(cell * 0.85, cell * 0.85, 1)).some(blocks)
  }
  const hit = game.physics.raycast(_a.set(x, y + 1.5, z), _down, 6)
  const ground = hit ? hit.point.y : y
  return !game.physics.overlapBox(_b.set(x, ground + 1.05, z), _size.set(cell * 0.8, 1.1, cell * 0.8)).some(blocks)
}

function blocks(e: Entity): boolean {
  if (e.collider?.trigger) return false
  const kind = e.body?.kind
  return !kind || kind === 'static'
}

function gridPath(game: Game, from: Vector3, to: Vector3): Vector3[] | null {
  const flat = game.sceneMode === '2d'
  const cell = 0.5
  const p = (v: Vector3): Point => ({ x: v.x, y: flat ? v.y : v.z })
  const tilemap = game.tilemap as unknown as { findPath?: (a: Point, b: Point) => Point[] | null } | null
  let points: Point[] | null = null
  if (flat && typeof tilemap?.findPath === 'function') points = tilemap.findPath(p(from), p(to))
  else points = findGridPath(p(from), p(to), { cell, open: (x, y) => openAt(game, x, flat ? y : from.y, flat ? 0 : y, cell), maxSteps: 4000, margin: 8 })
  if (!points) return null
  return [from.clone(), ...points.map((q) => (flat ? new Vector3(q.x, q.y, 0) : new Vector3(q.x, from.y, q.y)))]
}

/** `game.nav`. */
export function navigationApi(game: Game): Navigation {
  return {
    get status() {
      return navWorldOf(game)?.status ?? 'off'
    },
    ready() {
      return navWorldOf(game)?.ready() ?? Promise.resolve(false)
    },
    path(from, to) {
      const world = navWorldOf(game)
      if (world?.status === 'ready' && world.query) return world.path(from, to)?.points ?? null
      return gridPath(game, from, to)
    },
    reachable(from, to) {
      const world = navWorldOf(game)
      if (world?.status === 'ready' && world.query) return !!world.path(from, to)?.complete
      const points = gridPath(game, from, to)
      return !!points && points[points.length - 1]!.distanceTo(to) < 1
    },
    closest(point, reach = 2) {
      const world = navWorldOf(game)
      if (world?.status === 'ready' && world.query) return world.closest(point, reach)
      return openAt(game, point.x, point.y, point.z, 0.5) ? point.clone() : null
    },
    randomPoint(around, radius) {
      const world = navWorldOf(game)
      if (world?.status === 'ready' && world.query) return world.randomPoint(around, radius)
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * Math.PI * 2
        const r = Math.sqrt(Math.random()) * radius
        const flat = game.sceneMode === '2d'
        const x = around.x + Math.cos(a) * r
        const y = flat ? around.y + Math.sin(a) * r : around.y
        const z = flat ? 0 : around.z + Math.sin(a) * r
        if (openAt(game, x, y, z, 0.5)) return new Vector3(x, y, z)
      }
      return null
    },
    rebuild() {
      navWorldOf(game)?.rebuild()
    },
  }
}
