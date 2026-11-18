/**
 * Side-view starting maps (platformer levels): hills, cave run, castle and
 * floating islands, and the rules every one of them keeps:
 *
 * - The ground has a walkable rhythm: flat runs, gentle 45 degree ramps,
 *   drops, and now and then a ledge to jump or a pit, never a wall every few
 *   meters (`rough` sets how often, 0 gentle .. 1 rough).
 * - Trees and plants stand on flat solid ground inside the map, never over a
 *   slope, a cliff edge, a platform, water or the map's end.
 * - Marked places that stand (start, exit, chests, enemies, props) rest on
 *   flat ground, off trees, slopes, ladders, water and hazards; pickups hang
 *   in the open.
 * - Everything marked is reachable from the start with the default hero's
 *   single jump (reach.ts): what isn't is moved to the nearest spot that is.
 * - Walls at both ends (`edges`), so the player can't run off the map.
 */
import type { Place, TilemapDoc } from './format'
import type { TilemapData } from './data'
import { fbm2, noise2 } from './ops'
import { analyzeReach, findTapPits, isFlatGround, isStandCell, sideGridOf, STANDING_PLACES, type ReachResult, type SideGrid } from './reach'

/** The side-view generator's knobs. */
export interface SideKnobs {
  /** 0 gentle (long runs and ramps) .. 1 rough (more ledges, pits and jumps). */
  rough: number
  /** Walls at the map's left and right ends. */
  edges: boolean
}

export const DEFAULT_SIDE_KNOBS: SideKnobs = { rough: 0.5, edges: true }

