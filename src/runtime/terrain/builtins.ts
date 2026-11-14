/**
 * Built-in scattered things, made procedurally so a new project can plant
 * forests and meadows right away: stylized, low-poly, vertex-colored, with
 * a "sway" weight per vertex (0 at the base, 1 at the tips) for wind. Each
 * object has a near and a far (simpler) version.
 *
 * Sizes are real-world: a pine about 10 m, an oak 8 m, a bush 1.2 m.
 */
import { BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { hash2 } from '@shared/terrain/noise'

export interface BuiltinShape {
  near: BufferGeometry
  far: BufferGeometry
  /** Collider in object space (scaled with the instance). */
  collider: { kind: 'cylinder'; radius: number; height: number } | { kind: 'ball'; radius: number; y: number }
  /** Sink into the ground by this much (meters, before scale), so slopes leave no gap. */
  sink: number
}

const _m = new Matrix4()
const _q = new Quaternion()
const _c = new Color()

/** Gives a geometry flat colors and sway weights, indexed geometry turned into triangles for faceted shading. */
function finish(geometry: BufferGeometry, color: (p: Vector3, i: number) => Color, sway: (p: Vector3) => number, faceted = true): BufferGeometry {
  const g = faceted && geometry.index ? geometry.toNonIndexed() : geometry
  g.deleteAttribute('uv')
  const pos = g.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  const sways = new Float32Array(pos.count)
  const p = new Vector3()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
    const c = color(p, i)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
    sways[i] = sway(p)
  }
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('sway', new BufferAttribute(sways, 1))
  if (faceted) g.computeVertexNormals()
  return g
}

function jitter(geometry: BufferGeometry, amount: number, seed: number): BufferGeometry {
  const pos = geometry.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    // Same displacement for coincident vertices (keeps the mesh closed).
    const k = Math.round(x * 1000) * 7 + Math.round(y * 1000) * 13 + Math.round(z * 1000) * 17
    pos.setXYZ(i, x + (hash2(k, 1, seed) - 0.5) * amount, y + (hash2(k, 2, seed) - 0.5) * amount, z + (hash2(k, 3, seed) - 0.5) * amount)
  }
  return geometry
}

