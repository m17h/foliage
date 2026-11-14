#!/usr/bin/env node
/**
 * Draws the Foliage logo as pixel art and writes every file made from it:
 *
 *   resources/logo/foliage-lockup.svg       tree + wordmark, animated (idle; class "fl-intro" adds the start-up intro)
 *   resources/logo/foliage-lockup-still.svg the same, without animation
 *   resources/logo/foliage-mark.svg         the tree alone, square, animated
 *   resources/logo/foliage-mark-still.svg   the tree alone, still
 *   resources/logo/foliage-mark-{16,24,32}.svg  simplified trees drawn for small sizes
 *   resources/icons/icon-<size>.png, icon.png, icon.ico      app icons (Windows, Linux)
 *   resources/icons/foliage.iconset/                       macOS icon sources (iconutil makes the .icns)
 *   src/renderer/src/shell/logo/art.generated.ts          the SVG markup for the app
 *
 *   node scripts/make-foliage-logo.mjs             write the files above
 *   node scripts/make-foliage-logo.mjs --preview   also write review pages and images to .shots/logo-out/
 *
 * Every pixel comes from the palette below (PALETTE, one character per
 * color). Letters are text grids ("." is transparent) shaded by rule (light
 * from the top left) and given a two-pixel drop edge and a one-pixel outline.
 * The tree is drawn by rule from its geometry (canopy pads, trunk line, limbs;
 * see "the tree"), so the intro can grow each pad in stages and the 24 px mark
 * is the same tree; the 16 px mark is a hand-drawn grid. The SVGs merge runs of same-colored pixels into
 * rectangles, use shape-rendering: crispEdges, and animate only with CSS
 * (whole-pixel steps), so they need no script and work in Chromium and Safari.
 * Everything is deterministic: running the script again gives the same files.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { buildIco } from './make-ico.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PREVIEW = process.argv.includes('--preview')

// --- palette ------------------------------------------------------------------------
// Ramps shift hue as they change value: foliage shadows lean teal, lights lean
// yellow; the stone of the letters is warm in the light and violet in the shade.

const PALETTE = {
  // foliage, dark to light
  1: '#163f31',
  2: '#215a37',
  3: '#327a39',
  4: '#4f9a3b',
  5: '#7fbd42',
  6: '#b5dc5a',
  // bark, dark to light
  a: '#2e1b1e',
  b: '#4a2b25',
  c: '#6c4029',
  e: '#915d31',
  f: '#b47c45',
  // rock, dark to light
  r: '#3c3a4b',
  q: '#67647b',
  p: '#9b99ac',
  P: '#d2d0dc',
  // letter stone: highlight, face, chip, shade, drop edge (light, dark)
  W: '#fffbf2',
  S: '#e3dcd0',
  s: '#cdc5c0',
  d: '#b2a8b3',
  x: '#7c7290',
  X: '#544b66',
  // outlines: tree, letters
  O: '#0f1b18',
  o: '#1b1622',
}

// --- grids ----------------------------------------------------------------------------

/** Parses a text grid: one row per line, leading/trailing whitespace ignored. */
function parse(text) {
  const rows = text
    .split('\n')
    .map((r) => r.trim())
    .filter((r) => r.length > 0)
  const w = Math.max(...rows.map((r) => r.length))
  for (const r of rows) if (r.length !== w) throw new Error(`Ragged grid row (${r.length} != ${w}): ${r}`)
  for (const ch of rows.join('')) if (ch !== '.' && !(ch in PALETTE) && ch !== '#') throw new Error(`Unknown pixel "${ch}"`)
  return { w, h: rows.length, rows }
}

/** A sparse layer of pixels in artwork coordinates. */
class Layer {
  constructor() {
    this.px = new Map()
  }
  set(x, y, ch) {
    this.px.set(`${x},${y}`, { x, y, ch })
  }
  get(x, y) {
    return this.px.get(`${x},${y}`)?.ch
  }
  has(x, y) {
    return this.px.has(`${x},${y}`)
  }
  delete(x, y) {
    this.px.delete(`${x},${y}`)
  }
  *[Symbol.iterator]() {
    yield* this.px.values()
  }
  get size() {
    return this.px.size
  }
  static fromGrid(grid, ox = 0, oy = 0) {
    const l = new Layer()
    grid.rows.forEach((row, y) => [...row].forEach((ch, x) => ch !== '.' && l.set(x + ox, y + oy, ch)))
    return l
  }
  /** Copies this layer's pixels onto another (later wins). */
  drawOnto(target, dx = 0, dy = 0) {
    for (const p of this) target.set(p.x + dx, p.y + dy, p.ch)
    return target
  }
  filter(fn) {
    const l = new Layer()
    for (const p of this) if (fn(p)) l.set(p.x, p.y, p.ch)
    return l
  }
  bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of this) {
      x0 = Math.min(x0, p.x), y0 = Math.min(y0, p.y), x1 = Math.max(x1, p.x), y1 = Math.max(y1, p.y)
    }
    return { x0, y0, x1, y1 }
  }
}

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/** One-pixel outline (4-connected) around the union of the given layers. */
function outline(layers, ch) {
  const out = new Layer()
  const solid = (x, y) => layers.some((l) => l.has(x, y))
  for (const l of layers) for (const p of l) for (const [dx, dy] of N4) {
    const x = p.x + dx, y = p.y + dy
    if (!solid(x, y)) out.set(x, y, ch)
  }
  return out
}

// --- the wordmark -------------------------------------------------------------------
// Cap height 14, stems 4 wide, bars 3 tall, slab serifs 2 tall. "#" is the
// letter face; shading, drop edge and outline are added by rule.

const GLYPHS = {
  F: `
    ############
    ############
    ############
    .####....###
    .####.....##
    .########...
    .########...
    .########...
    .####.......
    .####.......
    .####.......
    .####.......
    #######.....
    #######.....`,
  O: `
    ...########...
    .############.
    ##############
    #####....#####
    ####......####
    ####......####
    ####......####
    ####......####
    ####......####
    ####......####
    #####....#####
    ##############
    .############.
    ...########...`,
  L: `
    #######.....
    #######.....
    .####.......
    .####.......
    .####.......
    .####.......
    .####.......
    .####.......
    .####.......
    .####.....##
    .####....###
    ############
    ############
    ############`,
  I: `
    ########
    ########
    ..####..
    ..####..
    ..####..
    ..####..
    ..####..
    ..####..
    ..####..
    ..####..
    ..####..
    ..####..
    ########
    ########`,
  A: `
    .....######.....
    .....######.....
    ....########....
    ....########....
    ...####..####...
    ...####..####...
    ...####..####...
    ..############..
    ..############..
    ..####....####..
    .####......####.
    .####......####.
    #######..#######
    #######..#######`,
  G: `
    ...########...
    .############.
    ##############
    #####....#####
    ####.......###
    ####..........
    ####...#######
    ####...#######
    ####......####
    ####......####
    #####....#####
    ##############
    .############.
    ...########...`,
  E: `
    ############
    ############
    ############
    .####....###
    .####.....##
    .########...
    .########...
    .########...
    .####.......
    .####.....##
    .####....###
    ############
    ############
    ############`,
}

/** Chips in the stone: [x, y, pattern] in glyph coordinates; pattern rows split by "/". */
const CHIPS = {
  F: [[2, 9, 'ss/.d'], [7, 1, 's']],
  O: [[1, 6, 'ss/.d'], [10, 11, 's/d']],
  L: [[2, 5, 's/d'], [8, 12, 'ss/.d']],
  I: [[3, 7, 'ss/.d']],
  A: [[11, 10, 's/d'], [6, 2, 'ss/.d']],
  G: [[1, 8, 's/d'], [8, 12, 'ss/.d']],
  E: [[5, 1, 'ss/.d'], [2, 9, 's/d']],
}