/** What the side-view generators use of the generator's painter. */
export interface SidePainter {
  readonly doc: TilemapDoc
  readonly data: TilemapData
  readonly W: number
  readonly H: number
  readonly seed: number
  readonly r: () => number
  readonly places: Place[]
  get(layer: string, x: number, y: number): string
  set(layer: string, x: number, y: number, id: string | null): void
  fill(layer: string, id: string | null, test?: (x: number, y: number) => boolean, x0?: number, y0?: number, x1?: number, y1?: number): void
  rect(layer: string, id: string | null, x: number, y: number, w: number, h: number): void
  disc(layer: string, id: string | null, cx: number, cy: number, r: number, rough?: number, only?: (x: number, y: number) => boolean): void
  place(kind: Place['kind'], x: number, y: number, extra?: Partial<Place>): Place
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

// --- ground ------------------------------------------------------------------------------------

/**
 * Side view: solid below `surface[x]` (row of the top solid cell), `deep`
 * further down. With `smooth`, the deep layer starts below a line that
 * follows the surface loosely (a smoothed copy), so its edge rolls instead of
 * copying every step of the surface.
 */
export function sideGround(g: SidePainter, surface: readonly number[], id: string, deep = 'stone', depth = 6, smooth = false): void {
  const W = g.W
  for (let x = 0; x < W; x++) {
    const s = surface[x]!
    if (s >= g.H) continue
    if (!smooth) {
      for (let y = Math.max(0, s); y < g.H; y++) g.set('ground', x, y, y - s > depth + Math.floor(noise2(x * 0.3, y * 0.3, g.seed) * 3) ? deep : id)
      continue
    }
    let sum = 0
    let n = 0
    for (let k = -6; k <= 6; k++) {
      const v = surface[clamp(x + k, 0, W - 1)]!
      if (v < g.H) {
        sum += v
        n++
      }
    }
    const line = Math.max(s + 3, Math.round((n ? sum / n : s) + depth + (fbm2(x / 9, 2.5, g.seed + 9, 2) - 0.5) * 3))
    for (let y = Math.max(0, s); y < g.H; y++) g.set('ground', x, y, y - s > depth + Math.floor(noise2(x * 0.3, y * 0.3, g.seed) * 3) && y > line ? deep : id)
  }
}

/** Slopes where the surface steps by one: the cell above the lower side gets a ramp (not where `noSlope` says the step is a hop). */
export function addSlopes(g: SidePainter, surface: readonly number[], right: string, left: string, noSlope?: Uint8Array): void {
  for (let x = 1; x < g.W - 1; x++) {
    if (noSlope?.[x]) continue
    const s = surface[x]!
    if (surface[x + 1] === s - 1 && surface[x - 1]! >= s) g.set('ground', x, s - 1, right)
    if (surface[x - 1] === s - 1 && surface[x + 1]! >= s) g.set('ground', x, s - 1, left)
  }
}

interface Walk {
  /** Row of the top solid cell per column. */
  surface: number[]
  /** The walking level per column (over a pit: its rim). */
  rim: number[]
  /** Columns whose one-row step is a hop (no ramp). */
  noSlope: Uint8Array
  pits: { x: number; w: number }[]
}

/**
 * The ground line of a platformer level: a flat start, then runs joined by
 * ramps (most), drops, small hops and now and then a ledge to jump (two rows,
 * three on rough maps) or a pit; it follows a slow rolling height so the
 * level climbs and falls. Ends flat (where the exit goes).
 */
function walkSurface(g: SidePainter, k: SideKnobs, o: { min: number; max: number; base: number; amp: number; pit: 'pool' | 'hazard' | null }): Walk {
  const W = g.W
  const rough = clamp(k.rough, 0, 1)
  const surface = new Array<number>(W).fill(0)
  const rim = new Array<number>(W).fill(0)
  const noSlope = new Uint8Array(W)
  const pits: Walk['pits'] = []
  // fbm keeps near its middle: stretched so the level really climbs and falls by about ±amp.
  const target = (x: number) => clamp(Math.round(o.base - clamp((fbm2(x / 30, 0.5, g.seed, 3) - 0.5) * 3.4, -1, 1) * o.amp), o.min, o.max)
  let h = target(0)
  let x = 0
  const put = (n: number, y: number, r = y) => {
    for (let i = 0; i < n && x < W; i++, x++) {
      surface[x] = y
      rim[x] = r
    }
  }
  const startFlat = Math.min(Math.max(6, W >> 3), 12)
  const endFlat = Math.min(Math.max(5, W >> 3), 10)
  put(startFlat, h)
  while (x < W - endFlat) {
    const room = W - endFlat - x
    const want = target(x + 4)
    const pitDepthOk = o.pit === 'pool' ? h + 2 <= g.H - 3 : h <= g.H - 6
    if (o.pit && pitDepthOk && room > 12 && x > startFlat + 4 && g.r() < 0.03 + rough * 0.1) {
      // A pit with flat ground on both sides: a pool to wade through, or a gap over a hazard (bridged).
      const w = 3 + (g.r() < 0.3 + rough * 0.4 ? 1 : 0)
      put(2, h)
      pits.push({ x, w })
      if (o.pit === 'pool') {
        // Stepped sides (one row in, two in the middle): a short hop gets out of it from standing,
        // so falling in is a splash, not a trap (findTapPits).
        for (let i = 0; i < w; i++) {
          noSlope[x] = 1
          put(1, i === 0 || i === w - 1 ? h + 1 : h + 2, h)
        }
      } else put(w, g.H - 2, h)
      put(3, h)
      continue
    }
    if (want !== h && room > 4) {
      const dir = want < h ? -1 : 1
      const diff = Math.abs(want - h)
      const kind = g.r()
      // Sheer one-row steps (a hop up, a bump down) read as stop-start bumps, worst walking back: on
      // gentle and default maps most become ramps; rough maps keep them.
      const sheerStep = () => g.r() < rough * rough
      if (kind < 0.95 - rough * 0.45) {
        // A ramp: one row per column (drawn as slopes).
        const n = Math.min(diff, 1 + Math.floor(g.r() * 3), room - 2)
        for (let i = 0; i < n; i++) put(1, (h += dir))
      } else if (dir > 0 && kind >= 0.9) {
        // A ramp after all (going down, a ledge up would only make another cliff to drop off).
        put(1, (h += 1))
      } else if (dir > 0) {
        // A drop: a cliff of one row (two on default maps, three on rough ones), or a ramp.
        const n = Math.min(diff, 1 + Math.floor(g.r() * (1 + rough * 2)))
        if (n === 1 && !sheerStep()) put(1, (h += 1))
        else {
          if (n === 1) noSlope[x] = 1
          put(1, (h += n))
        }
      } else if (kind < 0.97 - rough * 0.2) {
        // A small hop up (one row, no ramp), or a ramp.
        if (sheerStep()) noSlope[x - 1] = 1
        put(1, (h -= 1))
      } else {
        // A ledge to jump: two rows up, three on rough maps.
        const n = Math.min(diff + 1, rough > 0.75 && g.r() < (rough - 0.75) * 2 ? 3 : 2)
        put(1, (h = clamp(h - n, o.min, o.max)))
      }
    }
    // A run of flat ground: long on gentle maps, shorter on rough ones.
    put(3 + Math.floor(g.r() * (10 - rough * 5)), h)
  }
  while (x < W) put(1, h)
  return { surface, rim, noSlope, pits }
}

/** Is the ground flat for `n` columns from x (same surface, no pit)? */
function flatRun(w: Walk, x: number, n: number): boolean {
  if (x < 1 || x + n >= w.surface.length) return false
  for (let i = -1; i <= n; i++) if (w.surface[x + i] !== w.surface[x] || w.rim[x + i] !== w.surface[x]) return false
  return true
}

/**
 * One-way platforms over flat runs, two or three rows above the ground
 * (reachable with one jump), sometimes a second one higher and to the side,
 * sometimes a ladder; a coin on each.
 */
function platforms(g: SidePainter, k: SideKnobs, w: Walk, from: number): void {
  const { W } = g
  for (let x = from; x < W - 14; ) {
    if (!flatRun(w, x, 6)) {
      x++
      continue
    }
    const s = w.surface[x]!
    const rise = g.r() < 0.55 ? 2 : 3
    const p = s - rise
    const len = 3 + Math.floor(g.r() * 3)
    if (p < 6) {
      x += 4
      continue
    }
    for (let i = 0; i < len; i++) g.set('ground', x + 1 + i, p, 'platform')
    g.place('item', x + 1 + (len >> 1), p - 1, { tags: ['coin'] })
    if (g.r() < 0.35 + k.rough * 0.2 && p - 3 > 4) {
      // A second step up, to the side: a small reward for the climb.
      const x2 = x + 1 + len + 1 + Math.floor(g.r() * 2)
      const p2 = p - 3 + (g.r() < 0.5 ? 1 : 0)
      if (x2 + 3 < W - 6) {
        for (let i = 0; i < 3; i++) g.set('ground', x2 + i, p2, 'platform')
        g.place('item', x2 + 1, p2 - 1, { tags: ['coin'] })
        g.place('item', x2 + 1, p2 - 2, { tags: ['coin'] })
      }
    } else if (rise === 3 && g.r() < 0.35) {
      // A ladder up to it.
      for (let yy = p; yy < s; yy++) g.set('details', x, yy, 'ladder')
    }
    x += 15 + Math.floor(g.r() * 12)
  }
}

// --- the starts --------------------------------------------------------------------------------

export function sideHills(g: SidePainter, k: SideKnobs): void {
  const { W, H } = g
  const max = H - Math.max(4, Math.round(H * 0.16))
  const min = Math.min(max, Math.max(7, Math.round(H * 0.36)))
  const walk = walkSurface(g, k, { min, max, base: Math.round(H * 0.66), amp: H * 0.2, pit: 'pool' })
  const surface = walk.surface
  // Pools: one level water line per pit, at the lower rim's top, down to each column's own floor.
  for (const p of walk.pits) {
    const top = Math.max(surface[Math.max(0, p.x - 1)]!, surface[Math.min(W - 1, p.x + p.w)]!)
    for (let x = p.x; x < p.x + p.w; x++) for (let y = top; y < surface[x]!; y++) g.set('details', x, y, 'side-water')
  }
  sideGround(g, surface, 'earth', 'cave', 5, true)
  addSlopes(g, surface, 'earth-slope', 'earth-slope-left', walk.noSlope)
  platforms(g, k, walk, 12)
  // Coins in an arc over each pool, where a jump across passes.
  for (const p of walk.pits) {
    const h = walk.rim[p.x]!
    g.place('item', p.x, h - 2, { tags: ['coin'] })
    g.place('item', p.x + (p.w >> 1), h - 3, { tags: ['coin'] })
    g.place('item', p.x + p.w - 1, h - 2, { tags: ['coin'] })
  }
  // Plants on top (the finishing pass keeps only those that stand on flat ground).
  for (let x = 0; x < W; x++) {
    const y = surface[x]! - 1
    if (y < 1 || g.get('ground', x, y) || g.get('details', x, y)) continue
    const n = g.r()
    if (n < 0.08) g.set('details', x, y, 'side-tree')
    else if (n < 0.14) g.set('details', x, y, 'side-bush')
    else if (n < 0.4) g.set('details', x, y, 'grass-tufts')
    else if (n < 0.48) g.set('details', x, y, 'side-flowers')
    else if (n < 0.52) g.set('details', x, y, 'side-rocks')
  }
  g.place('player-start', 3, surface[3]! - 1)
  g.place('exit', W - 4, surface[W - 4]! - 1)
  for (let x = 30; x < W - 12; x += 26 + Math.floor(g.r() * 10)) g.place('enemy', x, surface[x]! - 1)
  g.place('chest', Math.round(W * 0.55), surface[Math.round(W * 0.55)]! - 1)
}

export function sideCaveRun(g: SidePainter, k: SideKnobs): void {
  const { W, H } = g
  g.fill('back', 'cave-back')
  const max = H - Math.max(5, Math.round(H * 0.12))
  const min = Math.min(max, Math.max(9, Math.round(H * 0.5)))
  const walk = walkSurface(g, k, { min, max, base: Math.round(H * 0.7), amp: H * 0.12, pit: 'hazard' })
  const floor = walk.surface
  const rim = walk.rim
  const pit = new Uint8Array(W)
  for (const p of walk.pits) for (let x = p.x; x < p.x + p.w; x++) pit[x] = 1
  // The ceiling: high enough over the walking level for a full jump.
  const ceil: number[] = []
  for (let x = 0; x < W; x++) {
    let low = rim[x]!
    for (let d = -2; d <= 2; d++) low = Math.min(low, rim[clamp(x + d, 0, W - 1)]!)
    ceil.push(clamp(Math.round(H * 0.2 + (fbm2(x / 16, 4.5, g.seed) - 0.5) * H * 0.25), 1, Math.max(1, low - 7)))
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y <= ceil[x]!; y++) g.set('ground', x, y, 'cave')
    for (let y = floor[x]!; y < H; y++) g.set('ground', x, y, 'cave')
  }
  addSlopes(g, floor, 'stone-slope', 'stone-slope-left', walk.noSlope)
  // Pits: spikes or lava at the bottom, a plank bridge over (jump it or cross it).
  walk.pits.forEach((p, i) => {
    g.fill('details', i % 2 ? 'lava' : 'spikes', () => true, p.x, H - 3, p.x + p.w, H - 2)
    for (let x = p.x; x < p.x + p.w; x++) g.set('ground', x, rim[p.x]! - 2, 'platform')
    g.place('item', p.x + (p.w >> 1), rim[p.x]! - 3, { tags: ['coin'] })
  })
  for (let x = 0; x < W; x++) {
    const y = floor[x]! - 1
    if (pit[x] || g.get('ground', x, y) || g.get('details', x, y)) continue
    const n = g.r()
    if (n < 0.06) g.set('details', x, y, 'side-mushrooms')
    else if (n < 0.14) g.set('details', x, y, 'side-rocks')
    if (n > 0.97) g.set('details', x, ceil[x]! + 1, 'vines')
    if (x % 18 === 0 && floor[x]! - 3 > ceil[x]!) g.set('details', x, floor[x]! - 3, 'side-torch')
  }
  // Openings in the cave's back wall: the far caverns (the backdrop layers) show through.
  for (let x = 14 + Math.floor(g.r() * 8); x < W - 6; x += 16 + Math.floor(g.r() * 14)) {
    const mid = (ceil[x]! + rim[x]!) / 2
    g.disc('back', null, x, mid, 2 + g.r() * 2.5, 0.6)
  }
  g.place('player-start', 3, floor[3]! - 1)
  g.place('exit', W - 4, floor[W - 4]! - 1)
  for (let x = 25; x < W - 10; x += 25) g.place('enemy', x, rim[x]! - 1, { tags: [x % 50 ? 'bat' : 'slime'] })
  // Something to see on the first screen: a lit camp spot, then coins leading on.
  g.place('prop', 9, floor[9]! - 1, { tags: ['torch'] })
  g.place('prop', 12, floor[12]! - 1, { tags: ['pot'] })
  for (let x = 15; x < W - 6; x += 9) if (!pit[x]) g.place('item', x, floor[x]! - 2, { tags: ['coin'] })
  g.place('chest', Math.round(W * 0.5), rim[Math.round(W * 0.5)]! - 1)
}

