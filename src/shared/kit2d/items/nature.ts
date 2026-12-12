/**
 * Nature: trees (several of each kind), bushes, flowers, grass, rocks,
 * logs, stumps, mushrooms, reeds and crops.
 */
import { item, type KitItemDef } from '../item'
import { bands, bark, combine, leaves, planks, rocky, speckle } from '../patterns'
import { ball, box, cone, cyl, pole, rng, type Shape, type Vec3 } from '../shapes'

/** A round leafy crown of clumps around `c` (radius about `r`). */
/**
 * A leafy crown: clumps spread over an ellipsoid (each its own part, so the
 * clump in front gets a line where it overlaps the one behind), darker
 * toward the crown's middle, with a fine leaf texture.
 */
function crown(c: Vec3, r: number, seed: number, mat: string, o: { clumps?: number; squash?: number; part?: string; light?: string; size?: number } = {}): Shape[] {
  const rand = rng(seed)
  const out: Shape[] = []
  const squash = o.squash ?? 0.85
  const part = o.part ?? 'crown'
  const n = o.clumps ?? 13
  const leafy = foliage(c, r, squash, seed)
  out.push(ball(c, [r * 0.8, r * squash * 0.8, r * 0.78], { mat, part: `${part}-core`, pattern: leafy }))
  for (let i = 0; i < n; i++) {
    // Fibonacci points over the upper and front part of the ellipsoid.
    const k = (i + 0.5) / n
    const y = 1 - k * 1.55
    const ring = Math.sqrt(Math.max(0, 1 - y * y))
    const a = i * 2.39996 + seed
    const jitter = 0.85 + rand() * 0.25
    const p: Vec3 = [c[0] + Math.cos(a) * ring * r * 0.72 * jitter, c[1] + y * r * squash * 0.68, c[2] + Math.sin(a) * ring * r * 0.66 * jitter]
    const rr = r * (o.size ?? 0.42) * (0.85 + rand() * 0.3)
    const m = o.light && y > 0.35 && rand() < 0.5 ? o.light : mat
    out.push(ball(p, [rr, rr * 0.88, rr], { mat: m, part: `${part}${i}`, pattern: leafy }))
  }
  return out
}

/** Leaf texture for a crown: darker toward its middle, small lit and shaded leaf flecks, a gentle clump bend. */
function foliage(c: Vec3, r: number, squash: number, seed: number) {
  const tex = leaves({ seed, scale: 2.6 / Math.max(0.5, r * 0.5), bend: 0.32, holes: 0.06 })
  return (p: Vec3, n: Vec3, w: Vec3) => {
    const base = tex(p, n, w) as { bend: Vec3; light: number }
    const dx = (w[0] - c[0]) / r
    const dy = (w[1] - c[1]) / (r * squash)
    const dz = (w[2] - c[2]) / r
    const depth = Math.min(1, Math.hypot(dx, dy, dz))
    const fleck = ((Math.floor(w[0] * 14) * 31 + Math.floor(w[1] * 14) * 17 + Math.floor(w[2] * 14) * 7 + seed) % 11) === 0 ? 0.1 : 0
    return { bend: base.bend, light: base.light - (1 - depth) * 0.3 - (dy < -0.2 ? 0.08 : 0) + fleck }
  }
}

function trunk(base: Vec3, r0: number, r1: number, h: number, seed: number, mat = 'bark'): Shape[] {
  const out: Shape[] = [cyl(base, r0, h, { r1, mat, part: 'trunk', pattern: bark({ seed }) })]
  // Root flare.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + seed
    out.push(ball([base[0] + Math.cos(a) * r0 * 0.8, base[1] + 0.06, base[2] + Math.sin(a) * r0 * 0.8], [r0 * 0.55, r0 * 0.35, r0 * 0.55], { mat, part: 'trunk' }))
  }
  return out
}

function oak(seed: number, scale: number, mat = 'leaf', light?: string): () => Shape[] {
  return () => {
    const z = -0.4 * scale
    const h = 1.35 * scale
    const shapes = trunk([0, 0, z], 0.24 * scale, 0.17 * scale, h + 0.4 * scale, seed)
    // Two branches into the crown.
    shapes.push(pole([0, h * 0.75, z], [0.55 * scale, h + 0.35 * scale, z], 0.08 * scale, { mat: 'bark', part: 'trunk' }))
    shapes.push(pole([0, h * 0.8, z], [-0.5 * scale, h + 0.45 * scale, z + 0.1], 0.07 * scale, { mat: 'bark', part: 'trunk' }))
    shapes.push(...crown([0, h + 1.0 * scale, z], 1.3 * scale, seed, mat, { light }))
    return shapes
  }
}

