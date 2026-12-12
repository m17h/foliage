/**
 * Village: houses whole and in parts, walls and fences with corners and
 * gates, a well, market stall, signpost, lamp post, cart, bench, barrels,
 * crates, sacks, a haystack and bridge pieces.
 *
 * Top-down tiles are one meter of the map; the 3/4 camera shows one meter
 * of depth as TILE_Z^-1 of a meter, so things laid out on the tile grid
 * are modeled TILE_Z meters deep per tile (fences, walls, footprints).
 */
import { item, type KitItemDef } from '../item'
import { KIT_TOP_PITCH } from '../looks'
import { bands, bricks, combine, planks, speckle, stones, thatch } from '../patterns'
import { ball, box, cone, cyl, hull, pole, roof, rng, type Pattern, type Shape, type Vec3 } from '../shapes'

/** Model depth (meters along z) that covers one tile of the map in the top view. */
export const TILE_Z = 1 / Math.tan((KIT_TOP_PITCH * Math.PI) / 180)

/** A slab (thin box) centered at `c`, `size` = width (x), thickness (y), length (z), tilted by `rot`. */
export function slab(c: Vec3, size: Vec3, rot: Vec3, mat: string, part: string, pattern?: Pattern): Shape {
  const [w, t, l] = size
  return hull(c, [
    { n: [1, 0, 0], d: w / 2 },
    { n: [-1, 0, 0], d: w / 2 },
    { n: [0, 1, 0], d: t / 2 },
    { n: [0, -1, 0], d: t / 2 },
    { n: [0, 0, 1], d: l / 2 },
    { n: [0, 0, -1], d: l / 2 },
  ], Math.hypot(w, t, l) / 2, { mat, part, rot, pattern })
}

/** Shingle or thatch rows down a roof slab (local z runs down the slope). */
function roofRows(mat: 'shingle' | 'thatch', seed: number): Pattern {
  if (mat === 'thatch') {
    const t = thatch({ seed })
    return (p, n, w) => t([p[0], -p[2], p[1]], n, w)
  }
  return (p) => {
    if (p[1] < 0) return null
    const r = (p[2] + 10) / 0.34
    const ri = Math.floor(r)
    const f = r - ri
    if (f > 0.8) return -0.32
    const c = (p[0] + (ri % 2) * 0.22 + 10) / 0.44
    if (c - Math.floor(c) < 0.07) return -0.18
    return ((((Math.floor(c) * 7 + ri * 13 + seed) % 5) - 2) * 0.025)
  }
}

/** Timber framing on plaster walls: corner posts, sill, top beam, middle rail and braces. */
function timber(w: number, h: number, d: number): Pattern {
  return (p, n) => {
    const side = Math.abs(n[0]) > 0.7
    const u = side ? p[2] + d / 2 : p[0]
    const half = side ? d / 2 : w / 2
    if (Math.abs(n[1]) > 0.7) return null
    const post = 0.16
    if (Math.abs(Math.abs(u) - half) < post) return { mat: 'plank-dark' }
    if (p[1] < 0.14 || p[1] > h - 0.18 || Math.abs(p[1] - h * 0.5) < 0.07) return { mat: 'plank-dark' }
    if (!side && Math.abs(u) < 0.08) return { mat: 'plank-dark' }
    return speckle(0.05, 9, 4)(p, n, p)
  }
}

interface HouseSpec {
  w: number
  /** Depth in tiles. */
  tiles: number
  wallH: number
  roofH: number
  wall: 'plaster' | 'plank' | 'brick' | 'stone'
  roofMat: string
  roofKind?: 'shingle' | 'thatch'
  door?: number
  windows?: number[]
  chimney?: number | null
  upper?: boolean
  seed?: number
  shutters?: string
  flowers?: boolean
  awning?: string
  sign?: string
}