export function sideCastle(g: SidePainter, k: SideKnobs): void {
  const { W, H } = g
  void k
  g.fill('back', 'brick-back', (_, y) => y > 4)
  const floorY = H - 6
  g.rect('ground', 'castle', 0, floorY, W, 6)
  const tower = (x: number) => x % 64 < 3
  const floors: number[] = [floorY]
  // Upper floors with gaps; ladders up through holes in them; one-way steps up through each gap.
  for (let level = 1; level <= 3; level++) {
    const y = floorY - level * 11
    if (y < 4) break
    floors.push(y)
    for (let x = 0; x < W; x++) if ((x + level * 17) % 48 > 9) g.set('ground', x, y, 'bricks')
    for (let x0 = 10 + level * 7; x0 < W - 4; x0 += 48) {
      const x = tower(x0) || tower(x0 - 1) ? x0 + 4 : x0
      if (x >= W - 4) continue
      g.set('ground', x, y, null)
      for (let yy = y; yy < y + 11; yy++) g.set('details', x, yy, 'ladder')
    }
    // Steps up under each gap, two or three rows apart, side to side.
    for (let g0 = (48 - ((level * 17) % 48)) % 48; g0 < W; g0 += 48) {
      if (g0 + 9 >= W - 2 || g0 < 2) continue
      const rows = [y + 8, y + 6, y + 4, y + 2]
      rows.forEach((row, i) => {
        const left = i % 2 === 0
        const sx = left ? g0 + 1 : g0 + 5
        for (let kx = 0; kx < 3; kx++) if (!tower(sx + kx)) g.set('ground', sx + kx, row, 'platform')
      })
      g.place('item', g0 + 6, y + 3, { tags: ['coin'] })
    }
    for (let x = 6 + level * 13; x < W; x += 31) {
      if (g.get('details', x, y + 2) !== 'ladder') g.set('details', x, y + 2, 'side-torch')
      for (let kk = 0; kk < 3; kk++) if (g.get('details', x + 8, y + 1 + kk) !== 'ladder') g.set('details', x + 8, y + 1 + kk, 'chain')
    }
  }
  // Towers, with a doorway on every floor (the first is the castle's left wall).
  for (let x = 0; x < W; x += 64) {
    g.rect('ground', 'castle', x, 2, 3, floorY - 2)
    g.rect('ground', null, x, 2, 1, 1)
    if (x === 0) continue
    for (const f of floors) for (let yy = f - 3; yy < f; yy++) for (let kx = 0; kx < 3; kx++) {
      g.set('ground', x + kx, yy, null)
      g.set('details', x + kx, yy, null)
    }
  }
  g.fill('details', 'spikes', (x) => x % 37 > 32 && !tower(x), 0, floorY - 1, W, floorY)
  // Tall arched windows in the back wall on every floor: the sky and the far hills show through.
  for (let level = 0; level <= 3; level++) {
    const bottom = floorY - level * 11 - 3
    const top = bottom - 4
    if (top < 6) break
    for (let x = 9 + level * 5; x < W - 5; x += 13) {
      if (x % 64 < 4) continue
      for (let yy = top; yy <= bottom; yy++) for (let kk = 0; kk < 3; kk++) if (yy !== top || kk === 1) g.set('back', x + kk, yy, null)
      // A banner between this window and the next, on the ground floor and the first one up.
      if (level < 2 && x + 8 < W - 5) g.place('prop', x + 7, floorY - level * 11 - 1, { tags: ['banner'] })
    }
  }
  g.place('player-start', 5, floorY - 1)
  g.place('exit', W - 4, floorY - 1)
  for (let x = 20; x < W - 10; x += 26) g.place('enemy', x, floorY - 1, { tags: ['skeleton'] })
  g.place('prop', 4, floorY - 1, { tags: ['barrel'] })
  g.place('prop', 13, floorY - 1, { tags: ['crate'] })
  for (let x = 16; x < W - 6; x += 11) g.place('item', x, floorY - 3, { tags: ['coin'] })
  const topFloor = floors[floors.length - 1]!
  g.place('chest', W - 10, topFloor - 1)
}