function pine(seed: number, scale: number, snow = false): () => Shape[] {
  return () => {
    const z = -0.35 * scale
    const rand = rng(seed)
    const shapes = trunk([0, 0, z], 0.2 * scale, 0.14 * scale, 1.4 * scale, seed)
    const tiers = 4
    for (let i = 0; i < tiers; i++) {
      const y = (0.75 + i * 0.8) * scale
      const r = (1.15 - i * 0.24) * scale * (0.92 + rand() * 0.16)
      const top = snow && i === tiers - 1
      const tex = leaves({ seed: seed + i, scale: 5, bend: 0.35, holes: 0.03 })
      const needles = (p: Vec3, n: Vec3, w: Vec3) => {
        const t = tex(p, n, w) as { bend: Vec3; light: number }
        // Snow settles on the upper faces of every tier.
        if (snow && n[1] > 0.55 && p[1] > 0.1 * scale) return { mat: 'snow', light: 0 }
        return { bend: t.bend, light: t.light - (p[1] < 0.15 * scale ? 0.12 : 0) }
      }
      shapes.push(cone([0, y, z], r * 0.82, 1.35 * scale, { mat: top ? 'snow' : 'pine', part: `tier${i}`, pattern: needles }))
      // Branch tips drooping around the rim.
      const lobes = 9 - i
      for (let k = 0; k < lobes; k++) {
        const a = (k / lobes) * Math.PI * 2 + rand() * 0.4 + i
        const lr = r * (0.3 + rand() * 0.08)
        shapes.push(ball([Math.cos(a) * r * 0.72, y + 0.12 * scale, z + Math.sin(a) * r * 0.66], [lr, lr * 0.5, lr], { mat: 'pine', part: `tier${i}`, rot: [0, (-a * 180) / Math.PI, -14], pattern: needles }))
      }
    }
    return shapes
  }
}

function birch(seed: number, scale: number): () => Shape[] {
  return () => {
    const z = -0.3 * scale
    const h = 1.35 * scale
    // Dark lenticels in short bands, and a darker, rougher foot.
    const marks = (p: Vec3) => {
      if (p[1] < 0.35 * scale) return { mat: 'bark', light: 0 }
      const row = Math.floor(p[1] * 7)
      const ang = Math.atan2(p[2], p[0])
      return (row * 7919 + seed) % 3 === 0 && Math.sin(ang * 3 + row * 1.7) > 0.1 ? { mat: 'black' } : null
    }
    const shapes: Shape[] = [cyl([0, 0, z], 0.2 * scale, h + 1.2 * scale, { r1: 0.12 * scale, mat: 'bark-light', part: 'trunk', pattern: marks })]
    // Two forks up into an open, drooping crown of three masses (not one ball on a stick).
    shapes.push(pole([0, h * 0.85, z], [0.6 * scale, h + 0.9 * scale, z + 0.05], 0.06 * scale, { mat: 'bark-light', part: 'trunk', pattern: marks }))
    shapes.push(pole([0, h * 0.95, z], [-0.55 * scale, h + 1.1 * scale, z - 0.05], 0.06 * scale, { mat: 'bark-light', part: 'trunk', pattern: marks }))
    shapes.push(...crown([0, h + 1.55 * scale, z], 0.82 * scale, seed, 'leaf-light', { squash: 1.15, clumps: 9, part: 'crown-top' }))
    shapes.push(...crown([0.62 * scale, h + 0.95 * scale, z + 0.15], 0.62 * scale, seed + 5, 'leaf-light', { squash: 1.1, clumps: 6, part: 'crown-r' }))
    shapes.push(...crown([-0.6 * scale, h + 1.1 * scale, z + 0.05], 0.58 * scale, seed + 9, 'leaf-light', { squash: 1.1, clumps: 6, part: 'crown-l' }))
    return shapes
  }
}

