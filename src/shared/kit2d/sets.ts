/**
 * Sets: named groups of kit items with rules that dress a map from its
 * marks (see marks.ts): houses on their plots facing the path, fences around
 * yards with a gate toward the door, barrels by doors, lamps along paths,
 * trees thick on the forest side of an edge, a well in the middle of a
 * square... Pure and deterministic for a seed.
 *
 * Every placement is the item's feet (its pivot) in world meters, y up. A
 * map tile is one meter.
 */
import type { DressOptions, Facing, Mark, MarkKind, MarkRect, Placement } from './marks'
import { kit2dItem, itemViews } from './catalog'
import { rng } from './shapes'

export type { DressOptions, Mark, Placement } from './marks'

export interface KitSet {
  id: string
  name: string
  description: string
  /** Mark kinds this set dresses (the first set listing a kind is its default). */
  kinds: MarkKind[]
  /** Kit item ids it uses (for the reference and the picker). */
  items: string[]
}

export const KIT_SETS: readonly KitSet[] = [
  { id: 'village-square', name: 'Village square', description: 'A well in the middle, market stalls, benches and lamp posts around it, barrels and crates by the stalls, flowers.', kinds: ['plaza'], items: ['well', 'market-stall', 'bench', 'lamp-post', 'barrel', 'crates', 'flowers-red', 'notice-board'] },
  { id: 'village-house', name: 'House plot', description: 'A house facing the path, flowers under the windows and supplies at the corner when space allows.', kinds: ['building', 'door'], items: ['farmhouse', 'cottage', 'cottage-thatch', 'house-stone', 'barrel', 'crate', 'sacks', 'flowers-yellow'] },
  { id: 'farmyard', name: 'Farmyard', description: 'A fence around the yard with a gate toward the door, a haystack, hay bales, a cart, sacks and a woodpile; fields get rows of crops.', kinds: ['yard', 'field'], items: ['fence', 'fence-vertical', 'fence-gate', 'haystack', 'hay-bale', 'cart', 'sacks', 'woodpile', 'crop-wheat', 'crop-cabbages', 'crop-pumpkins'] },
  { id: 'forest-edge', name: 'Forest edge', description: 'Trees thick on the forest side of the line (oaks, pines, birches), bushes, rocks and flowers where it opens up.', kinds: ['forest-edge', 'tree'], items: ['oak', 'oak-2', 'oak-3', 'pine', 'pine-2', 'birch', 'bush', 'bush-2', 'rock', 'mossy-rock', 'flowers-yellow', 'mushrooms'] },
  { id: 'clearing', name: 'Clearing', description: 'Tall grass, flowers, a stump, mushrooms and a few rocks inside an open area.', kinds: ['clearing'], items: ['tall-grass', 'flowers-red', 'flowers-blue', 'stump', 'mushrooms', 'rock-2', 'log'] },
  { id: 'roadside', name: 'Roadside', description: 'Lamp posts and a signpost along a path, grass and flowers at its sides.', kinds: ['path'], items: ['lamp-post', 'signpost', 'tall-grass', 'flowers-yellow', 'rock-3'] },
  { id: 'riverbank', name: 'Riverbank', description: 'Reeds, rocks and bushes along water.', kinds: ['water-edge'], items: ['reeds', 'rock', 'rock-2', 'bush-2'] },
  { id: 'dungeon-room', name: 'Dungeon room', description: 'Torches along the back wall, pillars in the corners, pots, barrels and crates against the walls, bones on the floor, a rug.', kinds: ['room'], items: ['torch', 'pillar', 'pot', 'barrel', 'crate', 'bones', 'rug', 'brazier'] },
  { id: 'camp', name: 'Camp', description: 'A campfire in the middle, a tent, log seats, a bedroll, crates and a woodpile around it.', kinds: ['camp'], items: ['campfire', 'tent', 'log-seat', 'bedroll', 'crate', 'woodpile'] },
  { id: 'loot', name: 'Loot and foes', description: 'Single things a map asks for: a chest, an item, an enemy, a prop; in side view the exit, a door that ends the level.', kinds: ['chest', 'item', 'enemy', 'prop', 'exit'], items: ['chest', 'coin', 'slime', 'barrel', 'exit-door'] },
]