/** A house standing with its front wall on z = 0, footprint w x tiles. */
function house(s: HouseSpec): () => Shape[] {
  return () => {
    const d = s.tiles * TILE_Z * 0.92
    const zc = -d / 2
    const base = 0.3
    const top = base + s.wallH
    const out: Shape[] = []
    out.push(box([0, 0, zc], [s.w + 0.14, base, d + 0.14], { mat: 'stone', part: 'base', pattern: stones({ size: 0.24, seed: 3 }) }))
    const wallPattern: Pattern =
      s.wall === 'plaster' ? timber(s.w, s.wallH, d) : s.wall === 'brick' ? bricks({ seed: 5 }) : s.wall === 'stone' ? stones({ size: 0.3, seed: 7 }) : planks('y', 0.24, { seed: 9 })
    const wallMat = s.wall === 'plank' ? 'plank' : s.wall
    out.push(box([0, base, zc], [s.w, s.wallH, d], { mat: wallMat, part: 'walls', pattern: wallPattern }))
    // Gables under the roof, then the two roof slabs with overhang, then the ridge.
    out.push(roof([0, top, zc], [s.w, s.roofH, d], { mat: wallMat, part: 'gable', ridge: 'x', pattern: s.wall === 'plaster' ? (p, n) => (Math.abs(n[0]) > 0.7 && (p[1] < 0.12 || Math.abs(p[2]) < 0.08) ? { mat: 'plank-dark' } : null) : wallPattern }))
    const ov = 0.35
    const drop = 0.18
    const run = d / 2 + ov
    const rise = s.roofH + drop
    const len = Math.hypot(run, rise)
    const ang = (Math.atan2(rise, run) * 180) / Math.PI
    const t = 0.16
    const mid = (sgn: number): Vec3 => [0, top + s.roofH - rise / 2 + t * 0.4, zc + (sgn * run) / 2]
    const rows = roofRows(s.roofKind ?? 'shingle', s.seed ?? 1)
    out.push(slab(mid(1), [s.w + ov * 2, t, len], [ang, 0, 0], s.roofMat, 'roof-front', rows))
    out.push(slab(mid(-1), [s.w + ov * 2, t, len], [ang, 180, 0], s.roofMat, 'roof-back', rows))
    out.push(pole([-(s.w / 2 + ov), top + s.roofH + 0.08, zc], [s.w / 2 + ov, top + s.roofH + 0.08, zc], 0.09, { mat: s.roofMat, part: 'ridge' }))
    if (s.chimney !== null && s.chimney !== undefined) {
      out.push(box([s.chimney, top + s.roofH * 0.3, zc - d * 0.15], [0.46, s.roofH * 0.85 + 0.5, 0.46], { mat: 'brick', part: 'chimney', pattern: bricks({ w: 0.3, h: 0.15 }) }))
      out.push(box([s.chimney, top + s.roofH * 1.15 + 0.5, zc - d * 0.15], [0.54, 0.1, 0.54], { mat: 'stone-dark', part: 'chimney' }))
    }
    // Door.
    const dx = s.door ?? 0
    out.push(box([dx, base - 0.02, 0.01], [1.08, 1.88, 0.1], { mat: 'plank-dark', part: 'door-frame' }))
    out.push(box([dx, base, 0.04], [0.86, 1.76, 0.08], { mat: 'plank', part: 'door', pattern: combine(planks('x', 0.215, { gap: 0.1 }), bands('iron', [0.4, 1.35], 0.07)) }))
    out.push(ball([dx + 0.28, base + 0.9, 0.11], 0.045, { mat: 'gold', part: 'knob', noShadow: true }))
    out.push(box([dx, 0, 0.2], [1.2, 0.14, 0.42], { mat: 'stone', part: 'step', pattern: stones({ size: 0.3 }) }))
    // Windows.
    for (const wx of s.windows ?? []) window_(out, [wx, base + s.wallH * 0.38, 0], s.shutters, s.flowers)
    if (s.upper) for (const wx of s.windows ?? []) window_(out, [wx, base + s.wallH * 0.74, 0], undefined, false, 0.62)
    if (s.awning) {
      out.push(slab([0, base + s.wallH * 0.66, 0.42], [s.w * 0.86, 0.06, 0.95], [28, 0, 0], s.awning, 'awning', (p) => (Math.floor((p[0] + 10) / 0.35) % 2 ? { mat: 'cloth-white' } : null)))
    }
    if (s.sign) {
      out.push(pole([s.w / 2 - 0.2, top - 0.35, 0.05], [s.w / 2 + 0.45, top - 0.35, 0.05], 0.03, { mat: 'iron', part: 'sign-arm', thin: true }))
      out.push(box([s.w / 2 + 0.25, top - 1.0, 0.05], [0.5, 0.55, 0.06], { mat: 'plank', part: 'sign', pattern: (p) => (Math.abs(p[0]) < 0.12 && Math.abs(p[1] - 0.28) < 0.12 ? { mat: s.sign! } : null) }))
    }
    return out
  }
}

function window_(out: Shape[], at: Vec3, shutters?: string, flowers?: boolean, scale = 0.72): void {
  const s = scale
  out.push(box([at[0], at[1] - 0.06, at[2] + 0.01], [s + 0.16, s + 0.12, 0.1], { mat: 'plank-dark', part: 'window-frame' }))
  out.push(box([at[0], at[1], at[2] + 0.04], [s, s, 0.06], {
    mat: 'glass',
    part: 'window',
    pattern: (p) => {
      if (Math.abs(p[0]) < 0.035 || Math.abs(p[1] - s / 2) < 0.035) return { mat: 'plank-dark' }
      return p[1] < s * 0.55 && p[0] > -s * 0.2 ? { mat: 'window-dark' } : p[0] < -s * 0.25 && p[1] > s * 0.6 ? 0.2 : 0
    },
  }))
  if (shutters) {
    for (const sgn of [-1, 1]) out.push(box([at[0] + sgn * (s / 2 + 0.2), at[1] - 0.02, at[2] + 0.04], [0.28, s + 0.04, 0.05], { mat: shutters, part: 'shutter', pattern: planks('y', 0.09, { gap: 0.18 }) }))
  }
  if (flowers) {
    out.push(box([at[0], at[1] - 0.24, at[2] + 0.12], [s + 0.12, 0.18, 0.22], { mat: 'plank-dark', part: 'flowerbox' }))
    const rand = rng(Math.round(at[0] * 100))
    for (let i = 0; i < 5; i++) out.push(ball([at[0] - s / 2 + 0.08 + (i * (s - 0.16)) / 4, at[1] - 0.04, at[2] + 0.14 + rand() * 0.04], 0.07, { mat: i % 2 ? 'flower-red' : 'leaf', part: 'flowers', noShadow: true }))
  }
}

// --- walls and fences -------------------------------------------------------------------------

type Run = 'x' | 'z' | 'corner' | 'end'