function deadTree(seed: number, scale: number): () => Shape[] {
  return () => {
    const z = -0.3 * scale
    const rand = rng(seed)
    const h = 2.4 * scale
    const shapes = trunk([0, 0, z], 0.24 * scale, 0.1 * scale, h, seed, 'bark')
    const branch = (from: Vec3, len: number, ang: number, lift: number, depth: number) => {
      const to: Vec3 = [from[0] + Math.cos(ang) * len, from[1] + lift * len, from[2] + Math.sin(ang * 0.5) * 0.15]
      shapes.push(pole(from, to, 0.06 * scale * (depth + 1) * 0.7, { mat: 'bark', part: 'trunk', thin: depth === 0 }))
      if (depth > 0) {
        branch(to, len * 0.6, ang + 0.6 + rand() * 0.3, 0.7, depth - 1)
        branch(to, len * 0.55, ang - 0.5 - rand() * 0.3, 0.9, depth - 1)
      }
    }
    branch([0, h * 0.65, z], 0.9 * scale, 0.5, 0.7, 2)
    branch([0, h * 0.8, z], 0.8 * scale, Math.PI - 0.4, 0.8, 2)
    branch([0, h, z], 0.6 * scale, Math.PI / 2 + 0.2, 1.2, 1)
    return shapes
  }
}

function palm(seed: number, scale: number): () => Shape[] {
  return () => {
    const z = -0.3 * scale
    const shapes: Shape[] = []
    // A curved trunk of rings.
    const rings = 9
    let x = 0
    for (let i = 0; i < rings; i++) {
      const y = i * 0.38 * scale
      x = Math.sin((i / rings) * 1.2) * 0.5 * scale
      shapes.push(cyl([x, y, z], (0.2 - i * 0.008) * scale, 0.4 * scale, { r1: (0.16 - i * 0.008) * scale, mat: 'wood', part: 'trunk', pattern: (p) => (p[1] > 0.3 * scale ? -0.22 : 0) }))
    }
    const top: Vec3 = [x, rings * 0.38 * scale, z]
    const fronds = 7
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * Math.PI * 2 + seed * 0.3
      const tip: Vec3 = [top[0] + Math.cos(a) * 1.5 * scale, top[1] - 0.55 * scale, top[2] + Math.sin(a) * 1.2 * scale]
      const mid: Vec3 = [(top[0] + tip[0]) / 2, top[1] + 0.25 * scale, (top[2] + tip[2]) / 2]
      shapes.push(ball(mid, [0.85 * scale, 0.14 * scale, 0.35 * scale], { mat: 'leaf', part: `frond${i}`, rot: [0, (-a * 180) / Math.PI, -18], pattern: leaves({ seed: seed + i, scale: 6, bend: 0.4, holes: 0 }) }))
    }
    shapes.push(ball([top[0] + 0.15 * scale, top[1] - 0.12 * scale, top[2] + 0.18 * scale], 0.13 * scale, { mat: 'mud', part: 'coconut' }))
    shapes.push(ball([top[0] - 0.12 * scale, top[1] - 0.15 * scale, top[2] + 0.12 * scale], 0.12 * scale, { mat: 'mud', part: 'coconut' }))
    return shapes
  }
}

function bush(seed: number, scale: number, berries?: string): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const z = -0.5 * scale
    const shapes = crown([0, 0.48 * scale, z], 0.62 * scale, seed, 'leaf', { clumps: 8, squash: 0.75, size: 0.5 })
    if (berries) {
      for (let i = 0; i < 7; i++) {
        const a = rand() * Math.PI * 2
        shapes.push(ball([Math.cos(a) * 0.5 * scale, (0.45 + rand() * 0.35) * scale, z + Math.abs(Math.sin(a)) * 0.45 * scale + 0.05], 0.06 * scale, { mat: berries, part: 'berry', noShadow: true }))
      }
    }
    return shapes
  }
}

