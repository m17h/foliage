#!/usr/bin/env node
/**
 * Gear for characters baked from 3D (docs/design/2026-12-10-baked-gear.md): writes into a project
 *
 *   assets/models/ranger.glb          the bake test ranger without its sword, cape and scarf (their bones
 *                                     stay and move), to dress in gear
 *   assets/models/ranger.motion.json  where its gear sits (`gear`: bones, offsets, turns)
 *   assets/gear3d/helmet.glb          an iron helmet (rigid, on the head)
 *   assets/gear3d/sword.glb           a sword, grip at the origin, blade along +Y (rigid, in the right hand)
 *   assets/gear3d/shield.glb          a round shield facing +X (rigid, on the left hand: the far side in profile)
 *   assets/gear3d/cape.glb            a cape skinned to the ranger's own cape bones (it swings with them)
 *   data/armor.data.json, data/weapons.data.json, data/equipment.inventory.json
 *   assets/sprites/ranger-side.bake.json      side view, one facing
 *   assets/sprites/ranger-topdown.bake.json   top-down, 8 facings
 *
 *   node scripts/make-baked-gear-demo.mjs <project folder> [--no-recipes]
 *
 * Existing files are overwritten: use it on a copy or a fresh project, never on a game you keep.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { BONES, Gltf, Shapes, buildRanger, materialOf, primitives } from './make-bake-models.mjs'

const project = resolve(process.argv[2] ?? '')
if (!process.argv[2]) {
  console.error('Usage: node scripts/make-baked-gear-demo.mjs <project folder> [--no-recipes]')
  process.exit(1)
}
const FLOAT = 5126
const out = (rel, data) => {
  const path = join(project, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}
const json = (v) => JSON.stringify(v, null, 2) + '\n'

/** A rigid model: one node per named piece (pieces are separate parts in the bake: a blade stays thin). */
function rigid(pieces) {
  const gltf = new Gltf()
  const mats = new Map()
  const mat = (hex, extra) => {
    const key = hex + JSON.stringify(extra ?? {})
    if (!mats.has(key)) mats.set(key, materialOf(gltf, `m${mats.size}`, hex, extra))
    return mats.get(key)
  }
  const nodes = []
  for (const piece of pieces) {
    const shapes = new Shapes()
    for (const b of piece.boxes) shapes.box(mat(b.color, b.metal ? { metal: 0.6, rough: 0.35 } : undefined), b.at, b.size, 0, b.opts ?? {})
    gltf.json.meshes.push({ name: piece.name, primitives: primitives(gltf, shapes, false) })
    nodes.push(gltf.node({ name: piece.name, mesh: gltf.json.meshes.length - 1 }))
  }
  gltf.json.scenes[0].nodes = nodes
  return gltf.glb()
}

const STEEL = '#b4bfcc'
const STEEL_DARK = '#6f7a8c'
const GOLD = '#d6a63c'
const LEATHER = '#6b4428'

// Helmet: centered on the head's middle (the ranger's sidecar puts it there), a dome over the hair, a rim,
// a nose guard, a neck guard and a red crest.
const helmet = rigid([
  {
    name: 'Helmet',
    boxes: [
      { color: STEEL_DARK, at: [0, 0.07, -0.01], size: [0.41, 0.07, 0.41], opts: { bevel: 1 }, metal: true },
      { color: STEEL, at: [0, 0.15, -0.01], size: [0.4, 0.1, 0.4], opts: { bevel: 1, taper: 0.9 }, metal: true },
      { color: STEEL, at: [0, 0.225, -0.01], size: [0.36, 0.07, 0.36], opts: { bevel: 1, taper: 0.72 }, metal: true },
      { color: STEEL, at: [0, 0.275, -0.01], size: [0.26, 0.05, 0.26], opts: { bevel: 1, taper: 0.45 }, metal: true },
      { color: STEEL_DARK, at: [0, 0.03, 0.2], size: [0.045, 0.13, 0.03], metal: true },
      { color: STEEL, at: [0, 0.0, -0.18], size: [0.36, 0.13, 0.05], opts: { taper: 1.1 }, metal: true },
    ],
  },
  { name: 'Crest', boxes: [{ color: '#c23b3b', at: [0, 0.32, -0.04], size: [0.05, 0.09, 0.32], opts: { taper: 0.8 } }] },
])