export function kitSet(id: string): KitSet | null {
  const key = id.toLowerCase().replace(/\s+/g, '-')
  return KIT_SETS.find((s) => s.id === key) ?? null
}

interface Ctx {
  o: DressOptions
  rand: () => number
  out: Placement[]
  taken: { x: number; y: number; r: number }[]
  mark: number
}

/** Places a kit item if its spot is free; returns whether it was placed. */
function put(c: Ctx, id: string, x: number, y: number, r = 0.5, flipX = false): boolean {
  const def = kit2dItem(id)
  if (!def || !itemViews(def).includes(c.o.view)) return false
  if (c.o.blocked?.(x, y)) return false
  for (const t of c.taken) if ((t.x - x) ** 2 + (t.y - y) ** 2 < (t.r + r) ** 2 * 0.8) return false
  c.taken.push({ x, y, r })
  c.out.push({ source: `2D kit/${id}`, x: round(x), y: round(y), ...(flipX ? { flipX } : {}), mark: c.mark })
  return true
}

const round = (v: number) => Math.round(v * 1000) / 1000

/** Lamp posts light a stretch each: never two within this many meters, whichever rule placed the first. */
const LAMP_SPACING = 8

/** Meters of back wall per torch in a room. */
const TORCH_SPACING = 5

/** A lamp post where one makes sense, unless another already lights this spot. */
function lamp(c: Ctx, x: number, y: number): boolean {
  for (const p of c.out) if (p.source === '2D kit/lamp-post' && Math.hypot(p.x - x, p.y - y) < LAMP_SPACING) return false
  return put(c, 'lamp-post', x, y, 0.4)
}
const pick = <T>(c: Ctx, list: readonly T[]): T => list[Math.floor(c.rand() * list.length)]!
const chance = (c: Ctx, p: number) => c.rand() < p * (c.o.density ?? 0.6) / 0.6

function rectOf(m: Mark): MarkRect | null {
  if (m.rect) return m.rect
  if (m.at) return { x: m.at[0] - 2, y: m.at[1] - 2, w: 4, h: 4 }
  return null
}

/** Points along a polyline every `step` meters, with the unit direction there. */
function along(points: readonly [number, number][], step: number): { x: number; y: number; dx: number; dy: number }[] {
  const out: { x: number; y: number; dx: number; dy: number }[] = []
  let carry = 0
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1]!
    const len = Math.hypot(bx - ax, by - ay)
    if (len < 1e-6) continue
    const dx = (bx - ax) / len
    const dy = (by - ay) / len
    for (let d = carry; d <= len; d += step) out.push({ x: ax + dx * d, y: ay + dy * d, dx, dy })
    carry = (carry - len) % step
    if (carry < 0) carry += step
  }
  if (points.length === 1) out.push({ x: points[0]![0], y: points[0]![1], dx: 1, dy: 0 })
  return out
}

// --- rules per kind ----------------------------------------------------------------------------

// Keep the seeded order stable, but take dimensions from the actual models.
const BUILDINGS = ['cottage', 'cottage-thatch', 'house-stone', 'shop', 'house-brick', 'barn', 'inn', 'tower', 'farmhouse'].map((id) => {
  const def = kit2dItem(id)!
  const [w, d] = def.footprint!
  return { id, w, d, house: def.tags.includes('house') }
})