export function sideFloating(g: SidePainter, k: SideKnobs): void {
  const { W, H } = g
  const minTop = Math.round(H * 0.28)
  const maxTop = Math.round(H * 0.78)
  const end = k.edges ? W - 1 : W - 2
  let x = k.edges ? 1 : 2
  let top = Math.round(H * 0.5)
  let first = true
  for (;;) {
    let w = 8 + Math.floor(g.r() * 12)
    // The last island reaches the end (the exit stands on it).
    const last = x + w + 9 + 8 > end
    if (last) w = Math.max(6, end - x)
    const depth = 3 + Math.floor(g.r() * 4)
    for (let i = 0; i < w && x + i < W; i++) {
      const taper = Math.min(i, w - 1 - i)
      const d = Math.min(depth + 2, 1 + taper + Math.floor(g.r() * 2))
      for (let y = top; y < top + d; y++) g.set('ground', x + i, y, y - top > 2 ? 'stone' : 'earth')
      const n = g.r()
      if (n < 0.1 && i > 1 && i < w - 2) g.set('details', x + i, top - 1, 'side-tree')
      else if (n < 0.45) g.set('details', x + i, top - 1, 'grass-tufts')
      else if (n < 0.55) g.set('details', x + i, top - 1, 'side-flowers')
      if (g.r() < 0.15) g.set('details', x + i, top + d, 'vines')
    }
    if (first) {
      g.place('player-start', x + 2, top - 1)
      first = false
    } else if (!last) g.place(g.r() < 0.3 ? 'chest' : 'enemy', x + (w >> 1), top - 1)
    g.place('item', x + (w >> 1), top - 3, { tags: ['coin'] })
    if (last) {
      g.place('exit', x + w - 3, top - 1)
      break
    }
    // A gap with a plank platform halfway: two rows up from the island, at most two cells of air either side.
    const gap = 5 + Math.floor(g.r() * 4)
    const py = top - 2
    const px = x + w + Math.floor(gap / 2) - 1
    for (let kx = 0; kx < 3; kx++) g.set('ground', px + kx, py, 'platform')
    g.place('item', px + 1, py - 1, { tags: ['coin'] })
    x += w + gap
    // The next island: at most two rows above the platform, or lower (falling is free).
    top = clamp(py - 2 + Math.floor(g.r() * 9), minTop, maxTop)
  }
}