/** A wooden fence piece for one tile: along x (left-right), along z (up-down on the map), a corner or a lone post. */
function fence(run: Run, gate = false, open = false): () => Shape[] {
  return () => {
    const out: Shape[] = []
    const post = (x: number, z: number) => out.push(box([x, 0, z], [0.14, 0.9, 0.14], { mat: 'wood', part: `post${x}${z}`, pattern: planks('x', 1, { vary: 0 }) }), cone([x, 0.9, z], 0.1, 0.1, { mat: 'wood', part: `post${x}${z}` }))
    const zc = -TILE_Z / 2
    const rail = (a: Vec3, b: Vec3, part: string) => out.push(pole(a, b, 0.05, { mat: 'plank', part, pattern: planks('y', 1, { vary: 0.04 }) }))
    if (run === 'x' || run === 'corner' || run === 'end') {
      post(-0.45, zc)
      if (run !== 'end') post(0.45, zc)
    }
    if (run === 'x') {
      if (gate) {
        const hinge: Vec3 = [-0.4, 0, zc]
        const swing = open ? 80 : 0
        const a = (swing * Math.PI) / 180
        const end: Vec3 = [hinge[0] + Math.cos(a) * 0.8, 0, hinge[2] + Math.sin(a) * 0.8]
        for (const y of [0.25, 0.65]) rail([hinge[0], y, hinge[2]], [end[0], y, end[2]], 'gate')
        rail([hinge[0], 0.25, hinge[2]], [end[0], 0.65, end[2]], 'gate')
        for (const f of [0.33, 0.66]) {
          const x = hinge[0] + (end[0] - hinge[0]) * f
          const z = hinge[2] + (end[2] - hinge[2]) * f
          rail([x, 0.18, z], [x, 0.72, z], 'gate')
        }
      } else {
        rail([-0.5, 0.35, zc], [0.5, 0.35, zc], 'rail-low')
        rail([-0.5, 0.7, zc], [0.5, 0.7, zc], 'rail-high')
      }
    }
    if (run === 'z' || run === 'corner') {
      const z0 = run === 'corner' ? zc : 0
      if (run === 'z') {
        post(0, -0.08)
        post(0, -TILE_Z + 0.08)
      }
      rail([0 + (run === 'corner' ? -0.45 : 0), 0.35, z0], [run === 'corner' ? -0.45 : 0, 0.35, -TILE_Z], 'rail-z-low')
      rail([0 + (run === 'corner' ? -0.45 : 0), 0.7, z0], [run === 'corner' ? -0.45 : 0, 0.7, -TILE_Z], 'rail-z-high')
    }
    if (run === 'corner') {
      rail([-0.45, 0.35, zc], [0.5, 0.35, zc], 'rail-low')
      rail([-0.45, 0.7, zc], [0.5, 0.7, zc], 'rail-high')
    }
    return out
  }
}

/** A stone wall piece for one tile, 1.4 m tall. */
function stoneWall(run: Run, gate = false): () => Shape[] {
  return () => {
    const out: Shape[] = []
    const h = 1.3
    const pat = stones({ size: 0.26, seed: 21 })
    const zc = -TILE_Z / 2
    const cap = (at: Vec3, size: Vec3, part: string) => out.push(box(at, size, { mat: 'stone-dark', part, pattern: stones({ size: 0.3, seed: 2, plane: 'xz' }) }))
    if (run === 'x' || run === 'corner' || run === 'end') {
      if (gate) {
        for (const sx of [-1, 1]) {
          out.push(box([sx * 0.4, 0, zc], [0.24, h + 0.4, 0.5], { mat: 'stone', part: `pillar${sx}`, pattern: pat }))
          cap([sx * 0.4, h + 0.4, zc], [0.32, 0.12, 0.58], `pillar${sx}`)
        }
      } else {
        out.push(box([0, 0, zc], [run === 'end' ? 0.5 : 1, h, 0.45], { mat: 'stone', part: 'wall', pattern: pat }))
        cap([0, h, zc], [run === 'end' ? 0.56 : 1.02, 0.12, 0.52], 'wall')
      }
    }
    if (run === 'z' || run === 'corner') {
      const zFront = run === 'corner' ? zc + 0.22 : 0
      const len = zFront + TILE_Z
      out.push(box([run === 'corner' ? 0 : 0, 0, zFront - len / 2], [0.45, h, len], { mat: 'stone', part: 'wall-z', pattern: pat }))
      cap([0, h, zFront - len / 2], [0.52, 0.12, len + 0.02], 'wall-z')
    }
    return out
  }
}

// --- props -------------------------------------------------------------------------------------

function barrel(open = false, fill?: string): () => Shape[] {
  return () => {
    const zc = -0.38
    const staves = (p: Vec3, n: Vec3) => {
      if (n[1] > 0.9) return open ? { mat: fill ?? 'water' } : { mat: 'plank', light: Math.abs(p[0]) % 0.12 < 0.02 ? -0.2 : 0 }
      const ang = Math.atan2(p[2], p[0])
      return (ang * 14) / Math.PI % 1 < 0.08 && (ang * 14) / Math.PI % 1 > -0.92 ? -0.18 : 0
    }
    return [
      ball([0, 0.46, zc], [0.4, 0.95, 0.4], { mat: 'wood', part: 'barrel', cut: [{ n: [0, 1, 0], d: 0.44 }, { n: [0, -1, 0], d: 0.46 }], pattern: bands('iron', [-0.3, 0.3], 0.07, staves) }),
    ]
  }
}

