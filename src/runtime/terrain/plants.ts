/**
 * The built-in trees, bushes, rocks and stumps: friendly low poly with flat
 * facets, made by code, three variants of each kind (instances pick one by
 * their position). What makes them read as a forest at character height:
 *
 *   - silhouettes: conifers in drooping tiers with ragged rims, broadleaf
 *     crowns of several clusters in layers (gaps between them show depth),
 *     bushes of many small clumps, rocks with large facets
 *   - trunks that flare at the root, taper, lean a little and branch into
 *     the crown; bark facets each a shade of their own (birch: white with
 *     dark marks)
 *   - color by facing: tops catch the light and turn yellower, undersides
 *     cooler and darker but never black, each cluster its own hue
 *   - moss on the tops of rocks
 *
 * Sizes are real-world: a pine about 10 m, an oak 8 m, a bush 1.2 m. Every
 * vertex carries a sway weight (0 at the base, 1 at the tips) for the wind.
 */
import { BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { hash2 } from '@shared/terrain/noise'

export interface PlantModel {
  near: BufferGeometry
  far: BufferGeometry
}

type Paint = (centroid: Vector3, normal: Vector3, face: number) => Color

/** A random number 0..1 from integers (deterministic). */
const rnd = (a: number, b: number, seed: number) => hash2(a, b, seed)
const _c = new Color()
const _a = new Vector3()
const _b = new Vector3()
const _cn = new Vector3()
const _n = new Vector3()

/** Triangles from a position list (already non-indexed). */
function tris(positions: number[]): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  return g
}

/** Flat facets: each triangle one color (from its center and facing), flat normals, and sway weights. */
function facets(geometry: BufferGeometry, paint: Paint, sway: (p: Vector3) => number): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  g.deleteAttribute('uv')
  g.deleteAttribute('normal')
  const pos = g.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  const normals = new Float32Array(pos.count * 3)
  const sways = new Float32Array(pos.count)
  const p = new Vector3()
  for (let t = 0; t < pos.count / 3; t++) {
    const i = t * 3
    _cn.fromBufferAttribute(pos, i)
    _a.fromBufferAttribute(pos, i + 1).sub(_cn)
    _b.fromBufferAttribute(pos, i + 2).sub(_cn)
    _n.crossVectors(_a, _b)
    if (_n.lengthSq() < 1e-12) _n.set(0, 1, 0)
    _n.normalize()
    _cn.fromBufferAttribute(pos, i).add(p.fromBufferAttribute(pos, i + 1)).add(p.fromBufferAttribute(pos, i + 2)).multiplyScalar(1 / 3)
    const c = paint(_cn, _n, t)
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = c.r
      colors[(i + k) * 3 + 1] = c.g
      colors[(i + k) * 3 + 2] = c.b
      normals[(i + k) * 3] = _n.x
      normals[(i + k) * 3 + 1] = _n.y
      normals[(i + k) * 3 + 2] = _n.z
      p.fromBufferAttribute(pos, i + k)
      sways[i + k] = sway(p)
    }
  }
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('normal', new BufferAttribute(normals, 3))
  g.setAttribute('sway', new BufferAttribute(sways, 1))
  return g
}

function merge(list: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)), false)
  if (!merged) throw new Error('Built-in plant: parts could not be merged.')
  return merged
}

/** Moves vertices by a hash of their place (coincident ones together: the surface stays closed). */
function jitter(g: BufferGeometry, amount: number, seed: number, yScale = 1): BufferGeometry {
  const pos = g.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const k = Math.round(x * 997) * 7 + Math.round(y * 997) * 13 + Math.round(z * 997) * 17
    pos.setXYZ(i, x + (rnd(k, 1, seed) - 0.5) * amount, y + (rnd(k, 2, seed) - 0.5) * amount * yScale, z + (rnd(k, 3, seed) - 0.5) * amount)
  }
  return g
}

/**
 * A tapered tube along a path (trunk, branch): rings of `sides` points, the
 * first ring flared out at the root when `flare` > 0, closed at the top.
 */