function building(c: Ctx, m: Mark): void {
  const r = rectOf(m)
  if (!r) return
  const fits = BUILDINGS.filter((b) => b.w <= r.w + 0.01 && b.d <= r.h + 0.01)
  // Generated villages mark homes as "house" and specific landmarks by id.
  // For unmarked plots prefer buildings within a tile of the plot's width.
  const named = m.item && kit2dItem(m.item)
  const nearWidth = fits.filter((b) => b.w >= r.w - 1)
  const pool = m.item === 'house' ? fits.filter((b) => b.house) : nearWidth.length ? nearWidth : fits
  const choice = named
    ? { id: named.id, w: named.footprint?.[0] ?? r.w, d: named.footprint?.[1] ?? r.h }
    : pool.length ? pick(c, pool) : null
  if (!choice) return
  const x = r.x + r.w / 2
  // Houses are drawn with their door toward the bottom of the screen: the plot's front edge.
  const y = r.y
  if (!put(c, choice.id, x, y, Math.min(choice.w, choice.d) / 2)) return
  // Keep tall props beside the corner post, clear of the windows. On tight lots leave just flowers.
  if (chance(c, 0.8)) {
    const farm = choice.id === 'farmhouse' || choice.id === 'barn'
    const prop = pick(c, farm ? ['sacks', 'barrel-water', 'crate', 'sacks'] : ['barrel', 'crate', 'sacks', 'barrels'])
    const radius = prop === 'barrels' ? 0.85 : prop === 'sacks' ? 0.65 : 0.5
    const margin = (r.w - choice.w) / 2
    // Leave at most the width of the timber post in front of the facade.
    const offset = Math.min(radius, margin - radius)
    if (offset >= radius - 0.16) put(c, prop, x + choice.w / 2 + offset, y - 0.4, radius)
  }
  if (chance(c, 0.5)) put(c, pick(c, ['flowers-red', 'flowers-yellow']), x - choice.w / 2 + 0.6, y - 0.3, 0.3)
}

function door(c: Ctx, m: Mark): void {
  if (!m.at) return
  const [x, y] = m.at
  const out = facingVector(m.facing ?? 'down')
  const side = c.rand() < 0.5 ? -1 : 1
  put(c, pick(c, ['barrel', 'crate', 'barrels', 'sacks']), x + side * 1.1 + out[0] * 0.6, y + out[1] * 0.6, 0.45)
  if (chance(c, 0.4)) lamp(c, x - side * 1.2 + out[0] * 0.8, y + out[1] * 0.8)
}

function facingVector(f: Facing): [number, number] {
  return f === 'up' ? [0, 1] : f === 'left' ? [-1, 0] : f === 'right' ? [1, 0] : [0, -1]
}

function plaza(c: Ctx, m: Mark): void {
  const r = rectOf(m)
  if (!r) return
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  put(c, 'well', cx, cy - 0.6, 1)
  // A lamp at the front corners where the square opens to the street (one on a small square), benches facing the well, stalls along the back.
  if (r.w >= 9) for (const fx of [0.1, 0.9]) lamp(c, r.x + r.w * fx, r.y + Math.min(1, r.h * 0.1))
  else lamp(c, r.x + r.w * 0.85, r.y + Math.min(1, r.h * 0.1))
  const stalls = Math.max(1, Math.floor(r.w / 4))
  for (let i = 0; i < stalls; i++) {
    const x = r.x + (r.w * (i + 0.5)) / stalls
    if (put(c, 'market-stall', x, r.y + r.h - 1.6, 1.1)) {
      if (chance(c, 0.6)) put(c, pick(c, ['barrel', 'crates', 'sacks']), x + 1.5, r.y + r.h - 1.4, 0.4)
    }
  }
  if (r.w >= 6) {
    put(c, 'bench', cx - 2.4, cy - 0.4, 0.7)
    put(c, 'bench', cx + 2.4, cy - 0.4, 0.7)
  }
  if (chance(c, 0.5)) put(c, 'notice-board', r.x + 1.2, cy + 0.6, 0.6)
  for (let i = 0; i < 4; i++) if (chance(c, 0.5)) put(c, pick(c, ['flowers-red', 'flowers-yellow', 'flowers-blue']), r.x + c.rand() * r.w, r.y + c.rand() * r.h, 0.35)
}