function rock(seed: number, size: number, mossy = false): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const z = -0.5 * size
    const pattern = combine(rocky({ seed, scale: 2.4 / size, bend: 0.2 }), speckle(0.06, 10 / size, seed))
    const surface = (p: Vec3, n: Vec3, w: Vec3) => (mossy && n[1] > 0.6 ? { mat: 'moss', light: 0 } : pattern(p, n, w))
    // Chiselled: an ellipsoid cut by a few random planes (flat facets), flat underneath.
    const facets = (k: number, rr: number) =>
      Array.from({ length: k }, () => {
        const a = rand() * Math.PI * 2
        const up = 0.15 + rand() * 0.75
        const l = Math.hypot(1 - up, up)
        const nn: Vec3 = [(Math.cos(a) * (1 - up)) / l, up / l, (Math.sin(a) * (1 - up)) / l]
        return { n: nn, d: rr * (0.5 + rand() * 0.16) }
      })
    const shapes: Shape[] = [ball([0, 0.2 * size, z], [0.62 * size, 0.5 * size, 0.5 * size], { mat: 'rock', part: 'rock', rot: [0, rand() * 60, 0], pattern: surface, cut: [{ n: [0, -1, 0], d: 0.2 * size }, ...facets(6, 0.55 * size)] })]
    shapes.push(ball([0.4 * size, 0.1 * size, z + 0.14 * size], [0.36 * size, 0.3 * size, 0.32 * size], { mat: 'rock', part: 'rock2', rot: [0, rand() * 90, 0], pattern: surface, cut: [{ n: [0, -1, 0], d: 0.1 * size }, ...facets(4, 0.3 * size)] }))
    return shapes
  }
}

function flowers(colors: string[], seed: number): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const shapes: Shape[] = []
    for (let i = 0; i < 6; i++) {
      const x = (rand() - 0.5) * 0.55
      const z = -0.1 - rand() * 0.4
      const h = 0.18 + rand() * 0.14
      shapes.push(pole([x, 0, z], [x, h, z], 0.018, { mat: 'leaf', part: 'stem', thin: true }))
      shapes.push(ball([x + 0.05, h * 0.4, z], [0.07, 0.03, 0.04], { mat: 'leaf', part: 'leafs' }))
      shapes.push(ball([x, h, z], [0.075, 0.06, 0.075], { mat: colors[i % colors.length]!, part: `bloom${i}` }))
      shapes.push(ball([x, h + 0.035, z + 0.02], 0.028, { mat: 'flower-yellow', part: `bloom${i}`, noShadow: true }))
    }
    return shapes
  }
}

function tallGrass(seed: number, mat = 'grass'): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const shapes: Shape[] = []
    for (let i = 0; i < 9; i++) {
      const x = (rand() - 0.5) * 0.6
      const z = -0.05 - rand() * 0.35
      const h = 0.35 + rand() * 0.3
      const lean = (rand() - 0.5) * 0.25
      shapes.push(cone([x, 0, z], 0.05, h, { mat, part: 'blades', rot: [0, 0, lean * 60], pattern: (p) => (p[1] > h * 0.6 ? 0.12 : 0) }))
    }
    return shapes
  }
}

const v = (id: string, n: number) => (n === 1 ? id : `${id}-${n}`)

const trees: KitItemDef[] = [
  ...[1, 2, 3].map((n) => item({ id: v('oak', n), name: n === 1 ? 'Oak' : `Oak ${n}`, category: 'nature', tags: ['tree', 'oak', 'forest', 'leafy', 'green'], description: 'A broad leafy tree about 4 m tall. Blocks at its trunk.', model: oak(10 + n, [1, 1.12, 0.85][n - 1]!) })),
  item({ id: 'oak-autumn', name: 'Autumn oak', category: 'nature', tags: ['tree', 'oak', 'autumn', 'fall', 'orange'], model: oak(21, 1, 'leaf-autumn', 'flower-yellow') }),
  item({ id: 'apple-tree', name: 'Apple tree', category: 'nature', tags: ['tree', 'fruit', 'orchard', 'farm'], model: () => {
    const shapes = oak(31, 0.85)()
    const rand = rng(31)
    for (let i = 0; i < 9; i++) {
      const a = rand() * Math.PI * 2
      shapes.push(ball([Math.cos(a) * 0.85, 2.0 + rand() * 0.9, -0.34 + Math.abs(Math.sin(a)) * 0.8], 0.09, { mat: 'apple', part: 'fruit', noShadow: true }))
    }
    return shapes
  } }),
  ...[1, 2, 3].map((n) => item({ id: v('pine', n), name: n === 1 ? 'Pine' : `Pine ${n}`, category: 'nature', tags: ['tree', 'pine', 'conifer', 'forest', 'evergreen'], description: 'A tall evergreen about 4.5 m. Blocks at its trunk.', model: pine(40 + n, [1, 1.15, 0.8][n - 1]!) })),
  item({ id: 'pine-snow', name: 'Snowy pine', category: 'nature', tags: ['tree', 'pine', 'snow', 'winter'], model: pine(47, 1, true) }),
  ...[1, 2].map((n) => item({ id: v('birch', n), name: n === 1 ? 'Birch' : `Birch ${n}`, category: 'nature', tags: ['tree', 'birch', 'forest', 'white'], model: birch(50 + n, n === 1 ? 1 : 0.85) })),
  ...[1, 2].map((n) => item({ id: v('dead-tree', n), name: n === 1 ? 'Dead tree' : `Dead tree ${n}`, category: 'nature', tags: ['tree', 'dead', 'bare', 'spooky', 'swamp'], model: deadTree(60 + n, n === 1 ? 1 : 0.8) })),
  ...[1, 2].map((n) => item({ id: v('palm', n), name: n === 1 ? 'Palm' : `Palm ${n}`, category: 'nature', tags: ['tree', 'palm', 'beach', 'tropical', 'desert'], model: palm(70 + n, n === 1 ? 1 : 0.85) })),
]