function tube(path: { p: Vector3; r: number }[], sides: number, seed: number, flare = 0): BufferGeometry {
  const rings: Vector3[][] = []
  const up = new Vector3(0, 1, 0)
  for (let k = 0; k < path.length; k++) {
    const { p, r } = path[k]!
    const next = path[Math.min(path.length - 1, k + 1)]!.p
    const prev = path[Math.max(0, k - 1)]!.p
    const dir = new Vector3().subVectors(next, prev).normalize()
    const side = new Vector3().crossVectors(Math.abs(dir.y) > 0.95 ? new Vector3(1, 0, 0) : up, dir).normalize()
    const other = new Vector3().crossVectors(dir, side).normalize()
    const ring: Vector3[] = []
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + rnd(k, s, seed) * 0.25
      // Root flare: every other point pushed out (buttress roots).
      const rr = r * (k === 0 && flare > 0 ? 1 + flare * (s % 2 === 0 ? 1 : 0.35) : 1) * (0.9 + rnd(s, k + 7, seed) * 0.2)
      ring.push(new Vector3().copy(p).addScaledVector(side, Math.cos(a) * rr).addScaledVector(other, Math.sin(a) * rr))
    }
    rings.push(ring)
  }
  const out: number[] = []
  const push = (v: Vector3) => out.push(v.x, v.y, v.z)
  for (let k = 0; k < rings.length - 1; k++) {
    for (let s = 0; s < sides; s++) {
      const a = rings[k]![s]!
      const b = rings[k]![(s + 1) % sides]!
      const c = rings[k + 1]![s]!
      const d = rings[k + 1]![(s + 1) % sides]!
      push(a); push(c); push(b)
      push(b); push(c); push(d)
    }
  }
  const top = rings[rings.length - 1]!
  const tip = path[path.length - 1]!.p
  for (let s = 0; s < sides; s++) {
    push(top[s]!); push(tip); push(top[(s + 1) % sides]!)
  }
  return tris(out)
}

/** A rounded clump of leaves (or a rock): a jittered, squashed icosphere at a place. */
function clump(radius: number, detail: number, seed: number, at: Vector3, squash = 0.85, rough = 0.35): BufferGeometry {
  const g = new IcosahedronGeometry(radius, detail)
  g.scale(1, squash, 1)
  jitter(g, radius * rough, seed)
  g.translate(at.x, at.y, at.z)
  return g
}

/** A conifer tier: a cone with a ragged, drooping rim and a shallow underside. */
function tier(radius: number, height: number, y: number, segments: number, seed: number, droop: number): BufferGeometry {
  const out: number[] = []
  const rim: Vector3[] = []
  const turn = rnd(seed, 3, 11) * Math.PI
  for (let s = 0; s < segments * 2; s++) {
    const a = turn + (s / (segments * 2)) * Math.PI * 2
    // Branch tips stick out and hang down; between them the rim pulls in and up.
    const tipOut = s % 2 === 0
    const r = radius * (tipOut ? 0.92 + rnd(s, seed, 5) * 0.2 : 0.62 + rnd(s, seed, 6) * 0.08)
    const dy = tipOut ? -droop * (0.7 + rnd(s, seed, 7) * 0.6) : droop * 0.15
    rim.push(new Vector3(Math.cos(a) * r, y + dy, Math.sin(a) * r))
  }
  const apex = new Vector3((rnd(seed, 1, 9) - 0.5) * radius * 0.08, y + height, (rnd(seed, 2, 9) - 0.5) * radius * 0.08)
  const under = new Vector3(0, y + height * 0.22, 0)
  for (let s = 0; s < rim.length; s++) {
    const a = rim[s]!
    const b = rim[(s + 1) % rim.length]!
    out.push(a.x, a.y, a.z, apex.x, apex.y, apex.z, b.x, b.y, b.z)
    out.push(b.x, b.y, b.z, under.x, under.y, under.z, a.x, a.y, a.z)
  }
  return tris(out)
}

// --- colors ---------------------------------------------------------------------------------

/** Leaves: tops lighter and yellower, undersides cooler and darker (never black), rims and tips lighter. */
function leafPaint(base: Color, height: number, hueSeed: number, cool = 0.08): Paint {
  return (c, n, face) => {
    const up = n.y
    const along = Math.min(1, Math.max(0, c.y / height))
    const light = 0.86 + 0.2 * along + up * 0.12
    const tone = 0.9 + rnd(face, hueSeed, 31) * 0.2
    const warm = up > 0 ? up * 0.1 : 0
    const under = up < 0 ? -up : 0
    _c.copy(base).multiplyScalar(light * tone * (1 - under * 0.12))
    _c.r *= 1 + warm * 0.8 - under * cool
    _c.g *= 1 + warm * 0.4
    _c.b *= 1 - warm * 0.6 + under * cool * 1.6
    return _c
  }
}

