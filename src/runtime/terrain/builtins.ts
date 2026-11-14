/**
 * Built-in scattered things, made procedurally so a new project can plant
 * forests and meadows right away: stylized, low-poly, vertex-colored, with
 * a "sway" weight per vertex (0 at the base, 1 at the tips) for wind. Each
 * object has a near and a far (simpler) version; trees, bushes and rocks
 * come in three variants (plants.ts); grass, flowers and reeds are here.
 *
 * Sizes are real-world: a pine about 10 m, an oak 8 m, a bush 1.2 m.
 */
import { BufferAttribute, BufferGeometry, Color } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { hash2 } from '@shared/terrain/noise'
import { plantModels } from './plants'

export interface BuiltinShape {
  /** The first variant (kept for code that wants one model). */
  near: BufferGeometry
  far: BufferGeometry
  /** Every variant (trees, bushes, rocks: three; covers one); instances pick one by position (plants.ts variantAt). */
  variants: { near: BufferGeometry; far: BufferGeometry }[]
  /** Collider in object space (scaled with the instance). */
  collider: { kind: 'cylinder'; radius: number; height: number } | { kind: 'ball'; radius: number; y: number }
  /** Sink into the ground by this much (meters, before scale), so slopes leave no gap. */
  sink: number
}

const COLLIDERS: Record<string, Pick<BuiltinShape, 'collider' | 'sink'>> = {
  pine: { collider: { kind: 'cylinder', radius: 0.3, height: 3 }, sink: 0.25 },
  fir: { collider: { kind: 'cylinder', radius: 0.3, height: 3 }, sink: 0.25 },
  oak: { collider: { kind: 'cylinder', radius: 0.4, height: 3 }, sink: 0.25 },
  birch: { collider: { kind: 'cylinder', radius: 0.22, height: 3 }, sink: 0.25 },
  bush: { collider: { kind: 'ball', radius: 0.6, y: 0.5 }, sink: 0.15 },
  rock: { collider: { kind: 'ball', radius: 0.55 * 0.85, y: 0.55 * 0.2 }, sink: 0.55 * 0.2 },
  boulder: { collider: { kind: 'ball', radius: 1.4 * 0.85, y: 1.4 * 0.2 }, sink: 1.4 * 0.2 },
  stump: { collider: { kind: 'cylinder', radius: 0.42, height: 0.55 }, sink: 0.1 },
}