function yard(c: Ctx, m: Mark): void {
  const r = rectOf(m)
  if (!r) return
  const w = Math.max(2, Math.round(r.w))
  const h = Math.max(2, Math.round(r.h))
  // The gate faces the door (facing), by default the bottom edge's middle.
  const facing = m.facing ?? 'down'
  const gateAt = Math.floor(w / 2)
  for (let i = 0; i < w; i++) {
    const x = r.x + i + 0.5
    const bottomGate = facing === 'down' && i === gateAt
    const topGate = facing === 'up' && i === gateAt
    put(c, bottomGate ? 'fence-gate' : 'fence', x, r.y, 0.1)
    put(c, topGate ? 'fence-gate' : 'fence', x, r.y + h - 1, 0.1)
  }
  if (c.o.view === 'top') {
    for (let j = 1; j < h - 1; j++) {
      put(c, 'fence-vertical', r.x + 0.5, r.y + j, 0.1)
      put(c, 'fence-vertical', r.x + w - 0.5, r.y + j, 0.1)
    }
  }
  // Farm things inside, against the back.
  const inside = (fx: number, fy: number): [number, number] => [r.x + 1 + (w - 2) * fx, r.y + 1 + (h - 2.6) * fy]
  const things = ['haystack', 'hay-bale', 'cart', 'sacks', 'woodpile', 'barrel']
  const count = Math.max(2, Math.floor((w * h) / 10))
  for (let i = 0; i < count; i++) {
    const [x, y] = inside(c.rand(), 0.55 + c.rand() * 0.45)
    put(c, things[i % things.length]!, x, y, 0.8)
  }
}

function field(c: Ctx, m: Mark): void {
  const r = rectOf(m)
  if (!r) return
  const crop = m.item && kit2dItem(m.item) ? m.item : pick(c, ['crop-wheat', 'crop-cabbages', 'crop-carrots', 'crop-pumpkins'])
  for (let y = 0; y < Math.floor(r.h); y++) for (let x = 0; x < Math.floor(r.w); x++) put(c, crop, r.x + x + 0.5, r.y + y, 0.05)
}

function forestEdge(c: Ctx, m: Mark): void {
  const pts = m.points ?? (m.at ? [m.at] : [])
  if (!pts.length) return
  const sideSign = (m.side ?? 'left') === 'left' ? 1 : -1
  const trees = ['oak', 'oak-2', 'oak-3', 'pine', 'pine-2', 'birch', 'pine-3']
  for (const p of along(pts, 1.7)) {
    // Normal toward the forest: left of the walking direction is (-dy, dx).
    const nx = -p.dy * sideSign
    const ny = p.dx * sideSign
    for (let row = 0; row < 3; row++) {
      const d = 0.8 + row * 2 + c.rand() * 0.8
      const jitter = (c.rand() - 0.5) * 1.2
      if (row === 0 && !chance(c, 0.85)) continue
      put(c, pick(c, trees), p.x + nx * d + p.dx * jitter, p.y + ny * d + p.dy * jitter, 1.0)
    }
    // The open side: bushes, rocks, flowers.
    if (chance(c, 0.6)) put(c, pick(c, ['bush', 'bush-2', 'berry-bush', 'rock', 'mossy-rock']), p.x - nx * (0.6 + c.rand()), p.y - ny * (0.6 + c.rand()), 0.6)
    if (chance(c, 0.4)) put(c, pick(c, ['flowers-yellow', 'flowers-red', 'mushrooms', 'tall-grass']), p.x - nx * (1.6 + c.rand()), p.y - ny * (1.6 + c.rand()), 0.35)
  }
}

function clearing(c: Ctx, m: Mark): void {
  const r = rectOf(m)
  if (!r) return
  const n = Math.max(3, Math.round((r.w * r.h) / 4))
  const things = ['tall-grass', 'tall-grass', 'flowers-red', 'flowers-blue', 'flowers-yellow', 'mushrooms', 'rock-2', 'stump', 'log']
  for (let i = 0; i < n; i++) if (chance(c, 0.8)) put(c, pick(c, things), r.x + c.rand() * r.w, r.y + c.rand() * r.h, 0.5)
}