function crate(size = 0.85, seed = 1): () => Shape[] {
  return () => {
    const h = size
    const edge = 0.1
    return [
      box([0, 0, -size / 2 - 0.02], [size, h, size], {
        mat: 'plank',
        part: 'crate',
        pattern: (p, n) => {
          const side = Math.abs(n[0]) > 0.7
          const top = n[1] > 0.7
          const u = side ? p[2] : p[0]
          const v = top ? p[2] : p[1] - h / 2
          if (Math.abs(Math.abs(u) - size / 2) < edge || Math.abs(Math.abs(v) - size / 2) < edge) return { mat: 'plank-dark', light: 0.05 }
          if (!top && Math.abs(u - v) < 0.06) return { mat: 'plank-dark' }
          return planks(top ? 'x' : 'y', size / 4, { seed, gap: 0.1 })(p, n, p)
        },
      }),
    ]
  }
}

/** The loft faces the lane. A smaller cross gable breaks the long roof above the front door. */
function farmhouse(): Shape[] {
  const out = house({
    w: 6, tiles: 3, wallH: 2.45, roofH: 1.85, wall: 'plaster', roofMat: 'roof-slate',
    door: 0, windows: [-1.85, 1.85], chimney: -1.95, shutters: 'cloth-green', flowers: true,
  })()
  out.push(box([0, 2.45, -0.8], [1.9, 1.35, 1.9], { mat: 'plaster', part: 'loft', pattern: timber(1.9, 1.35, 1.9) }))
  out.push(roof([0, 3.8, -0.8], [1.9, 1, 1.9], { mat: 'plank', part: 'loft-gable', ridge: 'z', pattern: planks('x', 0.24) }))
  for (const side of [-1, 1]) {
    out.push(slab([side * 0.57, 4.28, -0.82], [1.7, 0.16, 2.45], [0, 0, -side * 46], 'roof-red', 'loft-roof'))
    out.push(pole([0, 4.87, 0.43], [side * 1.15, 3.67, 0.43], 0.075, { mat: 'plank-dark', part: 'fascia' }))
  }
  window_(out, [0, 2.94, 0.16], 'cloth-red', true)
  return out
}