const CAP = 14
const LETTER_GAP = 2

/** Draws one letter: face shaded by rule, chips, drop edge, outline. Origin = top-left of the face. */
function drawLetter(letter, ox, oy) {
  const g = parse(GLYPHS[letter])
  const face = new Layer()
  const isFace = (x, y) => g.rows[y]?.[x] === '#'
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    if (!isFace(x, y)) continue
    let ch = 'S'
    if (!isFace(x, y + 1)) ch = 'd'
    else if (!isFace(x + 1, y)) ch = 's'
    if (!isFace(x, y - 1) || !isFace(x - 1, y)) ch = 'W'
    face.set(ox + x, oy + y, ch)
  }
  for (const [cx, cy, pattern] of CHIPS[letter] ?? []) {
    pattern.split('/').forEach((row, dy) => [...row].forEach((ch, dx) => {
      if (ch !== '.' && isFace(cx + dx, cy + dy)) face.set(ox + cx + dx, oy + cy + dy, ch)
    }))
  }
  const drop = new Layer()
  for (const p of face) {
    if (!face.has(p.x, p.y + 1)) drop.set(p.x, p.y + 1, 'x')
  }
  for (const p of face) {
    if (!face.has(p.x, p.y + 2) && !drop.has(p.x, p.y + 2)) drop.set(p.x, p.y + 2, 'X')
  }
  const line = outline([face, drop], 'o')
  const all = new Layer()
  line.drawOnto(all)
  drop.drawOnto(all)
  face.drawOnto(all)
  return { all, face, width: g.w }
}

// --- the tree -------------------------------------------------------------------------
// A windswept tree, 32 x 33 art pixels: a trunk that rises in an S from flared
// roots and leans toward the word, curved limbs, and a canopy of flat pads at
// different heights (the largest upper right, a low one reaching left) with
// dark gaps between them. Drawn by rule so the intro can grow each pad in
// stages: a pad is an ellipse with bumps along its top, lit from the top left,
// with a dark underside; a pad in front leaves a 1 px dark gap on the pad
// behind it.

const TREE_W = 32
const TREE_H = 33
const LIGHT = (() => {
  const v = [-0.6, -0.75, 0.5]
  const m = Math.hypot(...v)
  return v.map((a) => a / m)
})()

/**
 * Canopy pads, back to front. e = [cx, cy, rx, ry]; bumps = [cx, cy, r] along
 * the top; anchor = the limb tip the pad grows from in the intro.
 */
const PADS = [
  { id: 'z', dark: true, e: [16.5, 13.4, 4.6, 2.2], bumps: [], anchor: [16, 15] },
  { id: 'a', e: [17, 5.6, 7.4, 3.4], bumps: [[12.8, 3.8, 2.2], [15.8, 2.4, 2.4], [19.2, 2.1, 2.5], [22.4, 3.6, 2.1]], anchor: [16, 10] },
  { id: 'b', e: [26.8, 7.2, 3.5, 2.2], bumps: [[25.8, 5.6, 1.9], [28, 6.2, 1.5]], anchor: [22, 10] },
  { id: 'c', e: [10.6, 10, 7.2, 3], bumps: [[5.6, 8.6, 2], [8.4, 7.4, 2.3], [11.6, 7, 2.4], [14.8, 7.8, 2.2]], anchor: [13, 13] },
  { id: 'd', e: [25, 12.4, 6.6, 2.9], bumps: [[20.4, 10.6, 2.2], [23.4, 9.4, 2.5], [26.8, 9.6, 2.4], [29.6, 11.2, 2], [22.4, 14.6, 1.7]], anchor: [22, 15] },
  { id: 'e', e: [5.6, 16, 5.2, 2.2], bumps: [[2.8, 14.6, 1.8], [5.2, 13.8, 2.1], [8, 14.4, 1.8]], anchor: [7, 18] },
]
const PAD_IDS = PADS.map((p) => p.id)

/** Foliage level for a lighting value. */
const leafLevel = (v) => (v < 0.15 ? '2' : v < 0.42 ? '3' : v < 0.66 ? '4' : v < 0.86 ? '5' : '6')

/** One pad's pixels (tree coordinates), optionally scaled about its anchor (intro stages). */
function renderPad(pad, scale = 1, geo = GEO) {
  const [ax, ay] = pad.anchor
  const sc = ([x, y]) => [ax + (x - ax) * scale, ay + (y - ay) * scale]
  const [ex, ey] = sc(pad.e)
  const rx = pad.e[2] * scale, ry = pad.e[3] * scale
  const bumps = pad.bumps.map(([bx, by, br]) => [...sc([bx, by]), br * scale])
  const light = (nx, ny) => 0.2 + 0.9 * (nx * LIGHT[0] + ny * LIGHT[1] + Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * LIGHT[2])
  const l = new Layer()
  for (let y = 0; y < geo.h; y++) for (let x = 0; x < geo.w; x++) {
    const px = x + 0.5, py = y + 0.5
    let best = -Infinity
    const nx = (px - ex) / rx, ny = (py - ey) / ry
    if (nx * nx + ny * ny <= 1) best = light(nx, ny)
    for (const [bx, by, br] of bumps) {
      const bnx = (px - bx) / br, bny = ((py - by) * 1.1) / br
      if (bnx * bnx + bny * bny <= 1) best = Math.max(best, light(bnx, bny))
    }
    if (best > -Infinity) l.set(x, y, pad.dark ? '2' : leafLevel(best))
  }
  // Dark underside: the bottom pixel of each column, and the one above it unless that is a highlight.
  for (const p of [...l]) {
    if (l.has(p.x, p.y + 1)) continue
    l.set(p.x, p.y, '1')
    const above = l.get(p.x, p.y - 1)
    if (above && above > '2' && above < '5') l.set(p.x, p.y - 1, '2')
  }
  return l
}

/** Trunk centerline [y, x] from the roots up to the fork. */
const TRUNK_LINE = [[32, 11.8], [26, 11.0], [21, 13.2], [17, 15.4]]
/** Trunk rows (fork to roots), its width at the roots and at the fork, and where the root flare starts. */
const TRUNK = { top: 17, bottom: 31, w0: 5.4, w1: 3.2, flare: 28 }
/** Limbs and roots as quadratic curves: from, control, to, width at start and end. */
const LIMBS = [
  [[15, 19], [19, 18.8], [22.5, 16.2], 2.2, 1.2], // right, reaching toward the word
  [[12.5, 22], [9.5, 20.6], [6, 17.4], 2.0, 1.1], // left
  [[14.5, 18], [14, 15], [16, 11.5], 1.8, 1.1], // center, up into the top pad
  [[19.5, 17], [20.5, 14.5], [19.8, 12], 1.1, 1.0], // twig off the right limb
]
const ROOTS = [
  [[10, 30.5], [8, 31.2], [6.5, 32], 1.4, 1.0],
  [[15, 30.5], [17, 31.2], [18.5, 32], 1.4, 1.0],
]
/** Rows at or above this are in the canopy's shade. */
const SHADE_ROW = 17
/** Bark knots on the trunk. */
const KNOTS = [[13, 22], [13, 23], [12, 26], [14, 27], [13, 28], [11, 29]]

/** The tree's geometry; scaled copies of it draw the small marks, so they are the same tree. */
const GEO = { w: TREE_W, h: TREE_H, pads: PADS, trunkLine: TRUNK_LINE, trunk: TRUNK, limbs: LIMBS, roots: ROOTS, shadeRow: SHADE_ROW, knots: KNOTS }