// --- the finishing pass ------------------------------------------------------------------------

const TREES = new Set(['side-tree'])
const BUSHES = new Set(['side-bush'])
const GROUND_DECOR = new Set(['grass-tufts', 'side-flowers', 'side-rocks', 'side-mushrooms'])
const solid = (gr: SideGrid, x: number, y: number) => x >= 0 && y >= 0 && x < gr.width && y < gr.height && gr.solid[y * gr.width + x] === 1
const cellIs = (gr: SideGrid, a: Uint8Array | Int8Array, x: number, y: number) => x >= 0 && y >= 0 && x < gr.width && y < gr.height && a[y * gr.width + x] !== 0
/** Nothing solid, sloped, one-way, climbable, wet or hurting in the cell (and inside the map). */
const clear = (gr: SideGrid, x: number, y: number) => x >= 0 && y >= 0 && x < gr.width && y < gr.height && !solid(gr, x, y) && !cellIs(gr, gr.slope, x, y) && !cellIs(gr, gr.oneWay, x, y) && !cellIs(gr, gr.ladder, x, y) && !cellIs(gr, gr.water, x, y) && !cellIs(gr, gr.hazard, x, y)
/** Flat solid ground right under the cell (not a slope, not a platform). */
const onFlat = (gr: SideGrid, x: number, y: number) => solid(gr, x, y + 1) && !cellIs(gr, gr.slope, x, y + 1)