const plants: KitItemDef[] = [
  ...[1, 2, 3].map((n) => item({ id: v('bush', n), name: n === 1 ? 'Bush' : `Bush ${n}`, category: 'nature', tags: ['bush', 'shrub', 'plant', 'green', 'hedge'], model: bush(80 + n, [1, 0.8, 1.2][n - 1]!) })),
  item({ id: 'berry-bush', name: 'Berry bush', category: 'nature', tags: ['bush', 'berries', 'fruit', 'plant'], model: bush(85, 1, 'flower-red') }),
  item({ id: 'flowers-red', name: 'Red flowers', category: 'nature', tags: ['flowers', 'plant', 'decoration', 'garden'], collide: 'none', model: flowers(['flower-red', 'flower-pink'], 90) }),
  item({ id: 'flowers-yellow', name: 'Yellow flowers', category: 'nature', tags: ['flowers', 'plant', 'decoration', 'garden'], collide: 'none', model: flowers(['flower-yellow', 'flower-white'], 91) }),
  item({ id: 'flowers-blue', name: 'Blue flowers', category: 'nature', tags: ['flowers', 'plant', 'decoration', 'garden'], collide: 'none', model: flowers(['flower-blue', 'flower-white'], 92) }),
  item({ id: 'tall-grass', name: 'Tall grass', category: 'nature', tags: ['grass', 'plant', 'meadow'], collide: 'none', model: tallGrass(95) }),
  item({ id: 'tall-grass-dry', name: 'Dry grass', category: 'nature', tags: ['grass', 'plant', 'dry', 'savanna'], collide: 'none', model: tallGrass(96, 'grass-dry') }),
  item({ id: 'reeds', name: 'Reeds', category: 'nature', tags: ['reeds', 'water', 'pond', 'swamp', 'cattail'], collide: 'none', model: () => {
    const shapes = tallGrass(97, 'reed')()
    const rand = rng(98)
    for (let i = 0; i < 3; i++) {
      const x = (rand() - 0.5) * 0.4
      const z = -0.1 - rand() * 0.3
      const h = 0.75 + rand() * 0.2
      shapes.push(pole([x, 0, z], [x, h, z], 0.02, { mat: 'reed', part: 'stalk', thin: true }))
      shapes.push(cyl([x, h, z], 0.045, 0.16, { mat: 'mud', part: 'head' }))
    }
    return shapes
  } }),
]

const stones: KitItemDef[] = [
  ...[1, 2, 3].map((n) => item({ id: v('rock', n), name: n === 1 ? 'Rock' : `Rock ${n}`, category: 'nature', tags: ['rock', 'stone', 'boulder'], model: rock(100 + n, [0.8, 0.6, 1][n - 1]!) })),
  item({ id: 'boulder', name: 'Boulder', category: 'nature', tags: ['rock', 'boulder', 'big', 'stone'], model: rock(110, 1.8) }),
  item({ id: 'mossy-rock', name: 'Mossy rock', category: 'nature', tags: ['rock', 'moss', 'forest', 'stone'], model: rock(111, 1.1, true) }),
  item({ id: 'pebbles', name: 'Pebbles', category: 'nature', tags: ['rock', 'pebbles', 'small', 'path'], collide: 'none', flat: true, model: () => {
    const rand = rng(112)
    return Array.from({ length: 6 }, (_, i) => ball([(rand() - 0.5) * 0.7, 0.02, -0.1 - rand() * 0.45], [0.08 + rand() * 0.05, 0.05, 0.07], { mat: i % 2 ? 'stone' : 'rock', part: `p${i}` }))
  } }),
]