/** The geometry scaled by s onto a w x h grid (bottom-aligned); limbs and roots stay at least 1 px wide. */
function scaleGeo(s, w, h, dx = 0) {
  const dy = h - TREE_H * s
  const P = ([x, y]) => [x * s + dx, y * s + dy]
  const curve = ([a, b, c, w0, w1]) => [P(a), P(b), P(c), Math.max(1, w0 * s), Math.max(1, w1 * s)]
  return {
    w, h,
    pads: PADS.map((p) => ({ ...p, e: [...P(p.e), p.e[2] * s, p.e[3] * s], bumps: p.bumps.map(([x, y, r]) => [...P([x, y]), r * s]), anchor: P(p.anchor) })),
    trunkLine: TRUNK_LINE.map(([y, x]) => [y * s + dy, x * s + dx]),
    trunk: { top: Math.round(TRUNK.top * s + dy), bottom: h - 2, w0: TRUNK.w0 * s, w1: Math.max(1.6, TRUNK.w1 * s), flare: Math.round(TRUNK.flare * s + dy) },
    limbs: LIMBS.map(curve),
    roots: ROOTS.map(curve),
    shadeRow: Math.round(SHADE_ROW * s + dy),
    knots: [],
  }
}

function drawWood(geo = GEO) {
  const tag = new Map()
  const put = (x, y, t) => {
    if (x >= 0 && y >= 0 && x < geo.w && y < geo.h) tag.set(`${x},${y}`, { x, y, t })
  }
  const line = geo.trunkLine
  const along = (y) => {
    for (let i = 0; i < line.length - 1; i++) {
      const [y0, x0] = line[i], [y1, x1] = line[i + 1]
      if (y <= y0 && y >= y1) {
        const t = (y0 - y) / (y0 - y1)
        return x0 + (x1 - x0) * t * t * (3 - 2 * t)
      }
    }
    return line[line.length - 1][1]
  }
  const { top, bottom, w0, w1, flare } = geo.trunk
  const flareScale = (w0 / TRUNK.w0) ** 0.5
  for (let y = top; y <= bottom; y++) {
    const t = (bottom - y) / (bottom - top), cx = along(y)
    const w = w0 - (w0 - w1) * t + (y >= flare ? (y - flare + 1) ** 1.5 * 0.9 * flareScale : 0)
    for (let x = Math.round(cx - w / 2); x < Math.round(cx + w / 2); x++) put(x, y, 'trunk')
  }
  const curve = ([p0, p1, p2, w0, w1], t) => {
    for (let i = 0; i <= 60; i++) {
      const u = i / 60, a = (1 - u) ** 2, b = 2 * (1 - u) * u, c = u * u
      const x = a * p0[0] + b * p1[0] + c * p2[0], y = a * p0[1] + b * p1[1] + c * p2[1], w = w0 + (w1 - w0) * u
      for (let dy = -w / 2; dy < w / 2 - 0.01; dy += 0.5) for (let dx = -w / 2; dx < w / 2 - 0.01; dx += 0.5) {
        if (dx * dx + dy * dy <= (w / 2) ** 2 + 0.1) put(Math.floor(x + dx + 0.5), Math.floor(y + dy + 0.5), t)
      }
    }
  }
  geo.limbs.forEach((l) => curve(l, 'limb'))
  geo.roots.forEach((l) => curve(l, 'trunk'))
  // Shading: the trunk is lit on its left side, limbs on their top; darker in the canopy's shade.
  const wood = new Layer()
  const has = (x, y) => tag.has(`${x},${y}`)
  for (const p of tag.values()) {
    const shade = p.y <= geo.shadeRow
    let ch
    if (p.t === 'trunk') {
      let x0 = p.x, x1 = p.x
      while (has(x0 - 1, p.y)) x0--
      while (has(x1 + 1, p.y)) x1++
      if (p.x === x0) ch = shade ? 'c' : 'f'
      else if (p.x === x1) ch = shade ? 'a' : 'b'
      else if (p.x === x1 - 1 && x1 - x0 >= 3) ch = shade ? 'b' : 'c'
      else ch = shade ? 'c' : 'e'
    } else if (!has(p.x, p.y - 1)) ch = shade ? 'c' : 'e'
    else if (!has(p.x, p.y + 1)) ch = shade ? 'a' : 'b'
    else ch = shade ? 'b' : 'c'
    wood.set(p.x, p.y, ch)
  }
  // Bark: a few knots and grooves.
  for (const [x, y] of geo.knots) if (wood.get(x, y) === 'e') wood.set(x, y, 'c')
  return wood
}

/** Grass tufts and a rock at the foot of the tree: [row, column, pixels]. */
const GROUND = [
  [30, 17, 'Ppp'],
  [31, 5, '5.5'], [31, 16, 'Pppqq'], [31, 21, '5'],
  [32, 4, '34455'], [32, 16, 'qqqrr'], [32, 21, '454'],
]

/** The finished tree in tree coordinates: wood, each pad (dark gaps applied, hidden pixels removed) and the ground. */
function buildTree(geo = GEO, groundRows = GROUND) {
  const wood = drawWood(geo)
  const pads = Object.fromEntries(geo.pads.map((p) => [p.id, renderPad(p, 1, geo)]))
  const top = new Map()
  for (const id of PAD_IDS) for (const p of pads[id]) top.set(`${p.x},${p.y}`, id)
  const rank = Object.fromEntries(PAD_IDS.map((id, i) => [id, i]))
  for (const id of PAD_IDS) {
    for (const p of [...pads[id]]) {
      if (top.get(`${p.x},${p.y}`) !== id) {
        pads[id].delete(p.x, p.y)
        continue
      }
      const front = N4.some(([dx, dy]) => {
        const n = top.get(`${p.x + dx},${p.y + dy}`)
        return n && rank[n] > rank[id]
      })
      if (front) pads[id].set(p.x, p.y, '1')
    }
  }
  const ground = new Layer()
  for (const [row, col, px] of groundRows) [...px].forEach((ch, i) => ch !== '.' && ground.set(col + i, row, ch))
  return { wood, pads, ground }
}

const TREE = buildTree()

/** Ground for the small trees: [row, column, pixels] relative to the bottom row (0 = last row). */
const SMALL_GROUND = {
  24: [[-1, 12, 'Pp'], [0, 3, '345'], [0, 11, 'qqr'], [0, 15, '45']],
  16: [[0, 2, '34'], [0, 10, '45']],
}

/** A small tree: the same geometry scaled to an n x n grid, as one layer. */
function smallTreeLayer(n) {
  const s = { 24: 0.74, 16: 0.5 }[n]
  const dx = (n - TREE_W * s) / 2
  const ground = SMALL_GROUND[n].map(([r, c, px]) => [n - 1 + r, c, px])
  const t = buildTree(scaleGeo(s, n, n, dx), ground)
  const all = new Layer()
  t.wood.drawOnto(all)
  for (const id of PAD_IDS) t.pads[id].drawOnto(all)
  t.ground.drawOnto(all)
  return all
}

/** The whole tree as one layer, offset by (dx, dy). */
function treeLayer(dx = 0, dy = 0) {
  const all = new Layer()
  TREE.wood.drawOnto(all, dx, dy)
  for (const id of PAD_IDS) TREE.pads[id].drawOnto(all, dx, dy)
  TREE.ground.drawOnto(all, dx, dy)
  return all
}