/** Blades: thin tapered triangles leaning out from the center. */
function blades(count: number, height: number, spread: number, width: number, seed: number, base: Color, tip: Color, heads?: Color[]): BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const sways: number[] = []
  const push = (x: number, y: number, z: number, c: Color, s: number) => {
    positions.push(x, y, z)
    colors.push(c.r, c.g, c.b)
    sways.push(s)
  }
  const c = new Color()
  for (let i = 0; i < count; i++) {
    const a = hash2(i, 1, seed) * Math.PI * 2
    const r = hash2(i, 2, seed) * spread
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    const h = height * (0.6 + 0.6 * hash2(i, 3, seed))
    const lean = 0.15 + hash2(i, 4, seed) * 0.35
    const ta = a + (hash2(i, 5, seed) - 0.5) * 1.2
    const tx = x + Math.cos(ta) * h * lean
    const tz = z + Math.sin(ta) * h * lean
    const w = width * (0.7 + 0.6 * hash2(i, 6, seed))
    const px = -Math.sin(a + Math.PI / 2) * w
    const pz = Math.cos(a + Math.PI / 2) * w
    const shade = 0.75 + hash2(i, 7, seed) * 0.4
    push(x - px, 0, z - pz, c.copy(base).multiplyScalar(shade), 0)
    push(x + px, 0, z + pz, c.copy(base).multiplyScalar(shade), 0)
    push(tx, h, tz, c.copy(tip).multiplyScalar(shade), 1)
    if (heads && hash2(i, 8, seed) > 0.45) {
      const head = heads[Math.floor(hash2(i, 9, seed) * heads.length)]!
      const s = 0.05 + hash2(i, 10, seed) * 0.03
      for (let k = 0; k < 3; k++) {
        const b0 = (k / 3) * Math.PI * 2
        const b1 = ((k + 1) / 3) * Math.PI * 2
        push(tx, h + 0.01, tz, head, 1)
        push(tx + Math.cos(b0) * s, h - 0.01, tz + Math.sin(b0) * s, head, 1)
        push(tx + Math.cos(b1) * s, h - 0.01, tz + Math.sin(b1) * s, head, 1)
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  g.setAttribute('sway', new BufferAttribute(new Float32Array(sways), 1))
  // Grass is lit as if it faced up (soft, like a lawn seen from above), not by its blade orientation.
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < normals.length; i += 3) {
    normals[i] = 0
    normals[i + 1] = 1
    normals[i + 2] = 0
  }
  g.setAttribute('normal', new BufferAttribute(normals, 3))
  return g
}

function cover(kind: string): BuiltinShape {
  let g: BufferGeometry
  switch (kind) {
    case 'tall-grass':
      g = blades(14, 0.95, 0.35, 0.035, 3, new Color('#3a5a22'), new Color('#9aa64a'))
      break
    case 'flowers':
      g = blades(10, 0.38, 0.3, 0.025, 5, new Color('#3f6a28'), new Color('#7fa04a'), [new Color('#f2e9e4'), new Color('#f6d743'), new Color('#c86ad8'), new Color('#e8564a')])
      break
    case 'clover':
      g = blades(16, 0.12, 0.28, 0.05, 7, new Color('#3b6b2a'), new Color('#5e8f3a'))
      break
    default:
      g = blades(12, 0.42, 0.28, 0.03, 1, new Color('#355a20'), new Color('#86a646'))
  }
  return { near: g, far: g, variants: [{ near: g, far: g }], collider: { kind: 'ball', radius: 0.1, y: 0 }, sink: 0.02 }
}

function reeds(): BuiltinShape {
  const g = blades(18, 1.4, 0.3, 0.025, 9, new Color('#4b5a2a'), new Color('#a39a5a'), [new Color('#5a3d25')])
  return { near: g, far: g, variants: [{ near: g, far: g }], collider: { kind: 'ball', radius: 0.2, y: 0 }, sink: 0.05 }
}

function mergeAll(list: BufferGeometry[]): BufferGeometry {
  const prepared = list.map((g) => (g.index ? g.toNonIndexed() : g))
  // Keep only the attributes every part has (merging needs the same set).
  const common = Object.keys(prepared[0]!.attributes).filter((name) => prepared.every((g) => g.getAttribute(name)))
  for (const g of prepared) for (const name of Object.keys(g.attributes)) if (!common.includes(name)) g.deleteAttribute(name)
  const merged = mergeGeometries(prepared, false)
  if (!merged) throw new Error('Built-in scatter shape: parts could not be merged.')
  return merged
}

const cache = new Map<string, BuiltinShape>()

/** The built-in shape of a name (BUILTIN_OBJECTS or BUILTIN_COVERS), or null. */
export function builtinShape(name: string): BuiltinShape | null {
  const hit = cache.get(name)
  if (hit) return hit
  let shape: BuiltinShape | null = null
  switch (name) {
    case 'pine':
    case 'fir':
    case 'oak':
    case 'birch':
    case 'bush':
    case 'rock':
    case 'boulder':
    case 'stump': {
      const variants = plantModels(name)!
      shape = { near: variants[0]!.near, far: variants[0]!.far, variants, ...COLLIDERS[name]! }
      break
    }
    case 'reeds': shape = reeds(); break
    case 'grass':
    case 'tall-grass':
    case 'flowers':
    case 'clover': shape = cover(name); break
  }
  if (shape) {
    for (const g of shape.variants.flatMap((v) => [v.near, v.far])) {
      g.computeBoundingBox()
      g.computeBoundingSphere()
    }
    cache.set(name, shape)
  }
  return shape
}