const VILLAGE_ITEMS: KitItemDef[] = [
  item({ id: 'farmhouse', name: 'Gabled farmhouse', category: 'village', tags: ['house', 'farm', 'home', 'building'], footprint: [6, 3], model: farmhouse }),
  item({ id: 'cottage', name: 'Cottage', category: 'village', tags: ['house', 'building', 'home', 'cottage', 'timber'], footprint: [5, 3], description: 'A timber-framed cottage with a red roof, 5 x 3 tiles; its door faces down.', model: house({ w: 5, tiles: 3, wallH: 2.2, roofH: 1.7, wall: 'plaster', roofMat: 'roof-red', door: 0, windows: [-1.55, 1.55], chimney: 1.4, shutters: 'cloth-red', flowers: true }) }),
  item({ id: 'cottage-thatch', name: 'Thatched cottage', category: 'village', tags: ['house', 'building', 'home', 'cottage', 'thatch', 'farm'], footprint: [5, 3], model: house({ w: 5, tiles: 3, wallH: 2.1, roofH: 1.9, wall: 'plaster', roofMat: 'thatch', roofKind: 'thatch', door: -0.9, windows: [1.3], chimney: -1.6, shutters: 'cloth-green', flowers: true, seed: 3 }) }),
  item({ id: 'house-stone', name: 'Stone house', category: 'village', tags: ['house', 'building', 'home', 'stone'], footprint: [5, 3], model: house({ w: 5, tiles: 3, wallH: 2.3, roofH: 1.6, wall: 'stone', roofMat: 'roof-slate', door: 0.9, windows: [-1.3], chimney: -1.5, shutters: 'cloth-blue', seed: 5 }) }),
  item({ id: 'house-brick', name: 'Brick house', category: 'village', tags: ['house', 'building', 'home', 'brick', 'town'], footprint: [6, 3], model: house({ w: 6, tiles: 3, wallH: 3.6, roofH: 1.8, wall: 'brick', roofMat: 'roof-slate', door: 0, windows: [-1.8, 1.8], chimney: 2, upper: true, seed: 6 }) }),
  item({ id: 'shop', name: 'Shop', category: 'village', tags: ['shop', 'store', 'building', 'market', 'town'], footprint: [5, 3], model: house({ w: 5, tiles: 3, wallH: 2.6, roofH: 1.6, wall: 'plank', roofMat: 'roof-green', door: -1.2, windows: [0.9], chimney: null, awning: 'cloth-red', sign: 'gold', seed: 7 }) }),
  item({ id: 'inn', name: 'Inn', category: 'village', tags: ['inn', 'tavern', 'building', 'town'], footprint: [7, 4], model: house({ w: 7, tiles: 4, wallH: 3.8, roofH: 2.2, wall: 'plaster', roofMat: 'roof-red', door: 0, windows: [-2.3, -1.1, 1.1, 2.3], chimney: -2.4, upper: true, sign: 'cloth-yellow', shutters: 'cloth-green', seed: 8 }) }),
  item({ id: 'barn', name: 'Barn', category: 'village', tags: ['barn', 'farm', 'building', 'stable'], footprint: [6, 4], model: () => {
    const out = house({ w: 6, tiles: 4, wallH: 2.8, roofH: 2.4, wall: 'plank', roofMat: 'roof-slate', door: 0, windows: [], chimney: null, seed: 9 })()
    // Big double doors instead of a small one.
    const keep = out.filter((s) => !['door', 'door-frame', 'knob', 'step'].includes(s.part))
    keep.push(box([0, 0.28, 0.02], [2.2, 2.3, 0.1], { mat: 'cloth-red', part: 'barn-door', pattern: (p) => (Math.abs(p[0]) < 0.04 || Math.abs(Math.abs(p[0]) - 1.05) < 0.06 || Math.abs(p[1] - 1.15) < 0.06 || Math.abs(Math.abs(p[0]) - Math.abs(p[1] - 1.15) * 0.95) < 0.05 ? { mat: 'cloth-white' } : null) }))
    keep.push(box([0, 2.75, 0.03], [0.9, 0.7, 0.08], { mat: 'window-dark', part: 'loft' }))
    return keep.map((s) => (s.part === 'walls' ? { ...s, mat: 'cloth-red' } : s.part === 'gable' ? { ...s, mat: 'cloth-red' } : s))
  } }),
  item({ id: 'tower', name: 'Tower', category: 'village', tags: ['tower', 'castle', 'stone', 'watchtower', 'building'], footprint: [3, 3], model: () => {
    const zc = -1.6
    return [
      cyl([0, 0, zc], 1.4, 5.5, { r1: 1.25, mat: 'stone', part: 'tower', pattern: stones({ size: 0.34, seed: 12 }) }),
      cyl([0, 5.5, zc], 1.55, 0.35, { mat: 'stone-dark', part: 'ledge', pattern: stones({ size: 0.3 }) }),
      cone([0, 5.85, zc], 1.75, 2.6, { mat: 'roof-slate', part: 'spire', pattern: (p) => ((p[1] * 3) % 1 > 0.82 ? -0.3 : 0) }),
      box([0, 0.1, zc + 1.33], [0.9, 1.8, 0.2], { mat: 'plank', part: 'door', pattern: planks('x', 0.22) }),
      box([0, 3.2, zc + 1.28], [0.35, 0.7, 0.18], { mat: 'window-dark', part: 'slit' }),
      box([-0.8, 2.3, zc + 1.05], [0.3, 0.6, 0.16], { mat: 'window-dark', part: 'slit2', rot: [0, -35, 0] }),
    ]
  } }),
  // House parts, for building your own.
  item({ id: 'house-wall', name: 'House wall', category: 'village', tags: ['wall', 'house', 'part', 'building'], model: () => [box([0, 0, -0.15], [2, 2.5, 0.3], { mat: 'plaster', part: 'wall', pattern: timber(2, 2.5, 0.3) })] }),
  item({ id: 'house-wall-window', name: 'House wall with window', category: 'village', tags: ['wall', 'house', 'part', 'window'], model: () => { const out = [box([0, 0, -0.15], [2, 2.5, 0.3], { mat: 'plaster', part: 'wall', pattern: timber(2, 2.5, 0.3) })]; window_(out, [0, 1.0, 0], 'cloth-red', true); return out } }),
  item({ id: 'house-wall-door', name: 'House wall with door', category: 'village', tags: ['wall', 'house', 'part', 'door'], model: () => [box([0, 0, -0.15], [2, 2.5, 0.3], { mat: 'plaster', part: 'wall', pattern: timber(2, 2.5, 0.3) }), box([0, 0, 0.02], [0.95, 1.85, 0.1], { mat: 'plank-dark', part: 'frame' }), box([0, 0.02, 0.05], [0.8, 1.75, 0.08], { mat: 'plank', part: 'door', pattern: planks('x', 0.2) })] }),
  item({ id: 'roof-piece', name: 'Roof piece', category: 'village', tags: ['roof', 'house', 'part'], model: () => [slab([0, 0.9, -1], [2, 0.16, 2.3], [38, 0, 0], 'roof-red', 'roof', roofRows('shingle', 1))] }),
  item({ id: 'chimney', name: 'Chimney', category: 'village', tags: ['chimney', 'house', 'part', 'brick'], model: () => [box([0, 0, -0.25], [0.5, 1.4, 0.5], { mat: 'brick', part: 'c', pattern: bricks({ w: 0.3, h: 0.15 }) }), box([0, 1.4, -0.25], [0.6, 0.12, 0.6], { mat: 'stone-dark', part: 'cap' })] }),
  // Fences and walls on the tile grid.
  item({ id: 'fence', name: 'Fence', category: 'village', tags: ['fence', 'wood', 'yard', 'farm', 'barrier'], description: 'One tile of wooden fence running left-right.', model: fence('x') }),
  item({ id: 'fence-vertical', name: 'Fence (up-down)', category: 'village', tags: ['fence', 'wood', 'yard', 'barrier'], views: ['top'], description: 'One tile of fence running up-down on the map.', model: fence('z') }),
  item({ id: 'fence-corner', name: 'Fence corner', category: 'village', tags: ['fence', 'wood', 'corner', 'yard'], views: ['top'], model: fence('corner') }),
  item({ id: 'fence-post', name: 'Fence post', category: 'village', tags: ['fence', 'post', 'end'], model: fence('end') }),
  item({ id: 'fence-gate', name: 'Fence gate', category: 'village', tags: ['fence', 'gate', 'yard', 'door'], model: fence('x', true) }),
  item({ id: 'fence-gate-open', name: 'Fence gate (open)', category: 'village', tags: ['fence', 'gate', 'open'], collide: 'none', model: fence('x', true, true) }),
  item({ id: 'stone-wall', name: 'Stone wall', category: 'village', tags: ['wall', 'stone', 'barrier', 'castle'], model: stoneWall('x') }),
  item({ id: 'stone-wall-vertical', name: 'Stone wall (up-down)', category: 'village', tags: ['wall', 'stone', 'barrier'], views: ['top'], model: stoneWall('z') }),
  item({ id: 'stone-wall-corner', name: 'Stone wall corner', category: 'village', tags: ['wall', 'stone', 'corner'], views: ['top'], model: stoneWall('corner') }),
  item({ id: 'stone-wall-gate', name: 'Stone gateway', category: 'village', tags: ['wall', 'stone', 'gate', 'entrance'], collide: { top: { shape: 'box', size: [0.3, 0.35], offset: [-0.4, 0.17] } }, model: stoneWall('x', true) }),
  // Props.
  item({ id: 'well', name: 'Well', category: 'village', tags: ['well', 'water', 'village', 'square', 'stone'], model: () => {
    const zc = -0.85
    return [
      cyl([0, 0, zc], 0.72, 0.8, { mat: 'stone', part: 'ring', pattern: (p, n) => (n[1] > 0.9 ? (Math.hypot(p[0], p[2]) < 0.52 ? { mat: 'water-deep', light: -0.25 } : { mat: 'stone-dark' }) : stones({ size: 0.22, seed: 30 })(p, n, p)) }),
      box([-0.66, 0.8, zc], [0.12, 1.25, 0.12], { mat: 'wood', part: 'post-l' }),
      box([0.66, 0.8, zc], [0.12, 1.25, 0.12], { mat: 'wood', part: 'post-r' }),
      pole([-0.72, 1.7, zc], [0.72, 1.7, zc], 0.05, { mat: 'wood', part: 'axle' }),
      roof([0, 1.95, zc], [1.8, 0.65, 1.3], { mat: 'roof-red', part: 'roof', pattern: roofRows('shingle', 2) }),
      pole([0, 1.68, zc], [0, 1.05, zc], 0.012, { mat: 'rope', part: 'rope', thin: true }),
      cyl([0, 0.82, zc], 0.13, 0.2, { r1: 0.15, mat: 'wood', part: 'bucket', pattern: bands('iron', [0.15], 0.04) }),
    ]
  } }),
  item({ id: 'market-stall', name: 'Market stall', category: 'village', tags: ['market', 'stall', 'shop', 'square', 'trade'], model: () => {
    const zc = -0.9
    const out: Shape[] = []
    for (const [x, z] of [[-1, 0.5], [1, 0.5], [-1, -0.5], [1, -0.5]] as const) out.push(box([x, 0, zc + z], [0.1, 2.1, 0.1], { mat: 'wood', part: `pole${x}${z}` }))
    out.push(box([0, 0.75, zc + 0.15], [2.1, 0.12, 0.85], { mat: 'plank', part: 'counter', pattern: planks('z', 0.2) }))
    out.push(box([0, 0, zc + 0.5], [2.1, 0.75, 0.08], { mat: 'plank', part: 'front', pattern: planks('x', 0.2) }))
    out.push(slab([0, 2.15, zc], [2.4, 0.06, 1.5], [14, 0, 0], 'cloth-red', 'canopy', (p) => (Math.floor((p[0] + 10) / 0.4) % 2 ? { mat: 'cloth-white' } : null)))
    const goods = ['apple', 'carrot', 'cabbage', 'bread', 'cheese']
    for (let i = 0; i < 5; i++) {
      const x = -0.8 + i * 0.4
      out.push(box([x, 0.87, zc + 0.2], [0.34, 0.1, 0.34], { mat: 'plank-dark', part: `tray${i}` }))
      for (let k = 0; k < 3; k++) out.push(ball([x - 0.08 + k * 0.08, 1.0, zc + 0.2 + (k % 2) * 0.06], 0.07, { mat: goods[i]!, part: `good${i}`, noShadow: true }))
    }
    return out
  } }),
  item({ id: 'signpost', name: 'Signpost', category: 'village', tags: ['sign', 'signpost', 'road', 'path', 'directions'], model: () => [
    box([0, 0, -0.15], [0.12, 1.7, 0.12], { mat: 'wood', part: 'post' }),
    hull([0.3, 1.35, -0.08], [{ n: [1, 0.6, 0], d: 0.36 }, { n: [1, -0.6, 0], d: 0.36 }, { n: [-1, 0, 0], d: 0.35 }, { n: [0, 1, 0], d: 0.13 }, { n: [0, -1, 0], d: 0.13 }, { n: [0, 0, 1], d: 0.03 }, { n: [0, 0, -1], d: 0.03 }], 0.6, { mat: 'plank', part: 'arrow1', pattern: planks('y', 0.13) }),
    hull([-0.28, 1.05, -0.08], [{ n: [-1, 0.6, 0], d: 0.34 }, { n: [-1, -0.6, 0], d: 0.34 }, { n: [1, 0, 0], d: 0.33 }, { n: [0, 1, 0], d: 0.12 }, { n: [0, -1, 0], d: 0.12 }, { n: [0, 0, 1], d: 0.03 }, { n: [0, 0, -1], d: 0.03 }], 0.6, { mat: 'plank', part: 'arrow2', pattern: planks('y', 0.12) }),
  ] }),
  item({ id: 'notice-board', name: 'Notice board', category: 'village', tags: ['sign', 'board', 'quest', 'notice', 'square'], model: () => [
    box([-0.6, 0, -0.15], [0.12, 1.9, 0.12], { mat: 'wood', part: 'post-l' }),
    box([0.6, 0, -0.15], [0.12, 1.9, 0.12], { mat: 'wood', part: 'post-r' }),
    box([0, 0.8, -0.1], [1.3, 0.9, 0.08], { mat: 'plank', part: 'board', pattern: (p) => ((Math.abs(p[0] + 0.3) < 0.18 && Math.abs(p[1] - 0.5) < 0.22) || (Math.abs(p[0] - 0.25) < 0.2 && Math.abs(p[1] - 0.4) < 0.25) ? { mat: 'paper' } : planks('y', 0.18)(p, [0, 0, 1], p)) }),
    roof([0, 1.75, -0.12], [1.5, 0.3, 0.4], { mat: 'roof-red', part: 'roof' }),
  ] }),
  item({ id: 'lamp-post', name: 'Lamp post', category: 'village', tags: ['lamp', 'light', 'street', 'post', 'night'], light: { color: '#ffcf7a', intensity: 2.2, range: 6, height: 2.3 }, collide: { top: { shape: 'circle', size: [0.24, 0.24], offset: [0, 0.08] } }, model: () => [
    cyl([0, 0, -0.15], 0.14, 0.25, { mat: 'iron', part: 'foot' }),
    cyl([0, 0.25, -0.15], 0.05, 2.0, { mat: 'iron', part: 'pole' }),
    box([0, 2.2, -0.15], [0.32, 0.36, 0.32], { mat: 'glow', part: 'lamp', noShadow: true, pattern: (p) => (Math.abs(Math.abs(p[0]) - 0.16) < 0.025 || Math.abs(Math.abs(p[2]) - 0.16) < 0.025 || p[1] < 0.03 ? { mat: 'iron' } : null) }),
    cone([0, 2.56, -0.15], 0.26, 0.2, { mat: 'iron', part: 'hat' }),
  ] }),
  item({ id: 'cart', name: 'Cart', category: 'village', tags: ['cart', 'wagon', 'farm', 'market', 'wheel'], model: () => {
    const zc = -0.75
    const wheel = (x: number, z: number) => cyl([x, 0.42, z], 0.42, 0.08, { mat: 'wood', part: `wheel${z}`, rot: [90, 0, 0], pattern: (p, n) => (Math.abs(n[1]) > 0.9 ? (Math.hypot(p[0], p[2]) > 0.33 || Math.abs(p[0]) < 0.04 || Math.abs(p[2]) < 0.04 ? { mat: 'plank-dark' } : { mat: 'wood', light: -0.3 }) : null) })
    return [
      box([0, 0.5, zc], [1.8, 0.12, 1.0], { mat: 'plank', part: 'bed', pattern: planks('x', 0.2) }),
      box([0, 0.62, zc + 0.48], [1.8, 0.4, 0.06], { mat: 'plank', part: 'side-f', pattern: planks('y', 0.2) }),
      box([0, 0.62, zc - 0.48], [1.8, 0.4, 0.06], { mat: 'plank', part: 'side-b', pattern: planks('y', 0.2) }),
      box([-0.88, 0.62, zc], [0.06, 0.4, 1.0], { mat: 'plank', part: 'side-l' }),
      pole([0.9, 0.55, zc + 0.3], [1.9, 0.3, zc + 0.3], 0.04, { mat: 'wood', part: 'shaft' }),
      pole([0.9, 0.55, zc - 0.3], [1.9, 0.3, zc - 0.3], 0.04, { mat: 'wood', part: 'shaft2' }),
      wheel(-0.3, zc + 0.56),
      wheel(-0.3, zc - 0.56),
      ball([-0.3, 0.75, zc], [0.3, 0.2, 0.3], { mat: 'wheat', part: 'load', pattern: thatch({ row: 0.1 }) }),
      ball([0.35, 0.72, zc + 0.1], [0.25, 0.2, 0.25], { mat: 'cloth-brown', part: 'sack' }),
    ]
  } }),
  item({ id: 'bench', name: 'Bench', category: 'village', tags: ['bench', 'seat', 'park', 'square'], model: () => [
    box([0, 0.42, -0.3], [1.5, 0.08, 0.4], { mat: 'plank', part: 'seat', pattern: planks('z', 0.13) }),
    box([0, 0.5, -0.5], [1.5, 0.5, 0.06], { mat: 'plank', part: 'back', pattern: planks('y', 0.12), rot: [-12, 0, 0] }),
    box([-0.7, 0.42, -0.52], [0.07, 0.62, 0.07], { mat: 'iron', part: 'back-l' }),
    box([0.7, 0.42, -0.52], [0.07, 0.62, 0.07], { mat: 'iron', part: 'back-r' }),
    box([-0.62, 0, -0.3], [0.08, 0.42, 0.36], { mat: 'iron', part: 'leg-l' }),
    box([0.62, 0, -0.3], [0.08, 0.42, 0.36], { mat: 'iron', part: 'leg-r' }),
  ] }),
  item({ id: 'barrel', name: 'Barrel', category: 'village', tags: ['barrel', 'container', 'wood', 'storage', 'breakable'], model: barrel() }),
  item({ id: 'barrel-water', name: 'Water barrel', category: 'village', tags: ['barrel', 'water', 'container', 'open'], model: barrel(true, 'water') }),
  item({ id: 'barrels', name: 'Barrels', category: 'village', tags: ['barrel', 'group', 'storage', 'tavern'], model: () => [...barrel()().map((s) => ({ ...s, p: [s.p[0] - 0.42, s.p[1], s.p[2] - 0.3] as Vec3, bc: [s.bc[0] - 0.42, s.bc[1], s.bc[2] - 0.3] as Vec3, part: 'b1' })), ...barrel()().map((s) => ({ ...s, p: [s.p[0] + 0.4, s.p[1], s.p[2]] as Vec3, bc: [s.bc[0] + 0.4, s.bc[1], s.bc[2]] as Vec3, part: 'b2' }))] }),
  item({ id: 'crate', name: 'Crate', category: 'village', tags: ['crate', 'box', 'container', 'wood', 'storage', 'breakable'], model: crate() }),
  item({ id: 'crate-small', name: 'Small crate', category: 'village', tags: ['crate', 'box', 'small', 'breakable'], model: crate(0.55, 2) }),
  item({ id: 'crates', name: 'Stacked crates', category: 'village', tags: ['crate', 'stack', 'storage', 'dock'], model: () => [
    ...crate()().map((s) => ({ ...s, p: [s.p[0] - 0.45, 0, s.p[2]] as Vec3, bc: [s.bc[0] - 0.45, s.bc[1], s.bc[2]] as Vec3, part: 'c1' })),
    ...crate(0.8, 3)().map((s) => ({ ...s, p: [s.p[0] + 0.45, 0, s.p[2] - 0.1] as Vec3, bc: [s.bc[0] + 0.45, s.bc[1], s.bc[2] - 0.1] as Vec3, part: 'c2' })),
    ...crate(0.7, 4)().map((s) => ({ ...s, p: [s.p[0] - 0.3, 0.85, s.p[2] - 0.05] as Vec3, bc: [s.bc[0] - 0.3, s.bc[1] + 0.85, s.bc[2] - 0.05] as Vec3, part: 'c3' })),
  ] }),
  item({ id: 'sacks', name: 'Sacks', category: 'village', tags: ['sack', 'bag', 'grain', 'farm', 'storage'], model: () => {
    const sack = (x: number, z: number, part: string, tilt: number): Shape[] => [
      ball([x, 0.32, z], [0.3, 0.36, 0.26], { mat: 'cloth-white', part, rot: [0, 0, tilt], cut: [{ n: [0, -1, 0], d: 0.3 }], pattern: speckle(0.05, 12) }),
      cyl([x, 0.62, z], 0.08, 0.14, { r1: 0.12, mat: 'cloth-white', part, rot: [0, 0, tilt] }),
      cyl([x, 0.62, z], 0.085, 0.03, { mat: 'rope', part }),
    ]
    return [...sack(-0.3, -0.45, 's1', -6), ...sack(0.3, -0.4, 's2', 8), ...sack(0, -0.2, 's3', 2)]
  } }),
  item({ id: 'haystack', name: 'Haystack', category: 'village', tags: ['hay', 'farm', 'straw', 'barn'], model: () => [ball([0, 0.1, -0.85], [1.0, 1.2, 0.85], { mat: 'wheat', part: 'hay', cut: [{ n: [0, -1, 0], d: 0.1 }], pattern: combine(thatch({ row: 0.22, seed: 40 }), speckle(0.08, 14, 41)) })] }),
  item({ id: 'hay-bale', name: 'Hay bale', category: 'village', tags: ['hay', 'farm', 'bale', 'straw'], model: () => [box([0, 0, -0.45], [1.1, 0.6, 0.75], { mat: 'wheat', part: 'bale', pattern: combine(bands('rope', [0.3], 0.05), thatch({ row: 0.12 })) })] }),
  item({ id: 'woodpile', name: 'Woodpile', category: 'village', tags: ['wood', 'logs', 'firewood', 'farm'], model: () => {
    const out: Shape[] = []
    for (let row = 0; row < 3; row++) for (let i = 0; i < 4 - row; i++) {
      const x = -0.45 + i * 0.3 + row * 0.15
      out.push(cyl([x, 0.13 + row * 0.25, -0.05], 0.13, 0.8, { mat: 'log', part: `log${row}${i}`, rot: [-90, 0, 0], pattern: (p, n) => (Math.abs(n[1]) > 0.9 ? { mat: 'plank', light: Math.hypot(p[0], p[2]) < 0.05 ? -0.2 : 0.05 } : null) }))
    }
    return out
  } }),
  // Bridge pieces: decks over water, railings.
  item({ id: 'bridge', name: 'Bridge', category: 'village', tags: ['bridge', 'water', 'river', 'wood', 'path'], flat: true, collide: 'none', description: 'One tile of wooden bridge deck running left-right; walkable.', model: () => [box([0, 0, -TILE_Z / 2], [1.0, 0.18, TILE_Z * 1.2], { mat: 'plank', part: 'deck', pattern: planks('x', 0.25, { seed: 50 }) })] }),
  item({ id: 'bridge-vertical', name: 'Bridge (up-down)', category: 'village', tags: ['bridge', 'water', 'river', 'wood'], views: ['top'], flat: true, collide: 'none', model: () => [box([0, 0, -TILE_Z / 2], [1.2, 0.18, TILE_Z], { mat: 'plank', part: 'deck', pattern: planks('z', 0.25, { seed: 51 }) })] }),
  item({ id: 'bridge-rail', name: 'Bridge railing', category: 'village', tags: ['bridge', 'rail', 'railing', 'wood'], model: () => [
    box([-0.45, 0, -0.1], [0.12, 0.9, 0.12], { mat: 'wood', part: 'p1' }),
    box([0.45, 0, -0.1], [0.12, 0.9, 0.12], { mat: 'wood', part: 'p2' }),
    pole([-0.5, 0.82, -0.1], [0.5, 0.82, -0.1], 0.06, { mat: 'plank', part: 'rail' }),
  ] }),
]

export const VILLAGE: KitItemDef[] = VILLAGE_ITEMS