/** The tree placed at (ox, oy), split into parts that animate separately, each with its share of the outline. */
function drawTree(ox, oy) {
  const parts = { trunk: TREE.wood.drawOnto(new Layer(), ox, oy), ground: TREE.ground.drawOnto(new Layer(), ox, oy) }
  for (const id of PAD_IDS) parts[`p${id}`] = TREE.pads[id].drawOnto(new Layer(), ox, oy)
  const all = treeLayer(ox, oy)
  // An outline pixel belongs to the part it borders, front-most pad first, so it moves with that pad.
  const order = [...PAD_IDS].reverse().map((id) => `p${id}`).concat(['ground', 'trunk'])
  for (const p of outline([all], 'O')) {
    const owner = order.find((k) => N4.some(([dx, dy]) => parts[k].has(p.x + dx, p.y + dy)))
    parts[owner].set(p.x, p.y, p.ch)
  }
  return parts
}

/** Intro stages of a pad placed at (ox, oy): smaller versions grown from its anchor, each with its own outline. */
function padStages(id, ox, oy) {
  const pad = PADS.find((p) => p.id === id)
  return [0.4, 0.7].map((s) => {
    const l = renderPad(pad, s).drawOnto(new Layer(), ox, oy)
    outline([l], 'O').drawOnto(l)
    return l
  })
}

// --- small marks ------------------------------------------------------------------------
// The same tree for 16, 24 and 32 px: 32 is the full tree with one trunk row
// taken out, 24 is the tree's geometry drawn at 0.74 scale by the same rules,
// and 16 is drawn by hand (pads merged into four masses, a thicker trunk).

const SMALL_16 = parse(`
    ......5665......
    ....56666654.56.
    ..566655544315..
    .56665544321665.
    .555443221665654
    ..2222111665544.
    .5662..12222221.
    6665421.b.......
    1222211.bccb....
    ....c..fcb......
    .....cecb.......
    .....fcb........
    ....fecb........
    ....fecb........
    ...feecb..pp....
    .3445eccb5qqr45.`)

/** The full tree without one row of trunk: 32 x 32. */
function tree32() {
  const l = new Layer()
  for (const p of treeLayer()) if (p.y !== 25) l.set(p.x, p.y > 25 ? p.y - 1 : p.y, p.ch)
  return l
}

const SMALL = { 16: Layer.fromGrid(SMALL_16), 24: smallTreeLayer(24), 32: tree32() }

// --- falling leaves -------------------------------------------------------------------
// Four frames of a leaf turning over as it falls. Each gets a dark edge on its
// lower and right side so it stays visible over the light letters and on
// light backgrounds.

const LEAF_BODIES = ['.56/54.', '456/.3.', '65./.43', '5/3']
const LEAF_FRAMES = LEAF_BODIES.map((body) => {
  const l = new Layer()
  body.split('/').forEach((row, y) => [...row].forEach((ch, x) => ch !== '.' && l.set(x, y, ch)))
  for (const p of [...l]) {
    if (!l.has(p.x + 1, p.y)) l.set(p.x + 1, p.y, '2')
    if (!l.has(p.x, p.y + 1)) l.set(p.x, p.y + 1, '1')
  }
  return l
})
/** Vertical distance between frames in a leaf's sprite strip. */
const LEAF_STRIP = 6

// --- SVG ------------------------------------------------------------------------------

/** Merges same-colored pixels into rectangles; one path per color. */
function paths(layer, indent = '') {
  const byColor = new Map()
  for (const p of layer) {
    if (!byColor.has(p.ch)) byColor.set(p.ch, [])
    byColor.get(p.ch).push(p)
  }
  const out = []
  for (const [ch, pixels] of [...byColor].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const key = (x, y) => `${x},${y}`
    const set = new Set(pixels.map((p) => key(p.x, p.y)))
    const used = new Set()
    const sorted = pixels.slice().sort((a, b) => a.y - b.y || a.x - b.x)
    let d = ''
    for (const { x, y } of sorted) {
      if (used.has(key(x, y))) continue
      let w = 1
      while (set.has(key(x + w, y)) && !used.has(key(x + w, y))) w++
      let h = 1
      grow: for (;;) {
        for (let i = 0; i < w; i++) if (!set.has(key(x + i, y + h)) || used.has(key(x + i, y + h))) break grow
        h++
      }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) used.add(key(x + i, y + j))
      d += `M${x} ${y}h${w}v${h}h-${w}z`
    }
    out.push(`${indent}<path fill="${PALETTE[ch]}" d="${d}"/>`)
  }
  return out.join('\n')
}

const group = (cls, layer, indent = '  ', extra = '') =>
  `${indent}<g class="${cls}"${extra}>\n${paths(layer, indent + '  ')}\n${indent}</g>`

const pct = (t, period) => `${Math.max(0, Math.min(100, (t / period) * 100)).toFixed(2).replace(/\.?0+$/, '')}%`

/** @keyframes from [time, declarations] stops; each value holds until the next stop. */
function keyframes(name, period, stops) {
  const merged = []
  for (const [t, css] of stops) {
    if (merged.length && merged[merged.length - 1][1] === css) continue
    merged.push([t, css])
  }
  if (merged[0][0] > 0) merged.unshift([0, merged[merged.length - 1][1]])
  const last = merged[merged.length - 1]
  if (last[0] < period) merged.push([period, last[1]])
  return `@keyframes ${name}{${merged.map(([t, css]) => `${pct(t, period)}{${css}}`).join('')}}`
}

/** Whole-pixel offset (the individual `translate` property, so it composes with nothing else). */
const tr = (x, y) => `translate:${x}px ${y}px`
const sec = (t) => `${+t.toFixed(2)}s`

// --- motion -------------------------------------------------------------------------
// One wind cycle of 11 s. The tree leans toward the word, so gusts come from
// the left: each pad shifts 1 px right, the wave travelling left to right.
// Leaves let go during gusts and travel the same way.

const WIND_PERIOD = 11
/** Per pad: [start, end] seconds of each shift within the wind cycle. */
const PAD_WIND = {
  e: [[0.15, 1.1], [3.7, 4.0]],
  c: [[0.27, 1.25]],
  z: [],
  a: [[0.39, 1.35], [6.4, 6.9]],
  d: [[0.51, 1.45], [6.52, 7.05]],
  b: [[0.63, 1.5], [6.64, 7.2], [9.1, 9.35]],
}

function padWindKeyframes(kf) {
  return PAD_IDS.filter((id) => PAD_WIND[id].length).map((id) => {
    const stops = [[0, tr(0, 0)]]
    for (const [a, b] of PAD_WIND[id]) stops.push([a, tr(1, 0)], [b, tr(0, 0)])
    return keyframes(`${kf}-w${id}`, WIND_PERIOD, stops)
  })
}
const padWind = (kf, id, delay) => (PAD_WIND[id].length ? `${kf}-w${id} ${WIND_PERIOD}s steps(1,end) ${sec(delay)} infinite` : '')

/** A leaf's life within its cycle, sampled at 10 fps. */
function leafTrack(spec) {
  const fps = 10
  const samples = []
  for (let i = 0; i <= Math.round(spec.life * fps); i++) {
    const t = i / fps
    const s = spec.at(t)
    samples.push({ t, x: Math.round(s.x), y: Math.round(s.y), frame: s.frame ?? 0, o: s.o ?? 1 })
  }
  return samples
}

const ease = (u) => u * u * (3 - 2 * u)
const clamp01 = (u) => Math.max(0, Math.min(1, u))
const fadeSteps = (u) => (u < 0.34 ? 1 : u < 0.67 ? 0.6 : u < 1 ? 0.3 : 0)
const tumble = (t, rate = 5) => Math.floor(t * rate) % 4