/** Bark: each facet a shade of its own, a little darker low down. */
function barkPaint(base: Color, height: number, seed: number, marks = 0): Paint {
  return (c, n, face) => {
    const k = 0.82 + rnd(face, seed, 41) * 0.3 + Math.min(0.12, c.y / height * 0.15)
    _c.copy(base).multiplyScalar(k)
    // Birch: dark horizontal marks on some facets.
    if (marks > 0 && rnd(face, seed, 43) < marks) _c.multiplyScalar(0.28)
    // Facets facing the sky (the top of a cut, a branch's upper side) a touch lighter.
    if (n.y > 0.5) _c.multiplyScalar(1.08)
    return _c
  }
}

const treeSway = (height: number) => (p: Vector3) => Math.max(0, p.y / height) ** 1.5

// --- kinds ----------------------------------------------------------------------------------

const BARK = new Color('#6b5240')
const DARK_BARK = new Color('#5b4636')
const BIRCH_BARK = new Color('#e3ded2')

/** Pine (broad, drooping tiers) and fir (narrow, many tiers). */
function conifer(narrow: boolean, v: number): PlantModel {
  const seed = (narrow ? 100 : 200) + v * 17
  const height = (narrow ? 11 : 9.5) * (0.9 + rnd(v, 1, seed) * 0.25)
  const leaf = new Color(narrow ? '#365f40' : '#3e6b3b').offsetHSL((rnd(v, 2, seed) - 0.5) * 0.03, 0, (rnd(v, 3, seed) - 0.5) * 0.05)
  const tiers = (narrow ? 6 : 5) + (v % 2)
  const lean = new Vector3((rnd(v, 4, seed) - 0.5) * 0.25, 0, (rnd(v, 5, seed) - 0.5) * 0.25)
  const trunkTop = height * 0.8
  const trunk = tube([
    { p: new Vector3(0, -0.2, 0), r: 0.34 },
    { p: new Vector3(0, 0.5, 0).addScaledVector(lean, 0.05), r: 0.27 },
    { p: new Vector3(0, trunkTop * 0.5, 0).addScaledVector(lean, 0.5), r: 0.2 },
    { p: new Vector3(0, trunkTop, 0).addScaledVector(lean, 1), r: 0.06 },
  ], 7, seed, 0.4)
  const parts = [facets(trunk, barkPaint(DARK_BARK, height, seed), treeSway(height))]
  const crown: BufferGeometry[] = []
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers
    // The lowest branches above head height (a player walks under them).
    const y = height * ((narrow ? 0.25 : 0.3) + f * (narrow ? 0.62 : 0.56))
    const r = (narrow ? 2.0 : 2.9) * (1 - f * 0.78) * (0.9 + rnd(t, v, seed) * 0.2)
    const h = height * (narrow ? 0.27 : 0.3) * (1 - f * 0.25)
    const g = tier(r, h, y, narrow ? 7 : 8, seed + t * 3, r * 0.16)
    g.translate(lean.x * (y / trunkTop), 0, lean.z * (y / trunkTop))
    crown.push(g)
  }
  parts.push(facets(merge(crown), leafPaint(leaf, height, seed), treeSway(height)))
  const near = merge(parts)
  const farTrunk = tube([{ p: new Vector3(0, -0.2, 0), r: 0.3 }, { p: new Vector3(0, height * 0.35, 0), r: 0.18 }], 4, seed)
  const farCrown = merge([tier(narrow ? 1.9 : 2.7, height * 0.5, height * 0.2, 5, seed, 0.4), tier(narrow ? 1.3 : 1.8, height * 0.45, height * 0.52, 5, seed + 1, 0.3)])
  const far = merge([facets(farTrunk, barkPaint(DARK_BARK, height, seed), treeSway(height)), facets(farCrown, leafPaint(leaf, height, seed + 1), treeSway(height))])
  return { near, far }
}