/**
 * Can a tree (3 x 4 cells, anchored at its trunk's foot) stand here? Flat
 * open ground under its whole width at one level, nothing in its picture,
 * open sky above it (no overhang, platform or cave roof), and for trees no
 * wall right beside the trunk's row (not wedged into a notch in a cliff).
 */
export function sideTreeFits(gr: SideGrid, details: (x: number, y: number) => string, x: number, y: number, w = 3, h = 4): boolean {
  const left = x - Math.floor(w / 2)
  for (let dx = 0; dx < w; dx++) {
    const xx = left + dx
    if (!onFlat(gr, xx, y)) return false
    for (let dy = 0; dy < h; dy++) {
      if (!clear(gr, xx, y - dy)) return false
      const d = details(xx, y - dy)
      if (d && !(xx === x && dy === 0) && !GROUND_DECOR.has(d)) return false
    }
    for (let yy = y - h; yy >= 0; yy--) if (solid(gr, xx, yy) || cellIs(gr, gr.slope, xx, yy) || cellIs(gr, gr.oneWay, xx, yy)) return false
  }
  if (h > 1) for (const xx of [left - 1, left + w]) for (let dy = 0; dy < 2; dy++) if (solid(gr, xx, y - dy) || cellIs(gr, gr.slope, xx, y - dy)) return false
  return true
}

/**
 * Keeps plants where they can stand: trees and bushes need flat solid ground
 * under their whole width, nothing solid, sloped or climbable in their
 * picture, and to be inside the map; small plants need flat solid ground.
 * Removes the rest (a tree that doesn't fit becomes a tuft of grass).
 */
function settleDecor(g: SidePainter, gr: SideGrid): void {
  const details = (x: number, y: number) => g.get('details', x, y)
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
    const d = details(x, y)
    if (!d) continue
    if (TREES.has(d)) {
      // Trees apart (canopies don't pile up) and standing.
      let near = false
      for (let dx = -2; dx <= 2 && !near; dx++) if (dx && TREES.has(details(x + dx, y))) near = true
      if (near || !sideTreeFits(gr, details, x, y)) g.set('details', x, y, onFlat(gr, x, y) && clear(gr, x, y) ? 'grass-tufts' : null)
    } else if (BUSHES.has(d)) {
      if (!sideTreeFits(gr, details, x, y, 2, 1)) g.set('details', x, y, onFlat(gr, x, y) && clear(gr, x, y) ? 'grass-tufts' : null)
    } else if (GROUND_DECOR.has(d)) {
      if (!onFlat(gr, x, y) || !clear(gr, x, y)) g.set('details', x, y, null)
    }
  }
}

/**
 * Plants more trees and bushes, only where they fit, until about one tree per
 * `treeEvery` columns and one bush per `bushEvery` (the strict rules above
 * keep fewer of the first, random ones; a level without trees looks bare).
 */
function replant(g: SidePainter, gr: SideGrid, treeEvery: number, bushEvery: number): void {
  const details = (x: number, y: number) => g.get('details', x, y)
  const tops: [number, number][] = []
  let trees = 0
  let bushes = 0
  for (let x = 1; x < g.W - 1; x++) {
    let y = 0
    while (y < g.H && !solid(gr, x, y) && !cellIs(gr, gr.slope, x, y)) y++
    if (y > 0 && y < g.H) tops.push([x, y - 1])
  }
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
    if (TREES.has(details(x, y))) trees++
    else if (BUSHES.has(details(x, y))) bushes++
  }
  for (let i = tops.length - 1; i > 0; i--) {
    const j = Math.floor(g.r() * (i + 1))
    ;[tops[i], tops[j]] = [tops[j]!, tops[i]!]
  }
  const near = (x: number, y: number, set: Set<string>, rx: number, ry: number) => {
    for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) if (set.has(details(x + dx, y + dy))) return true
    return false
  }
  const wantTrees = Math.round((g.W - 2) / treeEvery)
  const wantBushes = Math.round((g.W - 2) / bushEvery)
  for (const [x, y] of tops) {
    const d = details(x, y)
    if (d && !GROUND_DECOR.has(d)) continue
    if (trees < wantTrees && !near(x, y, TREES, 3, 4) && !near(x, y, BUSHES, 2, 0) && sideTreeFits(gr, details, x, y)) {
      g.set('details', x, y, 'side-tree')
      trees++
    } else if (bushes < wantBushes && !near(x, y, BUSHES, 2, 0) && !near(x, y, TREES, 1, 1) && sideTreeFits(gr, details, x, y, 2, 1)) {
      g.set('details', x, y, 'side-bush')
      bushes++
    }
  }
}