/**
 * Leaves of the lockup, in lockup coordinates (T = tree origin). `offset`
 * places the leaf's cycle on the wind cycle so it lets go during a gust;
 * periods are different multiples of the wind cycle, so the pattern only
 * repeats after many minutes.
 */
function lockupLeaves(L) {
  const T = (x, y) => [L.treeX + x, L.treeY + y]
  return [
    {
      // From the right pad, carried over the first letters.
      id: 'a', period: 22, offset: 0.5, life: 5.2,
      at: (t) => {
        const [sx, sy] = T(29, 15)
        if (t < 0.4) return { x: sx + (t > 0.2 && t < 0.3 ? 1 : 0), y: sy }
        const u = clamp01((t - 0.4) / 4.6)
        return {
          x: sx + 1 + 36 * Math.pow(u, 0.85) + 1.6 * Math.sin(u * Math.PI * 3),
          y: sy - 4 * Math.sin(Math.min(1, u * 2.2) * Math.PI * 0.5) * (1 - u) + 12 * Math.pow(u, 1.5),
          frame: tumble(t), o: fadeSteps((u - 0.72) / 0.28),
        }
      },
    },
    {
      // From the low left pad down to the grass by the roots.
      id: 'b', period: 33, offset: 3.7, life: 5.4,
      at: (t) => {
        const [sx, sy] = T(4, 17)
        const [, gy] = T(0, 29)
        if (t < 0.3) return { x: sx, y: sy }
        const fall = clamp01((t - 0.3) / 3.2)
        const x = sx + 3 * fall + 1.5 * Math.sin(fall * Math.PI * 2.5)
        const y = sy + (gy - sy) * ease(fall)
        if (t < 3.5) return { x, y, frame: tumble(t, 4) }
        return { x, y, frame: 1, o: fadeSteps((t - 4.3) / 0.9) }
      },
    },
    {
      // From the top right tuft, lands on the I, waits for the next strong gust, then blows away.
      id: 'c', period: 55, offset: 6.65, life: 15.3,
      at: (t) => {
        const [sx, sy] = T(27, 8)
        const [lx, ly] = [L.landX, L.landY]
        if (t < 0.4) return { x: sx, y: sy }
        if (t < 5.2) {
          const u = clamp01((t - 0.4) / 4.8)
          return {
            x: sx + (lx - sx) * Math.pow(u, 0.8) + 2 * Math.sin(u * Math.PI * 2) * (1 - u),
            y: sy + (ly - sy) * ease(u) - 3 * Math.sin(u * Math.PI),
            frame: u > 0.92 ? 1 : tumble(t),
          }
        }
        if (t < 12.15) return { x: lx, y: ly, frame: 1 }
        const u = clamp01((t - 12.15) / 3)
        return { x: lx + 16 * u, y: ly - 4 * Math.sin(u * Math.PI * 0.8) + 3 * u, frame: tumble(t, 6), o: fadeSteps((u - 0.55) / 0.45) }
      },
    },
    {
      // From the upper left pad, drifts past the trunk onto the rock.
      id: 'd', period: 44, offset: 11.3, life: 6.4,
      at: (t) => {
        const [sx, sy] = T(9, 12)
        const [ex, ey] = T(17, 27)
        if (t < 0.4) return { x: sx, y: sy }
        const u = clamp01((t - 0.4) / 4.4)
        const x = sx + (ex - sx) * u + 2.5 * Math.sin(u * Math.PI * 3)
        const y = sy + (ey - sy) * ease(u)
        if (u < 1) return { x, y, frame: tumble(t, 4) }
        return { x: ex, y: ey, frame: 1, o: fadeSteps((t - 5.4) / 0.9) }
      },
    },
  ]
}

/** Keyframes for one leaf: position on the leaf, fade on its clip group, frame on its sprite strip. */
function leafKeyframes(kf, leaf) {
  const track = leafTrack(leaf)
  const name = `${kf}-${leaf.id}`
  const rest = leaf.life + 0.1
  const move = track.map((s) => [s.t, tr(s.x, s.y)])
  const fade = track.map((s) => [s.t, `opacity:${s.o}`])
  fade.push([rest, 'opacity:0'])
  const strip = track.map((s) => [s.t, tr(0, -LEAF_STRIP * s.frame)])
  return [keyframes(`${name}m`, leaf.period, move), keyframes(`${name}o`, leaf.period, fade), keyframes(`${name}s`, leaf.period, strip)]
}

/** The animation shorthands of a leaf's three animated elements, for a start delay. */
function leafAnimations(kf, leaf, delay) {
  const d = sec(delay + leaf.offset)
  return ['m', 'o', 's'].map((k) => `${kf}-${leaf.id}${k} ${leaf.period}s steps(1,end) ${d} infinite`)
}
const LEAF_PARTS = ['', '>g', '>g>g']

function leafSprite(prefix, id) {
  const frames = LEAF_FRAMES.map((f, i) => `<g transform="translate(0 ${i * LEAF_STRIP})">${paths(f).replace(/\n/g, '')}</g>`).join('')
  return `  <g class="${prefix}-leaf ${prefix}-leaf-${id}"><g clip-path="url(#${prefix}-lc)"><g>${frames}</g></g></g>`
}
const leafClip = (prefix) => `<clipPath id="${prefix}-lc"><rect width="${LEAF_STRIP - 1}" height="${LEAF_STRIP - 1}"/></clipPath>`

/** CSS for a set of leaves: the keyframes once, the idle animations, and the intro's later start. */
function leavesCss(prefix, leaves, idle, afterIntro) {
  const R = `.${prefix}`
  const out = []
  for (const leaf of leaves) {
    out.push(...leafKeyframes(prefix, leaf))
    const idleAnims = leafAnimations(prefix, leaf, idle)
    LEAF_PARTS.forEach((part, i) => out.push(`${R} .${prefix}-leaf-${leaf.id}${part}{animation:${idleAnims[i]}}`))
    if (afterIntro != null) {
      const d = sec(afterIntro + leaf.offset)
      out.push(`${LEAF_PARTS.map((part) => `${R}.fl-intro .${prefix}-leaf-${leaf.id}${part}`).join(',')}{animation-delay:${d}}`)
    }
  }
  return out.join('\n')
}

// --- the lockup -----------------------------------------------------------------------

const WORD = ['F', 'O', 'L', 'I', 'A', 'G', 'E']
/** Column of the F's outline: the right pad reaches over the F's top-left corner. */
const WORD_X = 22

function buildLockup() {
  const treeX = 1, treeY = 1 // room for the tree's outline
  const baseRow = treeY + TREE_H // the outline row under the tree and the letters
  const faceTop = baseRow - 3 - CAP + 1 // face rows, then 2 rows of drop edge, then the outline
  const letters = []
  let x = WORD_X + 1
  for (const ch of WORD) {
    const l = drawLetter(ch, x, faceTop)
    letters.push({ ch, x, ...l })
    x += l.width + LETTER_GAP
  }
  const tree = drawTree(treeX, treeY)
  const iLetter = letters.find((l) => l.ch === 'I')
  const L = { treeX, treeY, landX: iLetter.x + 2, landY: faceTop - 4 }
  const width = x - LETTER_GAP + 1
  const height = baseRow + 1
  return { letters, tree, L, width, height, faceTop }
}

const ROOT_STYLE = 'shape-rendering:crispEdges'

function svgOpen(cls, w, h, title, still) {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${cls}${still ? ' fl-still' : ''}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}" style="${ROOT_STYLE}">`
}