/** A cone (open bottom closed) as triangles, apex up, base at y = 0. */
function cone(radius: number, height: number, segments: number, y: number): BufferGeometry {
  const positions: number[] = []
  for (let s = 0; s < segments; s++) {
    const a0 = (s / segments) * Math.PI * 2
    const a1 = ((s + 1) / segments) * Math.PI * 2
    positions.push(Math.cos(a0) * radius, y, Math.sin(a0) * radius, 0, y + height, 0, Math.cos(a1) * radius, y, Math.sin(a1) * radius)
    positions.push(Math.cos(a1) * radius, y, Math.sin(a1) * radius, 0, y - height * 0.06, 0, Math.cos(a0) * radius, y, Math.sin(a0) * radius)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  return g
}

/** An upright cylinder (trunk), base at y = 0. */
function trunk(r0: number, r1: number, height: number, segments: number): BufferGeometry {
  const positions: number[] = []
  for (let s = 0; s < segments; s++) {
    const a0 = (s / segments) * Math.PI * 2
    const a1 = ((s + 1) / segments) * Math.PI * 2
    const p00 = [Math.cos(a0) * r0, 0, Math.sin(a0) * r0]
    const p01 = [Math.cos(a1) * r0, 0, Math.sin(a1) * r0]
    const p10 = [Math.cos(a0) * r1, height, Math.sin(a0) * r1]
    const p11 = [Math.cos(a1) * r1, height, Math.sin(a1) * r1]
    positions.push(...p00, ...p10, ...p01, ...p01, ...p10, ...p11)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  return g
}

function blob(radius: number, detail: number, seed: number, squash = 1): BufferGeometry {
  const g = new IcosahedronGeometry(radius, detail)
  g.scale(1, squash, 1)
  return jitter(g, radius * 0.35, seed)
}

function place(g: BufferGeometry, x: number, y: number, z: number, s = 1): BufferGeometry {
  _m.compose(new Vector3(x, y, z), _q.identity(), new Vector3(s, s, s))
  return g.applyMatrix4(_m)
}

const bark = new Color('#5a4130')
const birchBark = new Color('#d9d4c7')

function shadeBy(base: Color, p: Vector3, top: number, variation = 0.12): Color {
  const light = 0.72 + 0.4 * Math.min(1, Math.max(0, p.y / top))
  const v = 1 + (hash2(Math.round(p.x * 50), Math.round(p.z * 50), Math.round(p.y * 50)) - 0.5) * variation
  return _c.copy(base).multiplyScalar(light * v)
}

function conifer(narrow: boolean): BuiltinShape {
  const leaf = new Color(narrow ? '#2c4a2a' : '#2f5530')
  const height = narrow ? 11 : 9.5
  const tiers = narrow ? 5 : 4
  const parts: BufferGeometry[] = [trunk(0.28, 0.12, height * 0.55, 6)]
  for (let t = 0; t < tiers; t++) {
    const y = height * (0.2 + (t / tiers) * 0.62)
    const r = (narrow ? 1.9 : 2.6) * (1 - t / (tiers + 0.6))
    parts.push(jitter(cone(r, height * (narrow ? 0.32 : 0.36), 8, y), 0.25, t + (narrow ? 10 : 0)))
  }
  const near = mergeAll(parts.map((g, i) => finish(g, (p) => (i === 0 ? shadeBy(bark, p, height, 0.2) : shadeBy(leaf, p, height)), (p) => Math.max(0, p.y / height) ** 1.5)))
  const far = finish(mergeAll([trunk(0.28, 0.2, height * 0.3, 4), cone(narrow ? 1.8 : 2.4, height * 0.82, 6, height * 0.18)]), (p) => (p.y < height * 0.2 ? shadeBy(bark, p, height) : shadeBy(leaf, p, height, 0)), (p) => Math.max(0, p.y / height) ** 1.5)
  return { near, far, collider: { kind: 'cylinder', radius: 0.3, height: 3 }, sink: 0.25 }
}

function broadleaf(birch: boolean): BuiltinShape {
  const leaf = new Color(birch ? '#6f8f3a' : '#4b6b2c')
  const height = birch ? 9 : 8
  const parts: BufferGeometry[] = [trunk(birch ? 0.2 : 0.38, birch ? 0.1 : 0.22, height * 0.62, 7)]
  const crown = birch ? [[0, 0.72, 0, 1.6], [0.8, 0.62, 0.3, 1.2], [-0.6, 0.85, -0.4, 1.1], [0.1, 0.95, 0.5, 1.0]] : [[0, 0.7, 0, 2.6], [1.5, 0.62, 0.6, 1.9], [-1.4, 0.66, -0.5, 2.0], [0.3, 0.85, -1.2, 1.8], [-0.4, 0.9, 1.1, 1.7]]
  for (const [i, [x, y, z, r]] of crown.entries()) parts.push(place(blob(r!, 1, i + (birch ? 20 : 30), birch ? 1.25 : 0.85), x!, y! * height, z!))
  const near = mergeAll(parts.map((g, i) => finish(g, (p) => (i === 0 ? shadeBy(birch ? birchBark : bark, p, height, birch ? 0.5 : 0.2) : shadeBy(leaf, p, height, 0.2)), (p) => Math.max(0, p.y / height) ** 1.5)))
  const far = finish(mergeAll([trunk(0.3, 0.2, height * 0.6, 4), place(blob(birch ? 1.9 : 3, 0, 5, birch ? 1.3 : 0.8), 0, height * 0.72, 0)]), (p) => (p.y < height * 0.5 && Math.hypot(p.x, p.z) < 0.4 ? shadeBy(bark, p, height) : shadeBy(leaf, p, height, 0)), (p) => Math.max(0, p.y / height) ** 1.5)
  return { near, far, collider: { kind: 'cylinder', radius: birch ? 0.22 : 0.4, height: 3 }, sink: 0.25 }
}

function bush(): BuiltinShape {
  const leaf = new Color('#466a2e')
  const parts = [place(blob(0.7, 1, 41, 0.75), 0, 0.5, 0), place(blob(0.55, 1, 42, 0.8), 0.5, 0.4, 0.2), place(blob(0.5, 1, 43, 0.8), -0.4, 0.42, -0.3)]
  const near = finish(mergeAll(parts), (p) => shadeBy(leaf, p, 1.2, 0.25), (p) => Math.max(0, p.y / 1.2))
  const far = finish(place(blob(0.85, 0, 44, 0.7), 0, 0.5, 0), (p) => shadeBy(leaf, p, 1.2, 0), (p) => Math.max(0, p.y / 1.2))
  return { near, far, collider: { kind: 'ball', radius: 0.6, y: 0.5 }, sink: 0.15 }
}

function rock(big: boolean): BuiltinShape {
  const stone = new Color(big ? '#7b7770' : '#86817a')
  const r = big ? 1.4 : 0.55
  const make = (detail: number) => {
    const g = new IcosahedronGeometry(r, detail)
    g.scale(1.25, big ? 0.75 : 0.62, 1)
    jitter(g, r * 0.55, big ? 51 : 52)
    g.translate(0, r * 0.25, 0)
    return finish(g, (p) => _c.copy(stone).multiplyScalar(0.75 + 0.35 * Math.min(1, Math.max(0, (p.y + r * 0.3) / (r * 1.1))) * (0.9 + hash2(Math.round(p.x * 30), Math.round(p.z * 30), 9) * 0.2)), () => 0)
  }
  return { near: make(1), far: make(0), collider: { kind: 'ball', radius: r * 0.85, y: r * 0.2 }, sink: r * 0.2 }
}

function stump(): BuiltinShape {
  const g = finish(trunk(0.42, 0.36, 0.55, 8), (p) => shadeBy(bark, p, 0.6, 0.2), () => 0)
  return { near: g, far: g, collider: { kind: 'cylinder', radius: 0.42, height: 0.55 }, sink: 0.1 }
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
  return { near: g, far: g, collider: { kind: 'ball', radius: 0.1, y: 0 }, sink: 0.02 }
}

function reeds(): BuiltinShape {
  const g = blades(18, 1.4, 0.3, 0.025, 9, new Color('#4b5a2a'), new Color('#a39a5a'), [new Color('#5a3d25')])
  return { near: g, far: g, collider: { kind: 'ball', radius: 0.2, y: 0 }, sink: 0.05 }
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
    case 'pine': shape = conifer(false); break
    case 'fir': shape = conifer(true); break
    case 'oak': shape = broadleaf(false); break
    case 'birch': shape = broadleaf(true); break
    case 'bush': shape = bush(); break
    case 'rock': shape = rock(false); break
    case 'boulder': shape = rock(true); break
    case 'stump': shape = stump(); break
    case 'reeds': shape = reeds(); break
    case 'grass':
    case 'tall-grass':
    case 'flowers':
    case 'clover': shape = cover(name); break
  }
  if (shape) {
    for (const g of [shape.near, shape.far]) {
      g.computeBoundingBox()
      g.computeBoundingSphere()
    }
    cache.set(name, shape)
  }
  return shape
}