/** Cells covered by the bottom of a tree or bush (where a chest or a door would stand in front of its trunk). */
function plantCells(g: SidePainter): Set<number> {
  const out = new Set<number>()
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
    const d = g.get('details', x, y)
    if (TREES.has(d)) for (let dx = -1; dx <= 1; dx++) for (let dy = 0; dy < 2; dy++) out.add((y - dy) * g.W + x + dx)
    else if (BUSHES.has(d)) for (let dx = -1; dx <= 0; dx++) out.add(y * g.W + x + dx)
  }
  return out
}

/** Walls of the map's main solid at both ends, full height. */
function edgeWalls(g: SidePainter, id: string): void {
  for (const x of [0, g.W - 1]) for (let y = 0; y < g.H; y++) {
    g.set('ground', x, y, id)
    g.set('details', x, y, null)
  }
}

export interface SideFinishReport {
  /** Places moved to a spot that rests on the ground or that the hero can reach. */
  moved: string[]
  /** Places dropped (nowhere reachable nearby). */
  dropped: string[]
  /** Steps of ground added in pits a short hop could not leave (cells). */
  steps: [number, number][]
}

/**
 * The rules every side-view start keeps (see the file's header): edge walls,
 * plants on flat ground, places on the ground and reachable from the start.
 */
export function finishSide(g: SidePainter, k: SideKnobs, wall: string, plants?: { treeEvery: number; bushEvery: number }): SideFinishReport {
  const report: SideFinishReport = { moved: [], dropped: [], steps: [] }
  if (k.edges) edgeWalls(g, wall)
  stepPits(g, wall, report.steps)
  const gr = sideGridOf(g.doc, g.data)
  settleDecor(g, gr)
  if (plants) replant(g, gr, plants.treeEvery, plants.bushEvery)
  const planted = plantCells(g)
  const W = g.W
  const taken = new Set<number>()
  const okStand = (p: Place, x: number, y: number, reach: ReachResult | null) => {
    const i = y * W + x
    if (taken.has(i) || planted.has(i)) return false
    // Starts, exits, doors and props on solid ground; enemies and chests may stand on a platform too.
    if (!isFlatGround(gr, x, y, p.kind === 'enemy' || p.kind === 'chest')) return false
    if (p.kind === 'exit' && (!isFlatGround(gr, x - 1, y) || !isFlatGround(gr, x + 1, y))) return false
    if (reach && !reach.canStand(x, y)) return false
    // Room around the player's spawn: starting inside or against a solid prop pins the hero.
    const spawn = p.kind === 'player-start' ? null : g.places.find((q) => q.kind === 'player-start')
    if (spawn && Math.abs(x - spawn.x) <= 1 && Math.abs(y - spawn.y) <= 2) return false
    if (reach && p.kind === 'enemy' && reach.start && Math.abs(x - reach.start[0]) < 8 && Math.abs(y - reach.start[1]) < 4) return false
    return true
  }
  const okItem = (x: number, y: number, reach: ReachResult | null) => {
    const i = y * W + x
    if (taken.has(i) || !clear(gr, x, y)) return false
    if (TREES.has(g.get('details', x, y)) || planted.has(i)) return false
    if (reach && !reach.canTouch(x, y)) return false
    return true
  }
  /** The nearest cell to (x, y) passing `ok`, searching outward; prefers the same row, then up and down. */
  const nearest = (x: number, y: number, radius: number, ok: (x: number, y: number) => boolean): [number, number] | null => {
    let best: [number, number] | null = null
    let bestD = Infinity
    for (let dx = 0; dx <= radius; dx++) {
      if (dx > bestD) break
      for (const sx of dx ? [x - dx, x + dx] : [x]) {
        if (sx < 0 || sx >= W) continue
        for (let dy = 0; dy <= radius; dy++) {
          const d = dx + dy * 0.75
          if (d >= bestD) break
          for (const sy of dy ? [y - dy, y + dy] : [y]) {
            if (sy < 0 || sy >= g.H || !ok(sx, sy)) continue
            best = [sx, sy]
            bestD = d
            break
          }
        }
      }
    }
    return best
  }
  const single = (p: Place) => !p.w && !p.h && !p.points?.length && (p.kind === 'item' || STANDING_PLACES.has(p.kind))
  const settle = (reach: ReachResult | null, radius: number) => {
    taken.clear()
    const keep: Place[] = []
    // The start first (everything else is measured from it), the exit next (it must exist).
    const order = [...g.places].sort((a, b) => rank(a) - rank(b))
    for (const p of order) {
      if (!single(p)) {
        keep.push(p)
        continue
      }
      const ok = p.kind === 'item' ? (x: number, y: number) => okItem(x, y, reach) : (x: number, y: number) => okStand(p, x, y, reach)
      let spot: [number, number] | null = ok(p.x, p.y) ? [p.x, p.y] : nearest(p.x, p.y, radius, ok)
      if (!spot && p.kind === 'exit' && reach) spot = farthest(reach, (x, y) => ok(x, y))
      if (!spot && (p.kind === 'player-start' || p.kind === 'exit')) spot = nearest(p.x, p.y, Math.max(W, g.H), (x, y) => isStandCell(gr, x, y) && !taken.has(y * W + x))
      if (!spot) {
        report.dropped.push(p.id)
        continue
      }
      if (spot[0] !== p.x || spot[1] !== p.y) {
        if (!report.moved.includes(p.id)) report.moved.push(p.id)
        p.x = spot[0]
        p.y = spot[1]
      }
      taken.add(p.y * W + p.x)
      if (p.kind !== 'item') taken.add((p.y - 1) * W + p.x)
      keep.push(p)
    }
    const sorted = keep.sort((a, b) => g.places.indexOf(a) - g.places.indexOf(b))
    g.places.length = 0
    g.places.push(...sorted)
  }
  // On the ground first; then, from where the start ended up, reachable.
  settle(null, 6)
  const start = g.places.find((p) => p.kind === 'player-start')
  if (start) settle(analyzeReach(gr, [start.x, start.y]), 16)
  return report
}