/** Pad order of the intro: from the limbs outward. */
const PAD_INTRO = ['z', 'd', 'e', 'c', 'a', 'b']
const IDLE_DELAY = 0.6
const AFTER_INTRO = 1.5

/** The tree's groups, back to front; pad stages (for the intro) follow their pad. */
function treeGroups(prefix, tree, ox, oy, { stages = false, clipTrunk = null } = {}) {
  const trunk = group(`${prefix}-trunk`, tree.trunk, clipTrunk ? '    ' : '  ')
  const out = [clipTrunk ? `  <g clip-path="url(#${clipTrunk})">\n${trunk}\n  </g>` : trunk]
  for (const id of PAD_IDS) {
    out.push(group(`${prefix}-p${id}`, tree[`p${id}`]))
    if (stages) padStages(id, ox, oy).forEach((l, i) => out.push(group(`${prefix}-st ${prefix}-s${id}${i}`, l)))
  }
  out.push(group(`${prefix}-ground`, tree.ground))
  return out
}

/** Still leaves, where the reference has leaves drifting: [x, y, frame]. */
function stillLeafGroups(prefix, list) {
  return list.map(([x, y, f]) => `  <g class="${prefix}-sleaf" transform="translate(${x} ${y})">${paths(LEAF_FRAMES[f]).replace(/\n/g, '')}</g>`)
}

/** The lockup SVG. `prefix` scopes class names, keyframes and ids (styles inside inline SVG are global). */
function lockupSvg({ still = false, prefix = 'fl-lk' } = {}) {
  const { letters, tree, L, width, height, faceTop } = buildLockup()
  const R = `.${prefix}`
  const leaves = lockupLeaves(L)
  const A = letters.find((l) => l.ch === 'A')
  const O = letters.find((l) => l.ch === 'O')
  const stillLeaves = [
    [L.treeX + 18, L.treeY + 21, 0],
    [L.treeX + 2, L.treeY + 21, 2],
    [O.x + 5, faceTop - 6, 1],
    [A.x - 3, faceTop + 1, 0],
  ]
  const css = []
  if (!still) {
    css.push(...padWindKeyframes(prefix))
    for (const id of PAD_IDS) if (PAD_WIND[id].length) css.push(`${R} .${prefix}-p${id}{animation:${padWind(prefix, id, IDLE_DELAY)}}`)
    css.push(leavesCss(prefix, leaves, IDLE_DELAY, AFTER_INTRO))
    css.push(glintCss(prefix, width))
    css.push(introCss(prefix, letters.length))
  }
  const body = [
    ...letters.map((l, i) => group(`${prefix}-ltr ${prefix}-l${i}`, l.all)),
    still ? '' : glintGroup(prefix, letters, faceTop),
    ...treeGroups(prefix, tree, L.treeX, L.treeY, { stages: !still, clipTrunk: still ? null : `${prefix}-gc` }),
    ...stillLeafGroups(prefix, stillLeaves),
    ...(still ? [] : leaves.map((leaf) => leafSprite(prefix, leaf.id))),
  ].filter(Boolean)
  const defs = still ? '' : `  <defs><clipPath id="${prefix}-gc"><rect width="${width}" height="${L.treeY + TREE_H}"/></clipPath>${leafClip(prefix)}</defs>`
  const style = still ? '' : `  <style>\n${baseCss(prefix)}\n${css.join('\n')}\n${motionGuards(prefix)}\n  </style>`
  return [svgOpen(prefix, width, height, 'Foliage', still), style, defs, ...body, '</svg>'].filter(Boolean).join('\n') + '\n'
}

function baseCss(prefix) {
  const R = `.${prefix}`
  return [`${R} .${prefix}-leaf>g{opacity:0}`, `${R} .${prefix}-sleaf{display:none}`, `${R} .${prefix}-glint{opacity:0}`, `${R} .${prefix}-st{opacity:0}`].join('\n')
}

/** Still and reduced motion: everything rests, the still leaves show. */
function motionGuards(prefix) {
  const R = `.${prefix}`
  const rest = `${R} *{animation:none!important}${R} .${prefix}-sleaf{display:inline}`
  return `${R}.fl-still *{animation:none!important}${R}.fl-still .${prefix}-sleaf{display:inline}\n@media (prefers-reduced-motion:reduce){${rest}}`
}

/** A glint: a pixel-stepped diagonal band, clipped to the letter faces, crossing the word now and then. */
const GLINT_PERIOD = 13
function glintGroup(prefix, letters, faceTop) {
  const clip = new Layer()
  for (const l of letters) for (const p of l.face) clip.set(p.x, p.y, 'W')
  const band = new Layer()
  for (let y = faceTop; y < faceTop + CAP; y++) {
    const dx = faceTop + CAP - 1 - y
    band.set(dx, y, 'W')
    band.set(dx + 1, y, 'W')
  }
  const clipD = paths(clip).match(/d="([^"]+)"/)[1]
  return [
    `  <clipPath id="${prefix}-faces"><path d="${clipD}"/></clipPath>`,
    `  <g clip-path="url(#${prefix}-faces)"><g class="${prefix}-glint">${paths(band).replace(/\n/g, '').replace(PALETTE.W, '#ffffff')}</g></g>`,
  ].join('\n')
}

function glintCss(prefix, width) {
  const R = `.${prefix}`
  const offset = 4, sweep = 0.9, from = -CAP - 4, to = width + 2, n = 22
  const stops = [[0, `${tr(from, 0)};opacity:0`]]
  for (let i = 0; i <= n; i++) stops.push([offset + (sweep * i) / n, `${tr(Math.round(from + ((to - from) * i) / n), 0)};opacity:1`])
  stops.push([offset + sweep + 0.05, `${tr(from, 0)};opacity:0`])
  return [
    keyframes(`${prefix}-glint`, GLINT_PERIOD, stops),
    `${R} .${prefix}-glint{animation:${prefix}-glint ${GLINT_PERIOD}s steps(1,end) ${sec(IDLE_DELAY)} infinite}`,
    `${R}.fl-intro .${prefix}-glint{animation-delay:${sec(AFTER_INTRO)}}`,
  ].join('\n')
}

/**
 * Start-up intro (about 1.3 s, then the idle loop): the ground appears, the
 * trunk rises out of it, the pads grow from the limbs outward (small, larger,
 * full: whole-pixel shapes, no scaling), then the letters drop in.
 */
function introCss(prefix, letterCount) {
  const R = `.${prefix}.fl-intro`
  const out = []
  const once = (name, dur, delay, fill = 'both') => `${name} ${dur}s steps(1,end) ${sec(delay)} 1 ${fill}`
  out.push(keyframes(`${prefix}-in-ground`, 0.12, [[0, 'opacity:0'], [0.06, 'opacity:.5'], [0.12, 'opacity:1']]), `${R} .${prefix}-ground{animation:${once(`${prefix}-in-ground`, 0.12, 0)}}`)
  const rise = []
  for (let i = 0; i <= 8; i++) rise.push([i * 0.04, tr(0, 16 - i * 2)])
  out.push(keyframes(`${prefix}-in-trunk`, 0.4, rise), `${R} .${prefix}-trunk{animation:${once(`${prefix}-in-trunk`, 0.4, 0.05)}}`)
  out.push(`@keyframes ${prefix}-in-pad{0%{opacity:0}100%{opacity:1}}`, `@keyframes ${prefix}-in-st{0%,100%{opacity:1}}`)
  PAD_INTRO.forEach((id, i) => {
    const t0 = 0.33 + i * 0.07
    const anims = [once(`${prefix}-in-pad`, 0.12, t0), padWind(prefix, id, AFTER_INTRO)].filter(Boolean)
    out.push(`${R} .${prefix}-p${id}{animation:${anims.join(',')}}`)
    out.push(`${R} .${prefix}-s${id}0{animation:${once(`${prefix}-in-st`, 0.06, t0, 'none')}}`)
    out.push(`${R} .${prefix}-s${id}1{animation:${once(`${prefix}-in-st`, 0.06, t0 + 0.06, 'none')}}`)
  })
  const drop = [[0, `opacity:0;${tr(0, -14)}`]]
  ;[-14, -12, -9, -5, 0, 1, 0].forEach((y, i) => drop.push([i === 0 ? 0.0001 : i * 0.045, `opacity:1;${tr(0, y)}`]))
  out.push(keyframes(`${prefix}-in-ltr`, 0.32, drop))
  for (let i = 0; i < letterCount; i++) out.push(`${R} .${prefix}-l${i}{animation:${once(`${prefix}-in-ltr`, 0.32, 0.55 + i * 0.07)}}`)
  return out.join('\n')
}

