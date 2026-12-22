#!/usr/bin/env node
/**
 * Gear for trying gear on characters (docs/design/2026-12-10-gear.md): writes into a project
 *
 *   assets/gear/...            worn looks: an iron helmet, chain mail and boots drawn over the parts of
 *                              Lantern platformer's hero (side view) and of the top-down Ranger (a drawing per
 *                              facing, as sprite sheets named by facing), a sword and a shield held by
 *                              their grip, and small 3D models (helmet, sword) for 3D characters
 *   data/weapons.data.json     Weapons with Worn look, Worn colors (a gold sword recolored from the iron
 *   data/armor.data.json       one) and Worn model; Armor likewise
 *   data/equipment.inventory.json   Equipment: Head, Body, Feet, Main hand, Off hand, Ring (not shown)
 *
 *   node scripts/make-gear-demo.mjs <project folder> [--ranger]   (--ranger: also writes the top-down
 *                                                                  Ranger into assets/ranger)
 *
 * Existing files are overwritten: use it on a copy (a demo copy, a fresh project), never on a game you keep.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const project = resolve(process.argv[2] ?? '')
if (!process.argv[2]) {
  console.error('Usage: node scripts/make-gear-demo.mjs <project folder> [--ranger]')
  process.exit(1)
}
const withRanger = process.argv.includes('--ranger')

// --- PNG --------------------------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (buf) => {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
/** A PNG from drawings (rows of palette keys, '.' clear) side by side, each at its own size. */
function png(frames, palette) {
  const sizes = frames.map((rows) => [Math.max(...rows.map((r) => r.length)), rows.length])
  const xs = sizes.reduce((acc, [w], i) => [...acc, (acc[i] ?? 0) + w], [0])
  const width = xs[frames.length]
  const height = Math.max(...sizes.map(([, h]) => h))
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const raw = Buffer.alloc(height * (1 + width * 4))
  frames.forEach((rows, f) => {
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const ch = row[x]
        if (ch === '.') continue
        const hex = palette[ch]
        if (!hex) throw new Error(`no color for "${ch}"`)
        const o = y * (1 + width * 4) + 1 + (xs[f] + x) * 4
        raw[o] = parseInt(hex.slice(1, 3), 16)
        raw[o + 1] = parseInt(hex.slice(3, 5), 16)
        raw[o + 2] = parseInt(hex.slice(5, 7), 16)
        raw[o + 3] = 255
      }
    })
  })
  const bytes = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
  return { bytes, rects: sizes.map(([w, h], i) => ({ x: xs[i], y: 0, width: w, height: h })) }
}