// Sword: the grip at the origin, the blade up (+Y), flat side facing ±Z.
const sword = rigid([
  { name: 'SwordGrip', boxes: [{ color: LEATHER, at: [0, 0.0, 0], size: [0.036, 0.12, 0.036] }] },
  { name: 'SwordPommel', boxes: [{ color: GOLD, at: [0, -0.075, 0], size: [0.055, 0.045, 0.055], opts: { bevel: 1 }, metal: true }] },
  { name: 'SwordGuard', boxes: [{ color: GOLD, at: [0, 0.07, 0], size: [0.22, 0.032, 0.05], metal: true }] },
  { name: 'SwordBlade', boxes: [{ color: STEEL, at: [0, 0.4, 0], size: [0.062, 0.62, 0.014], opts: { taper: 0.35 }, metal: true }] },
])

// Shield: a round face looking along +X (outward from a left hand), wood with an iron rim, band and a gold boss.
const disc = (x, radius, thick) => ({ size: [radius * 2, thick, radius * 2], at: [x, 0, 0], opts: { bevel: 1, rot: [0, 0, 90] } })
const shield = rigid([
  { name: 'ShieldRim', boxes: [{ color: STEEL_DARK, ...disc(0.045, 0.225, 0.025), metal: true }] },
  { name: 'ShieldFace', boxes: [{ color: '#8c5a30', ...disc(0.06, 0.2, 0.03) }] },
  { name: 'ShieldBand', boxes: [{ color: STEEL, at: [0.077, 0, 0], size: [0.012, 0.4, 0.05], metal: true }] },
  { name: 'ShieldBoss', boxes: [{ color: GOLD, ...disc(0.085, 0.06, 0.03), metal: true }] },
])

// Cape: skinned to the ranger's own Cape and CapeLow bones (same names and rest pose), so it swings exactly as
// the ranger's own cape did, in every clip.
function cape() {
  const gltf = new Gltf()
  const names = ['Root', 'Hips', 'Spine', 'Chest', 'Cape', 'CapeLow']
  const bones = BONES.filter((b) => names.includes(b.name))
  const index = new Map(bones.map((b, i) => [b.name, i]))
  const world = []
  bones.forEach((b, i) => {
    const parent = b.parent ? world[index.get(b.parent)] : [0, 0, 0]
    world[i] = [parent[0] + b.at[0], parent[1] + b.at[1], parent[2] + b.at[2]]
  })
  const nodeOf = bones.map((b) => gltf.node({ name: b.name, translation: b.at }))
  bones.forEach((b, i) => {
    const children = bones.map((c, j) => (c.parent === b.name ? nodeOf[j] : -1)).filter((j) => j >= 0)
    if (children.length) gltf.json.nodes[nodeOf[i]].children = children
  })
  const w = (name) => world[index.get(name)]
  const at = (bone, dx, dy, dz) => [w(bone)[0] + dx, w(bone)[1] + dy, w(bone)[2] + dz]
  const m = { cloth: materialOf(gltf, 'Cloth', '#2f4f9e'), lining: materialOf(gltf, 'Lining', '#1f3270'), trim: materialOf(gltf, 'Trim', GOLD, { metal: 0.5, rough: 0.4 }) }
  const s = new Shapes()
  s.box(m.trim, at('Chest', 0, 0.17, -0.05), [0.3, 0.05, 0.17], index.get('Chest'))
  s.box(m.cloth, at('Cape', 0, -0.15, -0.035), [0.44, 0.34, 0.03], index.get('Cape'), { taper: 0.82 })
  s.box(m.lining, at('Cape', 0, -0.15, -0.012), [0.4, 0.3, 0.012], index.get('Cape'), { taper: 0.82 })
  s.box(m.cloth, at('CapeLow', 0, -0.15, -0.035), [0.5, 0.32, 0.03], index.get('CapeLow'), { taper: 0.9 })
  s.box(m.trim, at('CapeLow', 0, -0.31, -0.035), [0.5, 0.035, 0.034], index.get('CapeLow'))
  gltf.json.meshes.push({ name: 'Cape', primitives: primitives(gltf, s, true) })
  const ibm = new Float32Array(bones.length * 16)
  bones.forEach((_, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -world[i][0], -world[i][1], -world[i][2], 1], i * 16))
  gltf.json.skins = [{ name: 'CapeSkin', inverseBindMatrices: gltf.accessor(ibm, 'MAT4', FLOAT), joints: nodeOf, skeleton: nodeOf[0] }]
  gltf.json.scenes[0].nodes = [nodeOf[0], gltf.node({ name: 'Cape', mesh: 0, skin: 0 })]
  return gltf.glb()
}