/** Oak (wide crown of big clusters) and birch (slender white trunk, small high clusters). */
function broadleaf(birch: boolean, v: number): PlantModel {
  const seed = (birch ? 300 : 400) + v * 23
  const height = (birch ? 9 : 8) * (0.88 + rnd(v, 1, seed) * 0.25)
  const leaf = new Color(birch ? '#7a9a44' : '#5e8a36').offsetHSL((rnd(v, 2, seed) - 0.5) * 0.04, 0, (rnd(v, 3, seed) - 0.5) * 0.05)
  const lean = new Vector3((rnd(v, 4, seed) - 0.5) * (birch ? 0.9 : 0.4), 0, (rnd(v, 5, seed) - 0.5) * (birch ? 0.9 : 0.4))
  const fork = height * (birch ? 0.55 : 0.42)
  const r0 = birch ? 0.2 : 0.42
  const trunk = tube([
    { p: new Vector3(0, -0.2, 0), r: r0 * 1.05 },
    { p: new Vector3(0, 0.6, 0).addScaledVector(lean, 0.1), r: r0 * 0.85 },
    { p: new Vector3(0, fork * 0.6, 0).addScaledVector(lean, 0.55), r: r0 * 0.72 },
    { p: new Vector3(0, fork, 0).addScaledVector(lean, 1), r: r0 * 0.6 },
    { p: new Vector3(0, height * 0.82, 0).addScaledVector(lean, 1.2), r: r0 * 0.2 },
  ], birch ? 6 : 7, seed, birch ? 0.15 : 0.5)
  const barkColor = birch ? BIRCH_BARK : BARK
  const wood: BufferGeometry[] = [trunk]
  // Branches from the fork out to the clusters.
  const clusters: { at: Vector3; r: number }[] = []
  const count = birch ? 5 + v : 6 + v
  const spread = birch ? 1.25 : 2.6
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + rnd(k, v, seed) * 0.9
    const ring = k === 0 ? 0 : spread * (0.55 + rnd(k, 2, seed) * 0.45)
    // Lower clusters wider out, upper ones nearer the middle: a dome in layers.
    // (Birch: a tall narrow oval from about half way up.)
    const level = k === 0 ? 0.92 : birch ? 0.5 + rnd(k, 3, seed) * 0.38 : 0.62 + rnd(k, 3, seed) * 0.28
    const at = new Vector3(Math.cos(a) * ring, height * level, Math.sin(a) * ring).addScaledVector(lean, 1.1)
    const r = (birch ? 1.2 : 1.7) * (0.75 + rnd(k, 4, seed) * 0.5) * (k === 0 ? 1.15 : 1)
    clusters.push({ at, r })
    if (k > 0 && k <= (birch ? 3 : 4)) {
      const from = new Vector3(0, fork * (0.9 + rnd(k, 5, seed) * 0.15), 0).addScaledVector(lean, 1)
      const to = at.clone().lerp(from, 0.25)
      const mid = from.clone().lerp(to, 0.5)
      mid.y += 0.3
      wood.push(tube([{ p: from, r: r0 * 0.38 }, { p: mid, r: r0 * 0.26 }, { p: to, r: r0 * 0.12 }], 5, seed + k))
    }
  }
  const leaves: BufferGeometry[] = []
  for (const [k, c] of clusters.entries()) {
    const g = clump(c.r, 1, seed + k * 7, c.at, birch ? 1.15 : 0.82, 0.38)
    leaves.push(facets(g, leafPaint(new Color().copy(leaf).offsetHSL((rnd(k, 9, seed) - 0.5) * 0.035, 0, (rnd(k, 8, seed) - 0.5) * 0.06), height, seed + k), treeSway(height)))
  }
  const near = merge([facets(merge(wood), barkPaint(barkColor, height, seed, birch ? 0.18 : 0), treeSway(height)), ...leaves])
  const farWood = tube([{ p: new Vector3(0, -0.2, 0), r: r0 }, { p: new Vector3(0, fork, 0).addScaledVector(lean, 1), r: r0 * 0.6 }], 4, seed)
  const farLeaves = merge(clusters.slice(0, 3).map((c, k) => clump(c.r * 1.35, 0, seed + 50 + k, c.at, birch ? 1.1 : 0.85, 0.3)))
  const far = merge([facets(farWood, barkPaint(barkColor, height, seed), treeSway(height)), facets(farLeaves, leafPaint(leaf, height, seed), treeSway(height))])
  return { near, far }
}