function path(c: Ctx, m: Mark): void {
  const pts = m.points ?? []
  if (pts.length < 2) return
  // A signpost where the path starts, then a lamp every dozen meters or so, on alternating sides, and one at each bend.
  const [s0, s1] = [pts[0]!, pts[1]!]
  const l0 = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) || 1
  put(c, 'signpost', s0[0] + ((s1[0] - s0[0]) / l0) * 1.5 - ((s1[1] - s0[1]) / l0) * 1.4, s0[1] + ((s1[1] - s0[1]) / l0) * 1.5 + ((s1[0] - s0[0]) / l0) * 1.4, 0.4)
  let i = 0
  for (const p of along(pts, 12).slice(1)) {
    const side = i++ % 2 ? 1 : -1
    lamp(c, p.x - p.dy * side * 1.4, p.y + p.dx * side * 1.4)
  }
  for (const [bx, by] of pts.slice(1, -1)) lamp(c, bx + 1.3, by + 1.3)
  for (const p of along(pts, 2.2)) if (chance(c, 0.45)) {
    const side = c.rand() < 0.5 ? -1 : 1
    put(c, pick(c, ['tall-grass', 'flowers-yellow', 'flowers-red', 'rock-3']), p.x - p.dy * side * (1.6 + c.rand()), p.y + p.dx * side * (1.6 + c.rand()), 0.35)
  }
}

function waterEdge(c: Ctx, m: Mark): void {
  for (const p of along(m.points ?? [], 1.3)) if (chance(c, 0.7)) put(c, pick(c, ['reeds', 'reeds', 'rock', 'rock-2', 'bush-2']), p.x + (c.rand() - 0.5) * 0.6, p.y + (c.rand() - 0.5) * 0.6, 0.45)
}

function room(c: Ctx, m: Mark): void {
  const r = rectOf(m)
  if (!r) return
  const top = r.y + r.h - 0.6
  const pillars = r.w >= 7 && r.h >= 6
  // Torches on the back wall, evenly between the pillars (never behind one). Few and far apart: each
  // lights its own part of the room, so what stands there casts a shadow the next torch does not fill.
  const inset = pillars ? 2 : 0.5
  const span = r.w - inset * 2
  const torches = Math.max(1, Math.round(span / TORCH_SPACING))
  // Beside an opening in that wall (a corridor), never hanging in it.
  const wall = (x: number) => x >= r.x + inset && x <= r.x + r.w - inset && (!c.o.blocked || (c.o.blocked(x - 0.5, r.y + r.h + 0.5) && c.o.blocked(x + 0.5, r.y + r.h + 0.5)))
  for (let i = 0; i < torches; i++) {
    const middle = r.x + inset + ((i + 0.5) * span) / torches
    const shift = [0, 1, -1, 2, -2, 3, -3].find((d) => wall(middle + d))
    if (shift !== undefined) put(c, 'torch', middle + shift, top + 0.2, 0.3)
  }
  // Pillars inset in the corners of larger rooms.
  if (pillars) for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) put(c, 'pillar', r.x + 1.5 + fx * (r.w - 3), r.y + 1.2 + fy * (r.h - 3), 0.6)
  // Clutter against the walls.
  const clutter = ['pot', 'pot', 'barrel', 'crate', 'crate-small', 'bones']
  for (let i = 0; i < Math.max(3, Math.round(r.w / 2)); i++) {
    const back = c.rand() < 0.6
    const x = r.x + 0.7 + c.rand() * (r.w - 1.4)
    const y = back ? top - 0.5 : r.y + 0.7 + c.rand() * (r.h - 2)
    put(c, pick(c, clutter), back ? x : c.rand() < 0.5 ? r.x + 0.7 : r.x + r.w - 0.7, y, 0.5)
  }
  if (r.w >= 5 && chance(c, 0.6)) put(c, 'rug', r.x + r.w / 2, r.y + r.h / 2 - 1.2, 0.1)
  // Deep rooms: a brazier lights the far half, off the middle so it does not stand in a way through.
  const deep = r.w >= 8 && r.h >= 9
  if (deep) put(c, 'brazier', r.x + r.w / 2 - 2, r.y + r.h * 0.3, 0.5)
  if (chance(c, 0.5) && !deep) put(c, 'brazier', r.x + r.w / 2, r.y + 1, 0.5)
}

