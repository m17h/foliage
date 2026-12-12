/**
 * Tidechime's miniature models. No external textures or models to install.
 * node --experimental-strip-types scripts/make-tidechime-art.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { BoxGeometry, CylinderGeometry, DodecahedronGeometry, IcosahedronGeometry, TorusGeometry } from 'three'
import { FLOAT, GlbWriter, linearColor, UNSIGNED_BYTE, UNSIGNED_SHORT } from '../src/shared/hero3d/glb.ts'

const dir = new URL('../src/demos/tidechime/assets/', import.meta.url)
mkdirSync(dir, { recursive: true })
const tau = 2 * Math.PI
const wood = '744447', burgundy = '522d45', dark = '25223f', stone = '7d6682', slate = '504866'
const gold = 'f5b644', brass = 'ba6939', oak = 'c08154', sand = 'ffda93', cream = 'fff0bf'
const mint = '77dbbb', lagoon = '397884', pine = '234f5f', sea = '2e8991', grass = '579b7d'
const glow = '+ffaa37', candle = '+ffd378', coral = 'f25a42'
const stops = [
  ['sun', 'f36632', '+ff9638'],
  ['moon', 'aa80eb', '+d59aff'],
  ['wave', '2ba8b1', '+4bffff'],
]
let seed = 87532
const rand = (n = 1) => ((seed = (seed * 16807) % 2147483647) / 2147483647) * n
const pick = a => a[Math.floor(rand(a.length))]

// Flat faces share corners within a color. Bake transforms before instancing
// in the game, so a building has just a solid mesh and its glowing windows.
const pieces = new Map()
function piece(geo, color, x, y, z, w, h, d, ry = 0, rz = 0, rx = 0) {
  const lit = color.startsWith('+')
  if (!pieces.has(lit)) pieces.set(lit, { keys: new Map(), pos: [], norm: [], rgb: [], indices: [] })
  const { keys, pos, norm, rgb, indices } = pieces.get(lit)
  const tint = linearColor(color.replace('+', '')).map(v => Math.round(v * 255))
  geo.scale(w, h, d).rotateX(rx).rotateZ(rz).rotateY(ry).translate(x, y, z)
  const g = geo.index ? geo.toNonIndexed() : geo
  g.computeVertexNormals()
  const p = g.attributes.position, n = g.attributes.normal
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i)].map(a => Math.round(a * 10000) / 10000)
    const key = color + ' ' + v.join(' ')
    if (!keys.has(key)) {
      keys.set(key, pos.length / 3)
      pos.push(...v.slice(0, 3))
      norm.push(...v.slice(3))
      rgb.push(...tint, 255)
    }
    indices.push(keys.get(key))
  }
}
const box = (...args) => piece(new BoxGeometry(), ...args)
const stoneAt = (...args) => piece(new DodecahedronGeometry(1, 0), ...args)
const bud = (...args) => piece(new IcosahedronGeometry(1, 0), ...args)
const round = (c, x, y, z, r, h, top = r, n = 10, ry = 0, rz = 0, rx = 0) =>
  piece(new CylinderGeometry(top, r, h, n), c, x, y, z, 1, 1, 1, ry, rz, rx)
const hoop = (c, x, y, z, r, t, flat = false, arc = tau) =>
  piece(new TorusGeometry(r, t, 5, 16, arc), c, x, y, z, 1, 1, 1, 0, 0, flat ? Math.PI / 2 : 0)

function save(name) {
  const g = new GlbWriter('Tidechime')
  const primitives = []
  for (const [lit, { pos, norm, rgb, indices }] of pieces) {
    const material = g.json.materials.length
    g.json.materials.push({
      name: lit ? 'Lamplight' : 'Paint',
      pbrMetallicRoughness: { roughnessFactor: 0.85, metallicFactor: 0 },
      ...(lit ? { extensions: { KHR_materials_unlit: {} } } : {}),
    })
    if (lit) g.json.extensionsUsed = ['KHR_materials_unlit']
    primitives.push({
      material,
      attributes: {
        POSITION: g.accessor(new Float32Array(pos), 'VEC3', FLOAT, { minmax: true }),
        NORMAL: g.accessor(new Float32Array(norm), 'VEC3', FLOAT),
        COLOR_0: g.accessor(new Uint8Array(rgb), 'VEC4', UNSIGNED_BYTE, { normalized: true }),
      },
      indices: g.accessor(new Uint16Array(indices), 'SCALAR', UNSIGNED_SHORT),
    })
  }
  g.json.meshes.push({ name, primitives })
  g.json.scenes[0].nodes.push(g.node({ name, mesh: 0 }))
  writeFileSync(new URL(name + '.glb', dir), g.glb())
  pieces.clear()
}

function lantern(x, y, z) {
  round(dark, x, y, z, 0.21, 0.58, 0.21, 6)
  round(glow, x, y, z, 0.25, 0.4, 0.25, 6)
  round(candle, x, y + 0.08, z, 0.262, 0.09, 0.262, 6)
  round(gold, x, y + 0.32, z, 0.11, 0.08, 0.11, 6)
  round(redString, x, y - 0.41, z, 0.045, 0.29, 0.025, 5)
}
const redString = 'ce4339'
function roof(x, y, z, w, h, d, main) {
  for (let i = 0; i < 4; i++) {
    const r = 1 - i * 0.2
    const e = y + i * h / 4
    piece(new CylinderGeometry((r - 0.19) * 0.71, r * 0.71, h / 4, 4, 1, false, Math.PI / 4),
      main, x, e + h / 8, z, w, 1, d)
    box(i % 2 ? pine : dark, x, e, z, r * w, 0.075, r * d)
  }
  box(main, x, y + h - 0.03, z, w * 0.27, 0.16, d * 0.22)
  box(gold, x, y + h + 0.08, z, w * 0.3, 0.075, d * 0.16)
}
function symbol(id, c, y, z) {
  if (id === 'sun') {
    bud(c, 0, y, z, 0.26, 0.26, 0.11)
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8
      box(c, 0.36 * Math.sin(a), y + 0.36 * Math.cos(a), z, 0.07, 0.13, 0.08, 0, -a)
    }
  } else if (id === 'moon') {
    piece(new TorusGeometry(0.3, 0.094, 5, 14, 4.1), c, 0, y, z, 1, 1, 1, 0, 1.64)
    bud(c, 0.135, y + 0.095, z, 0.075, 0.145, 0.075)
  } else {
    for (const dy of [-0.11, 0.11]) for (let i = -1; i <= 1; i++) {
      box(c, 0.23 * i, y + dy, z, 0.305, 0.09, 0.08, 0, i === 0 ? 0.57 : -0.57)
    }
  }
}
for (const [id, c, light] of stops) {
  // A bell with a flared bronze skirt and a painted stave on either side.
  round(slate, 0, 0.11, 0, 1.4, 0.22, 1.34, 10)
  round(wood, 0, 0.23, 0, 1.18, 0.1)
  for (const x of [-1, 1]) {
    box(burgundy, x, 1.46, 0, 0.24, 2.9, 0.29)
    box(c, x, 1.68, 0.13, 0.18, 2.08, 0.09)
    for (const y of [0.48, 0.71, 2.6]) box(gold, x, y, 0, 0.32, 0.12, 0.4)
    lantern(x * 1.44, 2.3, 0)
  }
  box(oak, 0, 2.71, 0, 3.25, 0.2, 0.25)
  box(gold, 0, 2.87, 0, 3.45, 0.11, 0.3)
  roof(0, 2.97, 0, 3.76, 0.92, 1.76, c)
  bud(gold, 0, 4.15, 0, 0.14, 0.25, 0.14)
  hoop(gold, 0, 2.33, 0, 0.23, 0.06)
  round(brass, 0, 1.62, 0, 0.62, 1.13, 0.42, 12)
  round(gold, 0, 2.14, 0, 0.45, 0.2, 0.22)
  round(gold, 0, 1, 0, 0.76, 0.27, 0.6)
  round(dark, 0, 0.86, 0, 0.77, 0.08, 0.76)
  bud(gold, 0, 0.72, 0, 0.2, 0.22, 0.2)
  round(c, 0, 1.62, 0, 0.49, 1.02, 0.49, 12, 0, 0, Math.PI / 2)
  symbol(id, light, 1.62, 0.59)
  save(id + '-bell')

  // The same emblem on a low drum on the pier.
  round(dark, 0, 0.31, 0, 0.67, 0.58, 0.55)
  round(gold, 0, 0.54, 0, 0.64, 0.09)
  round(c, 0, 0.85, 0, 0.61, 0.44, 0.62)
  round(dark, 0, 1.09, 0, 0.66, 0.12)
  round(c, 0, 1.18, 0, 0.61, 0.12)
  const disk = new CylinderGeometry(0.55, 0.55, 0.13, 12)
  piece(disk, c, 0, 0.86, 0.56, 1, 1, 1, 0, 0, Math.PI / 2)
  symbol(id, light, 0.86, 0.64)
  hoop(gold, 0, 0.86, 0.64, 0.51, 0.04)
  save(id + '-drum')
}

for (const [r, name] of [[7.25, 'harbor'], [4.6, 'islet']]) {
  round(slate, 0, -1.2, 0, r * 1.06, 2.22, r, 20)
  round(grass, 0, -0.12, 0, r + 0.02, 0.24, r, 24)
  round('e0b574', 0, 0.01, 0, r * 0.49, 0.02, r * 0.49, 16)
  for (let i = 0; i < 26; i++) {
    const a = i * tau / 26
    const x = r * Math.sin(a), z = r * Math.cos(a)
    stoneAt(pick([slate, pine, stone]), x, -0.97, z, 0.62 + rand(0.64), 0.8 + rand(0.31), 0.62 + rand(0.64), a, rand(0.3))
  }
  for (let i = 0; i < 18; i++) {
    const a = (i + 0.27) * tau / 18, l = (0.5 + rand(0.28)) * r
    const x = l * Math.sin(a), z = l * Math.cos(a)
    if (Math.abs(x) < 1.7 || Math.abs(z) < 1.7) continue
    for (let k = 0; k < 5; k++) {
      const u = x + rand(0.75), v = z + rand(0.75)
      bud(pick(['b4be52', '358268', mint]), u, 0.14, v, 0.17, 0.2 + rand(0.24), 0.17, a, rand(0.5))
      if (k % 2 === 1) bud(pick([cream, coral, gold]), u, 0.36, v, 0.123, 0.123, 0.123)
    }
  }
  save(name)
}

// A path of shell pavers and a cedar footbridge. Local Z is along the walk.
for (let j = 0; j < 5; j++) {
  const z = j * 0.87 - 1.74
  for (const x of [-0.45, 0.45]) box(pick(['d8b18c', 'e4c299', 'e7ba82']), x, 0.025, z, 0.87, 0.065, 0.83, rand(0.05))
}
save('shell-path')
for (let i = 0; i < 15; i++) box(i % 3 === 0 ? 'eaaa71' : oak, 0, -0.05, (i - 7) / 3, 3, 0.17, 0.318)
for (const x of [-1.36, 1.36]) {
  for (const z of [-2.26, 0, 2.26]) {
    round(wood, x, -0.48, z, 0.14, 3.15, 0.14, 6)
    round(sand, x, 1.12, z, 0.165, 0.12, 0.16, 6)
    if (z === 0) lantern(x, 1.49, z)
  }
  box(wood, x, 0.86, 0, 0.16, 0.13, 4.65)
  box(gold, x, 0.92, 0, 0.1, 0.05, 4.65)
  box(burgundy, x, 0.37, 0, 0.11, 0.1, 4.65)
}
save('bridge')

// Hillside cottages, cedar boughs and the watchtower past the harbor.
for (const [name, shingles] of [['salt-house', lagoon], ['tea-house', redString]]) {
  box(burgundy, 0, 0.24, 0, 3.3, 0.48, 2.95)
  box(cream, 0, 1.43, 0, 3.1, 2.1, 2.7)
  for (const x of [-1.55, 1.55, -0.52, 0.52]) box(wood, x, 1.52, 1.36, 0.14, 2.35, 0.13)
  for (const x of [-1, 1]) {
    box(wood, x, 1.48, 1.38, 0.82, 1.12, 0.075)
    box(glow, x, 1.48, 1.43, 0.74, 0.99, 0.04)
    box(wood, x, 1.48, 1.46, 0.055, 1, 0.04)
    box(wood, x, 1.66, 1.46, 0.8, 0.055, 0.04)
    box(wood, x * 1.56, 1.52, 0, 0.06, 1.04, 1.32)
    box(candle, x * 1.6, 1.52, 0, 0.03, 0.96, 1.2)
    for (const z of [-0.29, 0.29]) box(wood, x * 1.65, 1.52, z, 0.06, 1, 0.06)
  }
  box(wood, 0, 1.11, 1.42, 0.94, 1.82, 0.12)
  box(pine, 0, 1.09, 1.49, 0.76, 1.69, 0.06)
  box(oak, 0, 0.15, 1.63, 1.41, 0.29, 0.76)
  roof(0, 2.38, 0, 4.3, 1.48, 3.88, shingles)
  box(burgundy, 0.87, 3.47, -0.53, 0.47, 1.31, 0.53)
  box(stone, 0.87, 4.17, -0.53, 0.56, 0.17, 0.62)
  lantern(0, 2.02, 1.81)
  save(name)
}
round('c27d70', 0, 3, 0, 1.69, 6, 1.04, 8)
for (let i = 0; i < 3; i++) round(sand, 0, i * 2 + 0.78, 0, 1.69 - i * 0.205, 1.02, 1.59 - i * 0.205, 8)
round(pine, 0, 6.2, 0, 1.75, 0.47, 1.8, 8)
round(candle, 0, 7.1, 0, 1, 1.45, 1, 8)
for (let i = 0; i < 8; i++) round(wood, 1.08 * Math.sin(i * tau / 8), 7.1, 1.08 * Math.cos(i * tau / 8), 0.085, 1.65)
round(lagoon, 0, 8.43, 0, 1.63, 1.37, 0.11, 8)
bud(gold, 0, 9.31, 0, 0.18, 0.42, 0.18)
save('tower')

for (const [id, colors] of [['maple', ['cc4641', 'eb6640', 'f08544', 'ffac4d']], ['willow', ['134c5d', '175c69', '258777', '47a67f']]]) {
  round(wood, 0, 1.35, 0, 0.34, 2.7, 0.17, 7)
  for (let i = 0; i < 5; i++) {
    const a = i * tau / 5
    const x = Math.cos(a), z = -Math.sin(a)
    const y = 2.5 + rand(0.54)
    round(wood, x * 0.39, y - 0.79, z * 0.39, 0.13, 1.6, 0.085, 6, a, -0.87)
    stoneAt(colors[i % 2], x * 0.87, y, z * 0.87, 1.12, 0.94, 1.11, a)
    stoneAt(colors[2], x * 0.83, y + 0.46, z * 0.83, 0.91, 0.84, 1.09, a + 0.29)
  }
  stoneAt(colors[3], 0.21, 3.96, 0.1, 1.59, 1.08, 1.36, 1.02)
  save(id)
}

round(burgundy, 0, 1.22, 0, 0.105, 2.44, 0.1, 6)
box(wood, 0.27, 2.45, 0, 1.07, 0.16, 0.19)
box(gold, 0, 2.64, 0, 0.18, 0.22, 0.19)
lantern(0.53, 2.1, 0)
save('lamp')

// The ferry arrives with a square sail, lamps, striped canopy and pennant.
for (let i = -3; i <= 3; i++) {
  const w = 2.34 - 0.117 * i * i
  const z = i * 0.64
  box(burgundy, 0, -0.06, z, w - 0.28, 0.59, 0.65)
  box(oak, 0, 0.18, z, w, 0.14, 0.65)
  for (const x of [-1, 1]) {
    box(redString, x * (w / 2 - 0.08), 0.31, z, 0.18, 0.36, 0.65)
    box(gold, x * (w / 2 - 0.08), 0.52, z, 0.19, 0.075, 0.65)
  }
}
round(wood, 0, 2.47, 0.12, 0.097, 4.68, 0.078, 8)
for (let j = 0; j < 7; j++) {
  const r = 0.85 + 0.38 * Math.sin(j * Math.PI / 7)
  box(j % 2 ? coral : cream, 0, 2.01 + j * 0.34, 0.29 + 0.32 * Math.sin(j * Math.PI / 7), 2 * r, 0.35, 0.13)
}
box(gold, 0.43, 4.64, 0.09, 0.86, 0.36, 0.06)
roof(0, 1.28, -1.17, 2.6, 0.67, 2.1, sea)
for (const x of [-0.83, 0.83]) {
  for (const z of [-1.74, -0.54]) round(wood, x, 0.8, z, 0.065, 1.27)
  lantern(x, 0.96, -0.27)
}
save('ferry')

for (let i = -3; i <= 3; i++) {
  const r = 1.62 + rand(1.79)
  stoneAt(pick([slate, '655678', pine]), i * 2.24, 0, rand(1.57), r, 2.26 + rand(8), r, rand(1), rand(0.23))
}
save('headland')

// Thin flecks of foam, batched in one model. The game slides it back and forth.
for (let i = 0; i < 109; i++) {
  const x = rand(54) - 27, z = rand(50) - 25
  box(pick([lagoon, '64b7be', '9bcbcb']), x, 0, z, rand(0.79) + 0.23, 0.008, rand(0.05) + 0.025, -0.17)
}
save('ripples')