/** A bush: many small clumps on short stems, low and wide (not a single blob). */
function bush(v: number): PlantModel {
  const seed = 500 + v * 29
  const leaf = new Color('#58843e').offsetHSL((rnd(v, 2, seed) - 0.5) * 0.05, 0, (rnd(v, 3, seed) - 0.5) * 0.06)
  const count = 5 + v * 2
  const parts: BufferGeometry[] = []
  const far: BufferGeometry[] = []
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + rnd(k, 1, seed)
    const d = k === 0 ? 0 : 0.35 + rnd(k, 2, seed) * 0.4
    const r = 0.32 + rnd(k, 3, seed) * 0.28 + (k === 0 ? 0.15 : 0)
    const at = new Vector3(Math.cos(a) * d, r * 0.75 + (k === 0 ? 0.25 : rnd(k, 4, seed) * 0.25), Math.sin(a) * d)
    parts.push(clump(r, 1, seed + k, at, 0.8, 0.4))
    if (k < 3) far.push(clump(r * 1.3, 0, seed + k + 40, at, 0.8, 0.3))
  }
  const paint = leafPaint(leaf, 1.3, seed, 0.1)
  const sway = (p: Vector3) => Math.max(0, p.y / 1.3)
  return { near: facets(merge(parts), paint, sway), far: facets(merge(far), paint, sway) }
}

const STONE = new Color('#878178')
const MOSS = new Color('#6d8a3c')

/** Rocks and boulders: big facets, a flatter base, moss on the upward faces of some. */
function rock(big: boolean, v: number): PlantModel {
  const seed = (big ? 600 : 700) + v * 31
  const r = big ? 1.4 : 0.55
  const moss = [0.15, 0.55, 0.85][v]! * (big ? 1 : 0.7)
  const stretchX = 1.05 + rnd(v, 1, seed) * 0.45
  const flat = (big ? 0.62 : 0.55) + rnd(v, 2, seed) * 0.2
  const make = (detail: number) => {
    const g = new IcosahedronGeometry(r, detail)
    g.scale(stretchX, flat, 1)
    jitter(g, r * 0.5, seed, 0.6)
    g.translate(0, r * 0.22, 0)
    return facets(g, (_center, n, face) => {
      const tone = 0.82 + rnd(face, seed, 51) * 0.28
      const lit = 0.85 + Math.max(0, n.y) * 0.22 - Math.max(0, -n.y) * 0.18
      _c.copy(STONE).multiplyScalar(tone * lit)
      // Moss on faces looking up, in patches.
      const m = n.y > 0.45 && rnd(face, seed, 53) < moss ? Math.min(1, (n.y - 0.45) * 3) : 0
      if (m > 0) _c.lerp(MOSS, m * 0.85)
      return _c
    }, () => 0)
  }
  return { near: make(1), far: make(0) }
}

/** A cut stump: flared roots, bark facets, a pale cut top with rings. */
function stump(v: number): PlantModel {
  const seed = 800 + v * 37
  const h = 0.45 + rnd(v, 1, seed) * 0.25
  const g = tube([{ p: new Vector3(0, -0.1, 0), r: 0.46 }, { p: new Vector3(0, h * 0.5, 0), r: 0.39 }, { p: new Vector3(0, h, 0), r: 0.36 }], 8, seed, 0.5)
  const top = new Color('#b39a72')
  const model = facets(g, (c, n, face) => {
    if (n.y > 0.8 && c.y > h * 0.8) {
      const ring = Math.hypot(c.x, c.z)
      return _c.copy(top).multiplyScalar(0.85 + (Math.floor(ring * 14) % 2) * 0.12)
    }
    return barkPaint(BARK, h, seed)(c, n, face)
  }, () => 0)
  return { near: model, far: model }
}

/** Three variants of a kind (pine, fir, oak, birch, bush, rock, boulder, stump), or null. */
export function plantModels(kind: string): PlantModel[] | null {
  const three = (make: (v: number) => PlantModel) => [0, 1, 2].map(make)
  switch (kind) {
    case 'pine': return three((v) => conifer(false, v))
    case 'fir': return three((v) => conifer(true, v))
    case 'oak': return three((v) => broadleaf(false, v))
    case 'birch': return three((v) => broadleaf(true, v))
    case 'bush': return three(bush)
    case 'rock': return three((v) => rock(false, v))
    case 'boulder': return three((v) => rock(true, v))
    case 'stump': return three(stump)
  }
  return null
}

/** Which variant an instance at (x, z) shows: stable, about evenly spread. */
export function variantAt(x: number, z: number, count: number): number {
  if (count <= 1) return 0
  return Math.min(count - 1, Math.floor(hash2(Math.round(x * 10), Math.round(z * 10), 977) * count))
}