// --- the mark (tree alone) -------------------------------------------------------------

const MARK_SIZE = 36

function markLeaves(treeX, treeY) {
  const T = (x, y) => [treeX + x, treeY + y]
  return [
    {
      id: 'a', period: 22, offset: 0.5, life: 4.6,
      at: (t) => {
        const [sx, sy] = T(28, 17)
        const [, gy] = T(0, 31)
        if (t < 0.4) return { x: sx, y: sy }
        const u = clamp01((t - 0.4) / 3.4)
        return { x: sx + 2 * Math.sin(u * Math.PI * 2.5) + 2 * u, y: sy + (gy - sy) * ease(u), frame: u < 1 ? tumble(t, 4) : 1, o: fadeSteps((t - 3.8) / 0.8) }
      },
    },
    {
      id: 'b', period: 33, offset: 3.7, life: 5.4,
      at: (t) => {
        const [sx, sy] = T(4, 17)
        const [, gy] = T(0, 29)
        if (t < 0.3) return { x: sx, y: sy }
        const fall = clamp01((t - 0.3) / 3.2)
        const x = sx + 3 * fall + 1.5 * Math.sin(fall * Math.PI * 2.5)
        const y = sy + (gy - sy) * ease(fall)
        if (t < 3.5) return { x, y, frame: tumble(t, 4) }
        return { x, y, frame: 1, o: fadeSteps((t - 4.3) / 0.9) }
      },
    },
  ]
}

function markSvg({ still = false, prefix = 'fl-mk' } = {}) {
  const treeX = 2, treeY = 1
  const tree = drawTree(treeX, treeY)
  const R = `.${prefix}`
  const leaves = markLeaves(treeX, treeY)
  const css = []
  if (!still) {
    css.push(...padWindKeyframes(prefix))
    for (const id of PAD_IDS) if (PAD_WIND[id].length) css.push(`${R} .${prefix}-p${id}{animation:${padWind(prefix, id, IDLE_DELAY)}}`)
    css.push(leavesCss(prefix, leaves, IDLE_DELAY, null))
  }
  const body = [...treeGroups(prefix, tree, treeX, treeY), ...(still ? [] : leaves.map((leaf) => leafSprite(prefix, leaf.id)))]
  const defs = still ? '' : `  <defs>${leafClip(prefix)}</defs>`
  const style = still ? '' : `  <style>\n${baseCss(prefix)}\n${css.join('\n')}\n${motionGuards(prefix)}\n  </style>`
  return [svgOpen(prefix, MARK_SIZE, MARK_SIZE, 'Foliage', still), style, defs, ...body, '</svg>'].filter(Boolean).join('\n') + '\n'
}

function smallMarkSvg(n) {
  const art = SMALL[n]
  return `${svgOpen(`fl-mk${n}`, n, n, 'Foliage', false)}\n${paths(art, '  ')}\n</svg>\n`
}

// --- raster ---------------------------------------------------------------------------

const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function encodePng(w, h, rgba) {
  const stride = w * 4 + 1
  const raw = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * stride + 1)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))])
}

/** Rasterizes a layer at an integer scale onto a canvas of w x h art pixels. */
function rasterize(layer, w, h, scale, bg = null, ox = 0, oy = 0) {
  const W = w * scale, H = h * scale
  const rgba = new Uint8Array(W * H * 4)
  if (bg) {
    const [r, g, b] = hexRgb(bg)
    for (let i = 0; i < W * H; i++) rgba.set([r, g, b, 255], i * 4)
  }
  for (const p of layer) {
    const [r, g, b] = hexRgb(PALETTE[p.ch] ?? p.ch)
    const x0 = (p.x + ox) * scale, y0 = (p.y + oy) * scale
    for (let y = y0; y < y0 + scale; y++) for (let x = x0; x < x0 + scale; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      rgba.set([r, g, b, 255], (y * W + x) * 4)
    }
  }
  return encodePng(W, H, rgba)
}

/** Rasterizes art pixels at a whole scale onto a size x size transparent canvas, offset by pad device pixels. */
function rasterizeAt(layer, size, scale, pad) {
  const rgba = new Uint8Array(size * size * 4)
  for (const p of layer) {
    const [r, g, b] = hexRgb(PALETTE[p.ch] ?? p.ch)
    for (let y = pad + p.y * scale; y < pad + (p.y + 1) * scale; y++) for (let x = pad + p.x * scale; x < pad + (p.x + 1) * scale; x++) {
      if (x >= 0 && y >= 0 && x < size && y < size) rgba.set([r, g, b, 255], (y * size + x) * 4)
    }
  }
  return encodePng(size, size, rgba)
}

// --- app icons ------------------------------------------------------------------------
// Windows and Linux: the tree alone on a transparent square (shaped icons are
// the norm there). macOS: the tree on a rounded dark plate inside the standard
// icon grid (the plate is about 80% of the canvas). Every icon is a whole-number
// scale of a pixel grid: 16/24/32 px use the small trees, larger sizes the full
// tree on a 48 px canvas or the 64 px plate.

const PLATE = { face: '#18211d', rim: '#2a3a31', shade: '#101613' }

/** A rounded plate filling n x n art pixels minus `inset`, corner radius r. */
function plate(n, r, inset = 0) {
  const l = new Layer()
  const inside = (x, y) => {
    if (x < inset || y < inset || x >= n - inset || y >= n - inset) return false
    const cx = Math.min(Math.max(x + 0.5, inset + r), n - inset - r)
    const cy = Math.min(Math.max(y + 0.5, inset + r), n - inset - r)
    return Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!inside(x, y)) continue
    l.set(x, y, !inside(x, y - 1) ? PLATE.rim : !inside(x, y + 1) ? PLATE.shade : PLATE.face)
  }
  return l
}

/** The full tree with its outline, placed with its outline's top-left at (x, y). */
function outlinedTree(target, x, y) {
  const t = treeLayer(x + 1, y + 1)
  outline([t], 'O').drawOnto(target)
  t.drawOnto(target)
  return target
}

/** Icon grids: name -> { n: canvas size in art pixels, art }. */
const ICON_ART = {
  s16: { n: 16, art: SMALL[16] },
  s24: { n: 24, art: SMALL[24] },
  s32: { n: 32, art: SMALL[32] },
  // 34 x 35 with its outline, centered on 48 x 48
  t48: { n: 48, art: outlinedTree(new Layer(), 7, 6) },
  // macOS: a plate of 46 on 56 (about the 824/1024 icon grid), the tree on it
  p56: { n: 56, art: outlinedTree(plate(56, 9, 5), 11, 10) },
  // macOS small: the 24 px tree on a plate of 28 on 32
  p32: { n: 32, art: SMALL[24].drawOnto(plate(32, 6, 2), 4, 4) },
}