const wood: KitItemDef[] = [
  item({ id: 'log', name: 'Log', category: 'nature', tags: ['log', 'wood', 'fallen', 'forest'], model: () => {
    const end = (p: Vec3, n: Vec3) => (Math.abs(n[1]) > 0.9 ? { mat: 'plank', light: Math.sin(Math.hypot(p[0], p[2]) * 40) > 0.6 ? -0.15 : 0 } : null)
    return [cyl([-0.9, 0.3, -0.35], 0.3, 1.8, { mat: 'bark', part: 'log', rot: [0, 0, -90], pattern: combine(end, bark({ grooves: 9 })) })]
  } }),
  item({ id: 'stump', name: 'Stump', category: 'nature', tags: ['stump', 'wood', 'tree', 'forest'], model: () => [
    ...trunk([0, 0, -0.35], 0.34, 0.3, 0.45, 7),
    cyl([0, 0.44, -0.35], 0.29, 0.02, { mat: 'plank', part: 'top', pattern: (p) => (Math.sin(Math.hypot(p[0], p[2]) * 50) > 0.5 ? -0.15 : 0) }),
  ] }),
  item({ id: 'mushrooms', name: 'Mushrooms', category: 'nature', tags: ['mushroom', 'forest', 'fungus', 'red'], collide: 'none', model: () => {
    const rand = rng(120)
    const shapes: Shape[] = []
    for (let i = 0; i < 4; i++) {
      const x = (rand() - 0.5) * 0.5
      const z = -0.1 - rand() * 0.35
      const s = 0.6 + rand() * 0.6
      shapes.push(cyl([x, 0, z], 0.035 * s, 0.14 * s, { mat: 'bone', part: `stem${i}` }))
      shapes.push(ball([x, 0.15 * s, z], [0.11 * s, 0.07 * s, 0.11 * s], { mat: 'mushroom-red', part: `cap${i}`, cut: [{ n: [0, -1, 0], d: 0.0 }], pattern: (p) => ((Math.floor(p[0] * 60) + Math.floor(p[2] * 60)) % 5 === 0 && p[1] > 0.03 ? { mat: 'white' } : null) }))
    }
    return shapes
  } }),
  item({ id: 'mushrooms-brown', name: 'Brown mushrooms', category: 'nature', tags: ['mushroom', 'forest', 'fungus'], collide: 'none', model: () => {
    const rand = rng(121)
    const shapes: Shape[] = []
    for (let i = 0; i < 5; i++) {
      const x = (rand() - 0.5) * 0.5
      const z = -0.1 - rand() * 0.35
      const s = 0.5 + rand() * 0.6
      shapes.push(cyl([x, 0, z], 0.03 * s, 0.12 * s, { mat: 'bone', part: `stem${i}` }))
      shapes.push(ball([x, 0.12 * s, z], [0.1 * s, 0.06 * s, 0.1 * s], { mat: 'mushroom-brown', part: `cap${i}`, cut: [{ n: [0, -1, 0], d: 0.0 }] }))
    }
    return shapes
  } }),
]