out('assets/models/ranger.glb', buildRanger({ bare: true }))
out('assets/models/ranger.motion.json', json({
  gear: {
    head: { bone: 'Head', at: [0, 0.2, 0.01] },
    'main-hand': { bone: 'Hand.R', at: [0, -0.06, 0.02], rot: [90, 0, 0] },
    'off-hand': { bone: 'Hand.L', at: [0.04, -0.05, 0] },
  },
}))
out('assets/gear3d/helmet.glb', helmet)
out('assets/gear3d/sword.glb', sword)
out('assets/gear3d/shield.glb', shield)
out('assets/gear3d/cape.glb', cape())

const wornModel = { key: 'wornModel', label: 'Worn model', type: 'asset', kind: 'model', description: 'The 3D piece: worn by 3D characters and baked with characters made from 3D.' }
const wornColors = { key: 'wornColors', label: 'Worn colors', type: 'list', fields: [{ key: 'from', label: 'From', type: 'color' }, { key: 'to', label: 'To', type: 'color' }] }
const fields = (extra) => [{ key: 'name', label: 'Name', type: 'text' }, { key: 'picture', label: 'Picture', type: 'asset', kind: 'image' }, wornModel, wornColors, ...extra]
const GOLDEN = [{ from: STEEL, to: '#f0c850' }]
out('data/weapons.data.json', json({
  format: 'foliage.data', version: 1, name: 'Weapons', one: 'weapon', icon: 'sword', stack: 1,
  fields: fields([{ key: 'kind', label: 'Kind', type: 'choice', options: ['sword', 'shield'] }, { key: 'attack', label: 'Attack', type: 'number', min: 0, max: 99, whole: true }]),
  rows: [
    { id: 'iron-sword', name: 'Iron sword', picture: '', wornModel: 'assets/gear3d/sword.glb', wornColors: [], kind: 'sword', attack: 5 },
    { id: 'gold-sword', name: 'Gold sword', picture: '', wornModel: 'assets/gear3d/sword.glb', wornColors: GOLDEN, kind: 'sword', attack: 8 },
    { id: 'round-shield', name: 'Round shield', picture: '', wornModel: 'assets/gear3d/shield.glb', wornColors: [], kind: 'shield', attack: 0 },
  ],
}))
out('data/armor.data.json', json({
  format: 'foliage.data', version: 1, name: 'Armor', one: 'armor piece', icon: 'shield', stack: 1,
  fields: fields([{ key: 'part', label: 'Worn on', type: 'choice', options: ['head', 'back'] }, { key: 'defense', label: 'Defense', type: 'number', min: 0, max: 99, whole: true }]),
  rows: [
    { id: 'iron-helmet', name: 'Iron helmet', picture: '', wornModel: 'assets/gear3d/helmet.glb', wornColors: [], part: 'head', defense: 2 },
    { id: 'royal-cape', name: 'Royal cape', picture: '', wornModel: 'assets/gear3d/cape.glb', wornColors: [], part: 'back', defense: 1 },
  ],
}))
const slot = (id, name, takes, shows) => ({ id, name, takes, ...(shows ? { shows } : {}) })
out('data/equipment.inventory.json', json({
  format: 'foliage.inventory', version: 1, name: 'Equipment', icon: 'shirt', spaces: 12, holds: [],
  slots: [
    slot('head', 'Head', { tables: ['armor'], field: 'part', is: ['head'] }, 'head'),
    slot('back', 'Back', { tables: ['armor'], field: 'part', is: ['back'] }, 'back'),
    slot('main-hand', 'Main hand', { tables: ['weapons'], field: 'kind', is: ['sword'] }, 'main-hand'),
    slot('off-hand', 'Off hand', { tables: ['weapons'], field: 'kind', is: ['shield'] }, 'off-hand'),
  ],
  stats: [{ field: 'defense', how: 'add' }, { field: 'attack', how: 'add' }],
  start: [],
}))
if (!process.argv.includes('--no-recipes')) {
  out('assets/sprites/ranger-side.bake.json', json({ format: 'foliage.bake', version: 1, model: '../models/ranger.glb', view: 'side', directions: 1, height: 44, clips: [{ clip: 'Idle' }, { clip: 'Walk' }, { clip: 'Run' }, { clip: 'Jump' }, { clip: 'Attack' }] }))
  out('assets/sprites/ranger-topdown.bake.json', json({ format: 'foliage.bake', version: 1, model: '../models/ranger.glb', view: 'topdown', directions: 8, height: 36, clips: [{ clip: 'Idle' }, { clip: 'Walk' }, { clip: 'Attack' }] }))
}
console.log(`Baked-gear demo written into ${project}.`)