/** Rasterizes an icon grid to a size x size PNG at the largest whole scale, centered. */
function iconPng(name, size) {
  const { n, art } = ICON_ART[name]
  const scale = Math.floor(size / n)
  const pad = Math.floor((size - n * scale) / 2)
  const canvas = new Layer()
  for (const p of art) canvas.set(p.x, p.y, p.ch)
  return rasterizeAt(canvas, size, scale, pad)
}

// --- write -----------------------------------------------------------------------------

function write(rel, data) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  return path
}

const files = {
  lockup: lockupSvg(),
  lockupStill: lockupSvg({ still: true }),
  mark: markSvg(),
  markStill: markSvg({ still: true }),
  mark16: smallMarkSvg(16),
  mark24: smallMarkSvg(24),
  mark32: smallMarkSvg(32),
}
write('resources/logo/foliage-lockup.svg', files.lockup)
write('resources/logo/foliage-lockup-still.svg', files.lockupStill)
write('resources/logo/foliage-mark.svg', files.mark)
write('resources/logo/foliage-mark-still.svg', files.markStill)
for (const n of [16, 24, 32]) write(`resources/logo/foliage-mark-${n}.svg`, files[`mark${n}`])

// Windows and Linux icons, and the .ico
const WIN_ICONS = { 16: 's16', 24: 's24', 32: 's32', 48: 't48', 64: 's32', 128: 't48', 256: 't48', 512: 't48' }
const iconPngs = {}
for (const [size, name] of Object.entries(WIN_ICONS)) {
  iconPngs[size] = iconPng(name, Number(size))
  write(`resources/icons/icon-${size}.png`, iconPngs[size])
}
write('resources/icons/icon.png', iconPngs[512])
write('resources/icons/icon.ico', buildIco([16, 24, 32, 48, 64, 128, 256].map((s) => ({ data: iconPngs[s] }))))
// macOS: an .iconset folder; on a Mac, `iconutil -c icns resources/icons/foliage.iconset` makes the .icns
const MAC_ICONS = [
  ['icon_16x16', 16, 's16'], ['icon_16x16@2x', 32, 'p32'], ['icon_32x32', 32, 'p32'], ['icon_32x32@2x', 64, 'p32'],
  ['icon_128x128', 128, 'p56'], ['icon_128x128@2x', 256, 'p56'], ['icon_256x256', 256, 'p56'],
  ['icon_256x256@2x', 512, 'p56'], ['icon_512x512', 512, 'p56'], ['icon_512x512@2x', 1024, 'p56'],
]
for (const [file, size, name] of MAC_ICONS) write(`resources/icons/foliage.iconset/${file}.png`, iconPng(name, size))
write('resources/icons/icon-macos-1024.png', iconPng('p56', 1024))

const ts = `// Generated by scripts/make-foliage-logo.mjs; do not edit by hand.
/* eslint-disable */
export const LOCKUP_SVG = ${JSON.stringify(files.lockup)}
export const MARK_SVG = ${JSON.stringify(files.mark)}
export const MARK_16_SVG = ${JSON.stringify(files.mark16)}
export const MARK_24_SVG = ${JSON.stringify(files.mark24)}
export const MARK_32_SVG = ${JSON.stringify(files.mark32)}
`
write('src/renderer/src/shell/logo/art.generated.ts', ts)

for (const [k, v] of Object.entries(files)) console.log(`${k.padEnd(12)} ${(Buffer.byteLength(v) / 1024).toFixed(1)} KB`)

// --- review images ----------------------------------------------------------------------

if (PREVIEW) {
  // The tree as a text grid, a starting point for redrawing the small marks.
  const t = treeLayer()
  const rows = []
  for (let y = 0; y < TREE_H; y++) rows.push(Array.from({ length: TREE_W }, (_, x) => t.get(x, y) ?? '.').join(''))
  mkdirSync(join(root, '.shots', 'logo-out'), { recursive: true })
  writeFileSync(join(root, '.shots', 'logo-out', 'tree.txt'), rows.join('\n'))
  for (const n of [24, 16]) {
    const l = smallTreeLayer(n)
    const r = []
    for (let y = 0; y < n; y++) r.push(Array.from({ length: n }, (_, x) => l.get(x, y) ?? '.').join(''))
    writeFileSync(join(root, '.shots', 'logo-out', `small${n}.txt`), r.join('\n'))
  }
  const out = join(root, '.shots', 'logo-out')
  mkdirSync(out, { recursive: true })
  const { letters, tree, width, height } = buildLockup()
  const flat = new Layer()
  for (const l of letters) l.all.drawOnto(flat)
  for (const k of ['trunk', ...PAD_IDS.map((id) => `p${id}`), 'ground']) tree[k].drawOnto(flat)
  for (const [bg, name] of [['#0c0d10', 'dark'], ['#131519', 'panel'], ['#f4f2ec', 'light']]) {
    writeFileSync(join(out, `lockup-${name}-x6.png`), rasterize(flat, width + 4, height + 4, 6, bg, 2, 2))
  }
  for (const n of [16, 24, 32]) {
    writeFileSync(join(out, `mark${n}-x12.png`), rasterize(SMALL[n], n + 2, n + 2, 12, '#131519', 1, 1))
  }
  for (const name of Object.keys(ICON_ART)) writeFileSync(join(out, `icon-${name}.png`), iconPng(name, ICON_ART[name].n * Math.max(4, Math.round(256 / ICON_ART[name].n))))
  // A review page with the SVGs inline (so time can be scrubbed) and the reference.
  const lab = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;font:12px system-ui;color:#a3a8b3;background:#0c0d10}
.row{display:flex;gap:24px;align-items:flex-end;padding:16px 24px}
.light{background:#f4f2ec}.panel{background:#131519}
svg{display:block}
img.ref{width:640px;display:block}
</style>
<div class="row panel" id="hero"></div>
<div class="row" id="sizes"></div>
<div class="row light" id="light"></div>
<div class="row panel" id="marks"></div>
<div class="row" id="ref"><img class="ref" src="../briefs/logo-reference.png"></div>
<script>
const L=${JSON.stringify(files.lockup)}, M=${JSON.stringify(files.mark)}, M16=${JSON.stringify(files.mark16)}, M24=${JSON.stringify(files.mark24)}, M32=${JSON.stringify(files.mark32)};
const q=new URLSearchParams(location.search); const mode=q.get('mode')||'';
function put(id, svg, w, cls){const d=document.createElement('div'); d.innerHTML=svg; const s=d.firstElementChild; s.setAttribute('width', w); s.removeAttribute('height'); if(cls) s.classList.add(cls); if(mode) s.classList.add(mode); document.getElementById(id).appendChild(s)}
const W=${width};
put('hero', L, W*5);
put('sizes', L, W*1); put('sizes', L, W*2); put('sizes', L, W*3);
put('light', L, W*3); put('light', M, 36*3);
put('marks', M16, 16); put('marks', M24, 24); put('marks', M32, 32); put('marks', M, 36); put('marks', M, 72); put('marks', M16, 64); put('marks', M24, 72); put('marks', M32, 96); put('marks', M, 144);
const t=q.get('t'); if(t!==null){ for(const a of document.getAnimations()){ a.pause(); a.currentTime=Number(t)*1000 } }
</script>`
  writeFileSync(join(out, 'lab.html'), lab)
  console.log(`Review files in ${out}`)
}