function cropRow(kind: 'wheat' | 'carrot' | 'cabbage' | 'pumpkin', seed: number): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const shapes: Shape[] = [box([0, 0, -0.5], [0.95, 0.06, 0.95], { mat: 'mud', part: 'soil', pattern: planks('z', 0.32, { gap: 0.2 }) })]
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const x = (i - 1) * 0.3 + (rand() - 0.5) * 0.05
        const z = -0.18 - j * 0.3
        if (kind === 'wheat') {
          for (let k = 0; k < 3; k++) {
            const ox = x + (k - 1) * 0.06
            shapes.push(pole([ox, 0.05, z], [ox + (rand() - 0.5) * 0.06, 0.55, z], 0.018, { mat: 'wheat', part: 'stalk', thin: true }))
            shapes.push(ball([ox, 0.58, z], [0.035, 0.09, 0.035], { mat: 'wheat', part: 'ear', pattern: bands('cloth-yellow', [0.0], 0.02) }))
          }
        } else if (kind === 'carrot') {
          shapes.push(ball([x, 0.08, z], [0.05, 0.05, 0.05], { mat: 'carrot', part: 'root' }))
          shapes.push(cone([x, 0.1, z], 0.08, 0.2, { mat: 'leaf-light', part: 'top', pattern: leaves({ scale: 14, bend: 0.4 }) }))
        } else if (kind === 'cabbage') {
          shapes.push(ball([x, 0.12, z], [0.13, 0.11, 0.13], { mat: 'cabbage', part: `head${i}${j}`, pattern: leaves({ scale: 12, bend: 0.5, holes: 0 }) }))
        } else if ((i + j) % 2 === 0) {
          shapes.push(ball([x, 0.13, z], [0.16, 0.12, 0.15], { mat: 'pumpkin', part: `p${i}${j}`, pattern: (p) => (Math.sin(Math.atan2(p[2], p[0]) * 8) > 0.7 ? -0.18 : 0) }))
          shapes.push(cyl([x, 0.23, z], 0.02, 0.06, { mat: 'leaf-dark', part: `s${i}${j}` }))
        } else shapes.push(ball([x, 0.08, z], [0.12, 0.05, 0.1], { mat: 'leaf', part: 'leaf', pattern: leaves({ scale: 10 }) }))
      }
    }
    return shapes
  }
}

/** A single vine in two stages, with a common ground anchor for swapping as it grows. */
function pumpkin(ripe: boolean): Shape[] {
  const out: Shape[] = []
  for (const side of [-1, 1]) {
    out.push(pole([0, 0.02, -0.4], [side * 0.42, 0.18, -0.46], 0.045, { mat: 'leaf-dark', part: 'vine' }))
    out.push(ball([side * 0.45, 0.22, -0.5], [0.29, 0.12, 0.2], { mat: 'leaf-light', part: 'leaf', rot: [0, 0, side * 24] }))
  }
  if (ripe) {
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4
      out.push(ball([Math.sin(a) * 0.24, 0.34, -0.4 + Math.cos(a) * 0.24], [0.24, 0.36, 0.24], { mat: 'pumpkin', part: 'fruit' }))
    }
    out.push(pole([0, 0.56, -0.4], [0.09, 0.89, -0.42], 0.075, { mat: 'leaf-dark', part: 'stem' }))
  } else {
    for (let i = 0; i < 5; i++) {
      const a = i * 2 * Math.PI / 5
      out.push(ball([0.15 * Math.sin(a), 0.31 + 0.13 * Math.cos(a), -0.35], 0.12, { mat: 'cloth-yellow', part: 'petals' }))
    }
    out.push(ball([0, 0.31, -0.24], 0.1, { mat: 'pumpkin', part: 'center' }))
  }
  return out
}

const crops: KitItemDef[] = [
  item({ id: 'pumpkin-flower', name: 'Pumpkin blossom', category: 'nature', tags: ['farm', 'crop', 'flower', 'vine'], collide: 'none', model: () => pumpkin(false) }),
  item({ id: 'pumpkin-vine', name: 'Ripe pumpkin', category: 'nature', tags: ['farm', 'crop', 'pumpkin', 'vine'], collide: 'none', model: () => pumpkin(true) }),
  item({ id: 'crop-wheat', name: 'Wheat', category: 'nature', tags: ['crop', 'farm', 'field', 'wheat', 'grain'], collide: 'none', flat: false, model: cropRow('wheat', 130) }),
  item({ id: 'crop-carrots', name: 'Carrots', category: 'nature', tags: ['crop', 'farm', 'field', 'vegetable', 'garden'], collide: 'none', model: cropRow('carrot', 131) }),
  item({ id: 'crop-cabbages', name: 'Cabbages', category: 'nature', tags: ['crop', 'farm', 'field', 'vegetable', 'garden'], collide: 'none', model: cropRow('cabbage', 132) }),
  item({ id: 'crop-pumpkins', name: 'Pumpkins', category: 'nature', tags: ['crop', 'farm', 'field', 'vegetable', 'autumn'], collide: 'none', model: cropRow('pumpkin', 133) }),
]

export const NATURE: KitItemDef[] = [...trees, ...plants, ...stones, ...wood, ...crops]
