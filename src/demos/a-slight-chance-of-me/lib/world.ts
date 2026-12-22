// The place: heights of everything the storm floats over, and helpers for the models' named parts.
import * as THREE from 'three'
import type { Entity, Game } from 'engine'

export const SEA = 0
export const DESK = -2.6
export const DISH_IN = 16.3
export const DISH_OUT = 17.4
const NX = 200
const NZ = 168
const W = 28
const D = 23

export interface Ground {
  height(x: number, z: number): number
  texture: THREE.DataTexture
  size: [number, number]
}
const grounds = new WeakMap<Entity, Ground>()

/** The island's surface as a height grid, read from the model itself (so a re-shaped island just works). */
export function ground(game: Game): Ground | null {
  const island = game.findByTag('ground')[0]
  const model = island?.model
  if (!island || !model?.object) return null
  const known = grounds.get(island)
  if (known) return known
  const grid = new Float32Array(NX * NZ).fill(-1.6)
  island.object3D.updateWorldMatrix(true, true)
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  let found = false
  model.object.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || !/^Ground/.test(mesh.name)) return
    found = true
    const pos = mesh.geometry.attributes.position!
    const idx = mesh.geometry.index
    const n = idx ? idx.count : pos.count
    for (let i = 0; i < n; i += 3) {
      const at = (k: number, v: THREE.Vector3) => v.fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(mesh.matrixWorld)
      at(i, a)
      at(i + 1, b)
      at(i + 2, c)
      const den = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z)
      if (Math.abs(den) < 1e-9) continue
      const gx = (x: number) => (x / W + 0.5) * (NX - 1)
      const gz = (z: number) => (z / D + 0.5) * (NZ - 1)
      const x0 = Math.max(0, Math.ceil(gx(Math.min(a.x, b.x, c.x))))
      const x1 = Math.min(NX - 1, Math.floor(gx(Math.max(a.x, b.x, c.x))))
      const z0 = Math.max(0, Math.ceil(gz(Math.min(a.z, b.z, c.z))))
      const z1 = Math.min(NZ - 1, Math.floor(gz(Math.max(a.z, b.z, c.z))))
      for (let j = z0; j <= z1; j++)
        for (let k = x0; k <= x1; k++) {
          const px = (k / (NX - 1) - 0.5) * W
          const pz = (j / (NZ - 1) - 0.5) * D
          const u = ((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / den
          const v = ((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / den
          if (u < -0.01 || v < -0.01 || u + v > 1.01) continue
          const h = u * a.y + v * b.y + (1 - u - v) * c.y
          if (h > grid[j * NX + k]!) grid[j * NX + k] = h
        }
    }
  })
  if (!found) return null
  const bytes = new Uint8Array(NX * NZ * 4)
  for (let i = 0; i < NX * NZ; i++) {
    bytes[i * 4] = THREE.MathUtils.clamp((grid[i]! + 1.6) / 2.4, 0, 1) * 255
    bytes[i * 4 + 3] = 255
  }
  const texture = new THREE.DataTexture(bytes, NX, NZ)
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  const g: Ground = {
    texture,
    size: [W, D],
    height(x, z) {
      const fx = THREE.MathUtils.clamp((x / W + 0.5) * (NX - 1), 0, NX - 1.001)
      const fz = THREE.MathUtils.clamp((z / D + 0.5) * (NZ - 1), 0, NZ - 1.001)
      const i = Math.floor(fx)
      const j = Math.floor(fz)
      const u = fx - i
      const v = fz - j
      const k = j * NX + i
      return (grid[k]! * (1 - u) + grid[k + 1]! * u) * (1 - v) + (grid[k + NX]! * (1 - u) + grid[k + NX + 1]! * u) * v
    },
  }
  grounds.set(island, g)
  return g
}

/** What rain lands on: island, sea, dish rim or desk. */
export function surface(game: Game, x: number, z: number): number {
  const r = Math.hypot(x, z)
  if (r > DISH_OUT) return DESK
  if (r > DISH_IN) return THREE.MathUtils.lerp(0.35, 1.15, (r - DISH_IN) / (DISH_OUT - DISH_IN))
  return Math.max(SEA, ground(game)?.height(x, z) ?? SEA)
}
/** How far out the sea can be touched: the dish climbs beyond it. */
export const SHORE = 15.8
export const overSea = (game: Game, x: number, z: number) => Math.hypot(x, z) < DISH_IN && (ground(game)?.height(x, z) ?? -1) < -0.05

/** A solid thing people walk round and the storm floats over: component "footprint" { r, h }. */
export interface Footprint {
  x: number
  z: number
  r: number
  h: number
}
const prints = new WeakMap<object, Footprint[]>()
export function footprints(game: Game): Footprint[] {
  const key = game.findByTag('ground')[0] ?? game.scene
  let list = prints.get(key)
  if (!list) {
    list = []
    const p = new THREE.Vector3()
    for (const e of game.entities) {
      const f = e.data('footprint') as { r?: number; h?: number } | undefined
      if (f?.r) {
        e.getWorldPosition(p)
        list.push({ x: p.x, z: p.z, r: f.r, h: p.y + (f.h ?? 1) })
      }
    }
    prints.set(key, list)
  }
  return list
}

/** Wraps a model's named part in a group at (x, y, z) of the model, so it can turn and swell about that point. */
export function pivot(root: THREE.Object3D, name: string, x = 0, y = 0, z = 0): THREE.Group {
  const g = new THREE.Group()
  g.name = name + 'Pivot'
  const part = root.getObjectByName(name)
  if (part?.parent) {
    part.parent.add(g)
    g.position.set(x, y, z)
    g.add(part)
    part.position.sub(g.position)
  }
  return g
}
/** The same about the middle of the part. */
export function middlePivot(root: THREE.Object3D, name: string): THREE.Group {
  const part = root.getObjectByName(name) as THREE.Mesh | undefined
  if (!part) return new THREE.Group()
  const box = new THREE.Box3()
  part.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh) {
      m.geometry.computeBoundingBox()
      box.union(m.geometry.boundingBox!)
    }
  })
  const c = box.getCenter(new THREE.Vector3())
  return pivot(root, name, c.x, c.y, c.z)
}
/** Gives this one object its own copy of a material named `name`, so lighting it up leaves other copies alone. */
export function ownMaterial(root: THREE.Object3D, name: string): THREE.MeshStandardMaterial[] {
  const out: THREE.MeshStandardMaterial[] = []
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const fix = (mat: THREE.Material) => {
      if (!mat.name.startsWith(name)) return mat
      const own = mat.clone() as THREE.MeshStandardMaterial
      out.push(own)
      return own
    }
    m.material = Array.isArray(m.material) ? m.material.map(fix) : fix(m.material)
  })
  return out
}
/** Runs once the entity's model is loaded; call every frame until it returns true. */
export function whenReady(entity: Entity, build: (root: THREE.Object3D) => void) {
  let done = false
  return () => {
    if (!done && entity.model?.ready && entity.model.object) {
      done = true
      build(entity.model.object)
    }
    return done
  }
}
export const damp = THREE.MathUtils.damp
export const clamp = THREE.MathUtils.clamp
export const lerp = THREE.MathUtils.lerp
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!