/**
 * No pit the hero falls into needs a held jump to leave (a player who taps jump would be stuck):
 * each pit a short hop can't leave (findTapPits) gets a step of ground against its wall, the side
 * toward the exit first, until a hop gets out. Hills pools are stepped already; this catches the
 * rest (a drop and a ledge close together, a hand-made start).
 */
function stepPits(g: SidePainter, wall: string, steps: [number, number][]): void {
  const start = g.places.find((p) => p.kind === 'player-start')
  if (!start) return
  const exit = g.places.find((p) => p.kind === 'exit')
  for (let round = 0; round < 8; round++) {
    const gr = sideGridOf(g.doc, g.data)
    const pits = findTapPits(gr, [start.x, start.y], exit ? [exit.x, exit.y] : null)
    if (!pits.length) return
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < gr.width && y < gr.height && gr.solid[y * gr.width + x] === 1
    let stepped = false
    for (const pit of pits) {
      const row = pit.y1
      let at: number | null = null
      const towardExit = !exit || exit.x >= (pit.x0 + pit.x1) / 2 ? [1, -1] : [-1, 1]
      for (const side of towardExit) {
        for (let i = 0; i <= pit.x1 - pit.x0 && at === null; i++) {
          const x = side > 0 ? pit.x1 - i : pit.x0 + i
          if (isStandCell(gr, x, row) && solid(x + side, row) && solid(x, row + 1)) at = x
        }
        if (at !== null) break
      }
      if (at === null) continue
      const floor = g.get('ground', at, row + 1)
      g.set('ground', at, row, floor && !floor.includes('slope') ? floor : wall)
      // What stood or grew on that floor goes (it would be inside the step); water and ladders stay.
      const keep = (id: string) => !id || id === 'side-water' || id === 'lava' || id === 'ladder'
      if (!keep(g.get('details', at, row))) g.set('details', at, row, null)
      else if (g.get('details', at, row) !== 'ladder') g.set('details', at, row, null)
      if (row > 0 && !keep(g.get('details', at, row - 1))) g.set('details', at, row - 1, null)
      steps.push([at, row])
      stepped = true
    }
    if (!stepped) return
  }
}

const rank = (p: Place) => (p.kind === 'player-start' ? 0 : p.kind === 'exit' ? 1 : p.kind === 'chest' ? 2 : 3)

/** The reachable stand cell farthest to the right that passes `ok` (where an exit goes when its own spot can't be reached). */
function farthest(reach: ReachResult, ok: (x: number, y: number) => boolean): [number, number] | null {
  const { width: W, height: H } = reach.grid
  for (let x = W - 1; x >= 0; x--) for (let y = 0; y < H; y++) if (reach.stand[y * W + x] && ok(x, y)) return [x, y]
  return null
}