function camp(c: Ctx, m: Mark): void {
  const at = m.at ?? (m.rect ? [m.rect.x + m.rect.w / 2, m.rect.y + m.rect.h / 2] : null)
  if (!at) return
  const [x, y] = at
  put(c, 'campfire', x, y, 0.7)
  put(c, 'log-seat', x, y - 1.6, 0.8)
  put(c, 'log-seat', x - 1.8, y + 0.2, 0.8)
  put(c, 'tent', x + 2.6, y + 1.4, 1.3)
  if (chance(c, 0.8)) put(c, 'bedroll', x - 2.2, y + 2.2, 0.6)
  if (chance(c, 0.7)) put(c, pick(c, ['crate', 'woodpile', 'sacks']), x + 1.6, y - 1.2, 0.5)
}

function single(c: Ctx, m: Mark, fallback: string): void {
  if (!m.at) return
  const id = m.item && kit2dItem(m.item) ? m.item : fallback
  put(c, id, m.at[0], m.at[1], 0.4)
}

const RULES: Partial<Record<MarkKind, (c: Ctx, m: Mark) => void>> = {
  building,
  door,
  plaza,
  yard,
  field,
  'forest-edge': forestEdge,
  clearing,
  path,
  'water-edge': waterEdge,
  room,
  camp,
  tree: (c, m) => single(c, m, pick(c, ['oak', 'oak-2', 'pine', 'birch'])),
  chest: (c, m) => single(c, m, 'chest'),
  item: (c, m) => single(c, m, 'coin'),
  enemy: (c, m) => single(c, m, 'slime'),
  prop: (c, m) => single(c, m, 'barrel'),
  // Side view: the level's way out, a door that ends the level (top-down exits are map edges: nothing to stand there).
  exit: (c, m) => {
    if (c.o.view === 'side') single(c, m, 'exit-door')
  },
}

/**
 * Places kit items for the marks: buildings first (they claim their plots),
 * then everything else in the order given. Kinds without a set, and kinds
 * whose set is left out by `options.sets`, are ignored.
 */
export function dressMarks(marks: readonly Mark[], options: DressOptions): Placement[] {
  const c: Ctx = { o: options, rand: rng(options.seed ?? 1), out: [], taken: [], mark: 0 }
  const order = marks.map((m, i) => ({ m, i })).sort((a, b) => (a.m.kind === 'building' ? 0 : 1) - (b.m.kind === 'building' ? 0 : 1) || a.i - b.i)
  const plots = marks.flatMap((m) => m.kind === 'building' && m.rect ? [m.rect] : [])
  for (const { m, i } of order) {
    // A building already dresses its own corners. Its door mark is the cell just
    // outside the front wall, so a second set of supplies would block the walk.
    if (m.kind === 'door' && m.at && m.facing === 'down') {
      const [x, y] = m.at
      if (plots.some((r) => Math.abs(x - r.x - r.w / 2) <= 0.5 && Math.abs(y + 1 - r.y) < 0.001)) continue
    }
    const set = m.set ? kitSet(m.set) : KIT_SETS.find((s) => s.kinds.includes(m.kind)) ?? null
    if (options.sets && set && !options.sets.map((s) => s.toLowerCase().replace(/\s+/g, '-')).includes(set.id)) continue
    const rule = RULES[m.kind]
    if (!rule) continue
    c.mark = i
    rule(c, m)
  }
  return c.out
}