const out = (rel, data) => {
  const path = join(project, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}
const json = (value) => JSON.stringify(value, null, 2) + '\n'

/**
 * A look: one picture (name ''), or a sprite sheet with a drawing per name (a facing, a part), each at
 * its own size (list frames, named), animations named the same (how Pixel Studio exports them).
 */
function look(name, drawings, palette, pivot = [0.5, 0.5]) {
  const names = Object.keys(drawings)
  const { bytes, rects } = png(Object.values(drawings), palette)
  out(`assets/gear/${name}.png`, bytes)
  if (names.length === 1 && names[0] === '' && pivot[0] === 0.5 && pivot[1] === 0.5) return `assets/gear/${name}.png`
  const frames = rects.map((r, i) => ({ name: names[i] || 'look', ...r }))
  const animations = Object.fromEntries(names.filter(Boolean).map((n) => [n, { frames: [n], fps: 1, loop: false }]))
  out(`assets/gear/${name}.sprite.json`, json({ format: 'foliage.sprite', version: 1, image: `${name}.png`, pixelsPerUnit: 16, filter: 'pixel', pivot, frames: { type: 'list', frames }, animations }))
  return `assets/gear/${name}.sprite.json`
}

const STEEL = { w: '#c8d0e0', W: '#8a90a8', d: '#5a6078', g: '#d8a94e', b: '#6b4532', r: '#a83a32' }

// --- Lantern platformer's hero (side view, 24 px): drawn over its head (7x8), torso (7x7) and feet (3x2) ----------

const heroHelmet = look('hero-helmet', { '': ['.wwwww.', 'wwwwwwW', 'wwwwwWW', 'WWWWWWd', 'dd.....', 'dd.....', 'd......', '.......'] }, STEEL)
const heroMail = look('hero-mail', { '': ['.WwWwW.', '.wWwWw.', '.WwWwW.', '.wWwWd.', '.......', '.......', '.......'] }, STEEL)
const heroBoots = look('hero-boots', { '': ['WWd', 'ddd'] }, STEEL)

// --- the top-down Ranger (24x30): head 10x9, body 8x8 / 6x8 (side) / 7x8 (three-quarter), legs 3x5 ---------------------

const rangerHelmet = look('ranger-helmet', {
  down: ['..WWWWWW..', '.WwwwwwwW.', 'WwwwwwwwwW', 'WddddddddW', 'W........W', 'W........W', '..........', '..........', '..........'],
  up: ['..WWWWWW..', '.WwwwwwwW.', 'WwwwwwwwwW', 'WwwwwwwwwW', 'WwwwwwwwwW', 'WddddddddW', '.WWWWWWWW.', '..........', '..........'],
  right: ['..WWWWW...', '.WwwwwwW..', 'WwwwwwwwW.', 'WwwwwddddW', 'Wwwd......', 'Wwwd......', '.Ww.......', '..........', '..........'],
  'down-right': ['..WWWWWW..', '.WwwwwwwW.', 'WwwwwwwwwW', 'Wwdddddddd', 'Wd........', 'Wd........', '..........', '..........', '..........'],
  'up-right': ['..WWWWWW..', '.WwwwwwwW.', 'WwwwwwwwwW', 'WwwwwwwwwW', 'WwwwwwwwdW', 'Wdddddddd.', '.WWWWWWW..', '..........', '..........'],
}, STEEL, [0.5, 0.5])
const rangerMail = look('ranger-mail', {
  down: ['.WwWwW..', 'WwWwWwWW', 'wWwWwWwW', 'WwWwWwWd', '........', '........', '........', '........'],
  up: ['.WwWwW..', 'WwWwWwWW', 'wWwWwWwW', 'WwWwWwWd', '........', '........', '........', '........'],
  right: ['.WwWw.', 'WwWwWW', 'wWwWwW', 'WwWwWd', '......', '......', '......', '......'],
  'down-right': ['.WwWwW.', 'WwWwWwW', 'wWwWwWw', 'WwWwWwd', '.......', '.......', '.......', '.......'],
  'up-right': ['.WwWwW.', 'WwWwWwW', 'wWwWwWw', 'WwWwWwd', '.......', '.......', '.......', '.......'],
}, STEEL)
const rangerBoots = look('ranger-boots', { '': ['...', '...', '...', 'WWd', 'ddd'] }, STEEL)

// --- held things: drawn upright, the grip at the sheet's pivot -------------------------------------------

const sword = look('sword', { '': ['.w.', '.w.', '.w.', '.w.', '.w.', '.W.', 'ggg', '.b.', '.b.'] }, STEEL, [0.5, 0.17])
const greatAxe = look('great-axe', { '': ['WWw..', 'Wwwb.', 'WWwb.', '..b..', '..b..', '..b..', '..b..', '..b..', '..b..', '..d..'] }, STEEL, [0.5, 0.15])
const shield = look('shield', { '': ['.WWWW.', 'WrrrrW', 'WrggrW', 'WrrrrW', '.WrrW.', '..WW..'] }, STEEL)

// --- 3D: small models for 3D characters ---------------------------------------------------------------------

/** A GLB with boxes ({ at, size, color }), meters. */
function glb(boxes) {
  const materials = []
  const primitives = []
  const views = []
  const accessors = []
  const parts = []
  let offset = 0
  const push = (buf) => {
    const pad = (4 - (buf.length % 4)) % 4
    const padded = Buffer.concat([buf, Buffer.alloc(pad)])
    parts.push(padded)
    const view = { buffer: 0, byteOffset: offset, byteLength: buf.length }
    offset += padded.length
    views.push(view)
    return views.length - 1
  }
  boxes.forEach((box, bi) => {
    const p = []
    const n = []
    const idx = []
    const [cx, cy, cz] = box.at
    const [sx, sy, sz] = box.size.map((v) => v / 2)
    const faces = [
      [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
      [[-1, 0, 0], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]]],
      [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
      [[0, -1, 0], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]]],
      [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
      [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
    ]
    for (const [normal, corners] of faces) {
      const base = p.length / 3
      for (const [x, y, z] of corners) {
        p.push(cx + x * sx, cy + y * sy, cz + z * sz)
        n.push(...normal)
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    const pos = Buffer.from(new Float32Array(p).buffer)
    const nor = Buffer.from(new Float32Array(n).buffer)
    const ind = Buffer.from(new Uint16Array(idx).buffer)
    const min = [0, 1, 2].map((k) => Math.min(...p.filter((_, i) => i % 3 === k)))
    const max = [0, 1, 2].map((k) => Math.max(...p.filter((_, i) => i % 3 === k)))
    accessors.push({ bufferView: push(pos), componentType: 5126, count: p.length / 3, type: 'VEC3', min, max })
    const pa = accessors.length - 1
    accessors.push({ bufferView: push(nor), componentType: 5126, count: n.length / 3, type: 'VEC3' })
    const na = accessors.length - 1
    accessors.push({ bufferView: push(ind), componentType: 5123, count: idx.length, type: 'SCALAR' })
    const ia = accessors.length - 1
    const c = box.color
    materials.push({ name: box.name ?? `part${bi}`, pbrMetallicRoughness: { baseColorFactor: [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255, 1], metallicFactor: box.metal ?? 0.6, roughnessFactor: 0.4 } })
    primitives.push({ attributes: { POSITION: pa, NORMAL: na }, indices: ia, material: bi })
  })
  const bin = Buffer.concat(parts)
  const doc = { asset: { version: '2.0', generator: 'Foliage make-gear-demo' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Gear' }], meshes: [{ primitives }], materials, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] }
  let text = Buffer.from(JSON.stringify(doc))
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)])
  const total = 12 + 8 + text.length + 8 + bin.length
  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(total, 8)
  const jh = Buffer.alloc(8)
  jh.writeUInt32LE(text.length, 0)
  jh.write('JSON', 4, 'ascii')
  const bh = Buffer.alloc(8)
  bh.writeUInt32LE(bin.length, 0)
  bh.write('BIN\0', 4, 'ascii')
  return Buffer.concat([header, jh, text, bh, bin])
}
// A helmet sits on the head bone (its origin at the base of the skull); a sword's grip is at its origin, the blade along +Y.
out('assets/gear/helmet.glb', glb([
  { name: 'Steel', at: [0, 0.2, -0.01], size: [0.24, 0.13, 0.26], color: '#9aa3b8' },
  { name: 'Crest', at: [0, 0.29, -0.01], size: [0.03, 0.06, 0.24], color: '#a83a32', metal: 0 },
  { name: 'Brim', at: [0, 0.14, -0.01], size: [0.26, 0.02, 0.28], color: '#6d7488' },
  { name: 'Cheeks', at: [0, 0.1, -0.06], size: [0.25, 0.08, 0.14], color: '#8a92a8' },
]))
out('assets/gear/sword.glb', glb([
  { name: 'Grip', at: [0, 0, 0], size: [0.03, 0.12, 0.03], color: '#6b4532', metal: 0 },
  { name: 'Guard', at: [0, 0.07, 0], size: [0.16, 0.025, 0.04], color: '#d8a94e' },
  { name: 'Blade', at: [0, 0.42, 0], size: [0.05, 0.66, 0.012], color: '#d8dde8' },
]))

// --- the Ranger itself (top-down) ---------------------------------------------------------------------------

if (withRanger) execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', join(root, 'scripts', 'make-topdown-ranger.mjs'), join(project, 'assets', 'ranger')], { stdio: 'inherit' })

// --- game data -----------------------------------------------------------------------------------------------

const worn = { key: 'worn', label: 'Worn look', type: 'asset', kind: 'image', description: 'How it looks on a character: a picture, or a sprite sheet with a drawing per facing. Empty: its picture.' }
const wornColors = { key: 'wornColors', label: 'Worn colors', type: 'list', fields: [{ key: 'from', label: 'From', type: 'color' }, { key: 'to', label: 'To', type: 'color' }] }
const wornModel = { key: 'wornModel', label: 'Worn model', type: 'asset', kind: 'model', description: 'How it looks on a 3D character (attached to a bone).' }
const fields = (extra) => [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'picture', label: 'Picture', type: 'asset', kind: 'image' },
  worn,
  wornColors,
  wornModel,
  ...extra,
]
const GOLD = [{ from: '#c8d0e0', to: '#f0d060' }, { from: '#8a90a8', to: '#c09030' }]
out('data/weapons.data.json', json({
  format: 'foliage.data', version: 1, name: 'Weapons', one: 'weapon', icon: 'sword', stack: 1,
  fields: fields([{ key: 'kind', label: 'Kind', type: 'choice', options: ['sword', 'axe', 'shield'] }, { key: 'attack', label: 'Attack', type: 'number', min: 0, max: 99, whole: true }]),
  rows: [
    { id: 'iron-sword', name: 'Iron sword', picture: 'assets/gear/sword.png', worn: sword, wornColors: [], wornModel: 'assets/gear/sword.glb', kind: 'sword', attack: 5 },
    { id: 'gold-sword', name: 'Gold sword', picture: 'assets/gear/sword.png', worn: sword, wornColors: GOLD, wornModel: 'assets/gear/sword.glb', kind: 'sword', attack: 8 },
    { id: 'great-axe', name: 'Great axe', picture: 'assets/gear/great-axe.png', worn: greatAxe, wornColors: [], wornModel: '', kind: 'axe', attack: 11 },
    { id: 'round-shield', name: 'Round shield', picture: 'assets/gear/shield.png', worn: shield, wornColors: [], wornModel: '', kind: 'shield', attack: 0 },
  ],
}))
out('data/armor.data.json', json({
  format: 'foliage.data', version: 1, name: 'Armor', one: 'armor piece', icon: 'shield', stack: 1,
  fields: fields([{ key: 'part', label: 'Worn on', type: 'choice', options: ['head', 'body', 'feet'] }, { key: 'defense', label: 'Defense', type: 'number', min: 0, max: 99, whole: true }]),
  rows: [
    { id: 'iron-helmet', name: 'Iron helmet', picture: 'assets/gear/hero-helmet.png', worn: heroHelmet, wornColors: [], wornModel: 'assets/gear/helmet.glb', part: 'head', defense: 2 },
    { id: 'gold-helmet', name: 'Gold helmet', picture: 'assets/gear/hero-helmet.png', worn: heroHelmet, wornColors: GOLD, wornModel: 'assets/gear/helmet.glb', part: 'head', defense: 3 },
    { id: 'ranger-helm', name: 'Ranger helm', picture: 'assets/gear/ranger-helmet.png', worn: rangerHelmet, wornColors: [], wornModel: '', part: 'head', defense: 2 },
    { id: 'chain-mail', name: 'Chain mail', picture: 'assets/gear/hero-mail.png', worn: heroMail, wornColors: [], wornModel: '', part: 'body', defense: 4 },
    { id: 'ranger-mail', name: 'Ranger mail', picture: 'assets/gear/ranger-mail.png', worn: rangerMail, wornColors: [], wornModel: '', part: 'body', defense: 4 },
    { id: 'iron-boots', name: 'Iron boots', picture: 'assets/gear/hero-boots.png', worn: heroBoots, wornColors: [], wornModel: '', part: 'feet', defense: 1 },
    { id: 'ranger-boots', name: 'Ranger boots', picture: 'assets/gear/ranger-boots.png', worn: rangerBoots, wornColors: [], wornModel: '', part: 'feet', defense: 1 },
  ],
}))
const slot = (id, name, takes, shows) => ({ id, name, takes, ...(shows ? { shows } : {}) })
out('data/equipment.inventory.json', json({
  format: 'foliage.inventory', version: 1, name: 'Equipment', icon: 'shirt', spaces: 12, holds: [],
  slots: [
    slot('head', 'Head', { tables: ['armor'], field: 'part', is: ['head'] }, 'head'),
    slot('body', 'Body', { tables: ['armor'], field: 'part', is: ['body'] }, 'body'),
    slot('feet', 'Feet', { tables: ['armor'], field: 'part', is: ['feet'] }, 'feet'),
    slot('main-hand', 'Main hand', { tables: ['weapons'], field: 'kind', is: ['sword', 'axe'] }, 'main-hand'),
    slot('off-hand', 'Off hand', { tables: ['weapons'], field: 'kind', is: ['shield'] }, 'off-hand'),
    slot('ring', 'Ring', { tables: ['armor'] }, ''),
  ],
  stats: [{ field: 'defense', how: 'add' }, { field: 'attack', how: 'add' }],
  start: [],
}))
console.log(`Gear written into ${project}${withRanger ? ' (with the Ranger in assets/ranger)' : ''}.`)
