#!/usr/bin/env node
/**
 * Draws the Lantern platformer hero as a layered character: each part once, in
 * a neutral pose, without outlines (the composer adds a 1 px outline around
 * the whole character, like the hand-drawn sheet), plus the animations as
 * numbers. Writes PNG parts and `hero.rig.json` into
 * src/test-projects/lantern-platformer/assets/characters/.
 *
 *   node scripts/make-lantern-platformer-rig.mjs
 *
 * The idle, run, jump and fall poses follow the formulas of the original
 * frame-by-frame hero (scripts/make-lantern-platformer-art.mjs): body bob, lean,
 * where each foot and hand is. Feet are placed with IK (`reach`), so the
 * same numbers work for a character with longer legs. Also writes a second
 * character, the Warden, with other proportions, that uses the hero's
 * animations through `use`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
// The engine's own starter motions (Node runs the TypeScript directly: it only uses types from elsewhere).
import { motionsForRig } from '../src/shared/rig/motions.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'src', 'test-projects', 'lantern-platformer', 'assets', 'characters')

const P = {
  outline: '#1c1626',
  skin: '#f4c9a0',
  skinShade: '#d39673',
  hair: '#7a4a32',
  hairDark: '#4f2d22',
  hairLight: '#a0663f',
  coat: '#3b8f86',
  coatDark: '#286660',
  coatLight: '#5fbba8',
  scarf: '#e0473c',
  scarfDark: '#a32f3a',
  scarfLight: '#ff8a5c',
  pants: '#3d3756',
  pantsDark: '#29243d',
  boots: '#6b4532',
  bootsDark: '#45291f',
  belt: '#d8a94e',
  // Extras for the layered version.
  wool: '#4a7bd1',
  woolDark: '#2f559c',
  woolLight: '#7fa8ec',
  hat: '#5b3a8c',
  hatDark: '#3e2766',
  hatLight: '#7f5bb5',
  brass: '#d8a94e',
  brassDark: '#9c6f2c',
  glow: '#fff2b0',
  glowHot: '#ffffff',
  glass: '#ffc95a',
  steel: '#c8d0e0',
  steelDark: '#8a90a8',
  stone: '#7d8096',
  stoneDark: '#565a70',
  stoneLight: '#a7abc0',
  cloak: '#6b3a3a',
  cloakDark: '#4a2626',
  cloakLight: '#8c5050',
  beard: '#d9d4c8',
  beardDark: '#a8a196',
}

// --- images ---------------------------------------------------------------------------

const rgba = (hex) => {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255]
}

/** An image from rows of palette letters ('.' transparent). */
function art(rows, key) {
  const width = Math.max(...rows.map((r) => r.length))
  const height = rows.length
  const data = new Uint8Array(width * height * 4)
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]
      if (ch === '.') continue
      const hex = key[ch]
      if (!hex) throw new Error(`no colour for "${ch}" in ${JSON.stringify(rows)}`)
      data.set(rgba(hex), (y * width + x) * 4)
    }
  })
  return { width, height, data }
}

const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  Buffer.from(data).copy(out, 8)
  let c = 0xffffffff
  for (const b of out.subarray(4, 8 + data.length)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length)
  return out
}
function png({ width, height, data }) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

const written = []
function write(name, image) {
  const path = join(outDir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, png(image))
  written.push(name)
}

// --- hero parts (24 x 24 character, facing right, drawn without outline) -------------

const K = {
  d: P.hairDark, h: P.hair, l: P.hairLight, s: P.skin, k: P.skinShade, o: P.outline,
  c: P.coat, C: P.coatDark, L: P.coatLight, b: P.belt,
  r: P.scarf, R: P.scarfDark, f: P.scarfLight,
  p: P.pants, q: P.pantsDark, t: P.boots, T: P.bootsDark,
  w: P.wool, W: P.woolDark, v: P.woolLight,
  m: P.hat, M: P.hatDark, n: P.hatLight,
  a: P.brass, A: P.brassDark, g: P.glow, G: P.glowHot, y: P.glass,
  e: P.steel, E: P.steelDark,
}

const parts = {
  // Head with hair, face and eye; the neck joint is at the bottom.
  'hero/head.png': ['.ddddd.', 'hhlllhh', 'hhhhhhh', 'hhhhhhl', 'hhsksos', 'hhsssos', 'ddssssk', '..kkkks'],
  'hero/head-blink.png': ['.ddddd.', 'hhlllhh', 'hhhhhhh', 'hhhhhhl', 'hhskss.', 'hhssskk', 'ddssssk', '..kkkks'],
  // Coat: light left edge, dark right edge, belt, flared hem.
  'hero/torso.png': ['.Lcccc.', '.LcccC.', '.LcccC.', '.LcccC.', '.bbbbb.', 'ccccccc', 'CCCCCCC'],
  // Scarf around the neck and its tail in two pieces (they trail and wave).
  'hero/scarf.png': ['rrrrfr', 'RRRRRR'],
  'hero/scarf-tail-1.png': ['Rrr', 'RRR'],
  'hero/scarf-tail-2.png': ['Rrr', 'RRR'],
  // Arms: sleeve and hand, hanging straight down from the shoulder.
  'hero/arm-back.png': ['CC', 'CC', 'CC', 'CC', 'CC', 'kk'],
  'hero/arm-front.png': ['LL', 'LL', 'LL', 'LL', 'LL', 'ss'],
  'hero/arm-front-fist.png': ['LL', 'LL', 'LL', 'LL', 'LL', 'ss', 'k.'],
  // Legs: thigh, shin, boot (the boot points forward).
  'hero/thigh-back.png': ['qq', 'qq', 'qq'],
  'hero/shin-back.png': ['qq', 'qq', 'qq'],
  'hero/foot-back.png': ['TTT', 'TTT'],
  'hero/thigh-front.png': ['pp', 'pp', 'pp'],
  'hero/shin-front.png': ['pp', 'pp', 'pp'],
  'hero/foot-front.png': ['ttT', 'ttt'],
  // Second look: a blue wool scarf, and a pointed hat.
  'hero/scarf-wool.png': ['wwwwvw', 'WWWWWW'],
  'hero/scarf-wool-tail.png': ['Www', 'WWW'],
  'hero/hat.png': ['....M..', '...mmM.', '..nmmM.', '.nmmmmM', 'MMMMMMMM'],
  // Held items (front hand): a lantern and a short sword.
  'hero/lantern.png': ['.A.', 'AaA', 'yGy', 'ygy', 'AaA'],
  'hero/sword.png': ['.G.', '.e.', '.e.', '.e.', '.e.', '.e.', '.E.', 'aaa', '.A.'],
}

// Keyed palette of the rows above; the first character of a key row decides the colour.
for (const [name, rows] of Object.entries(parts)) write(name, art(rows, K))

// --- the hero rig ---------------------------------------------------------------------

const deg = (rad) => Math.round((rad * 180) / Math.PI * 10) / 10
/** Rotation that makes a part hanging straight down point along (dx, dy). */
const hang = (dx, dy) => deg(-Math.atan2(dx, dy))
/** Rotation that makes a part pointing left (a trailing scarf) point along (dx, dy). */
const trail = (dx, dy) => deg(Math.atan2(-dy, -dx))

const heroParts = [
  { name: 'torso', parent: null, image: 'hero/torso.png', pivot: [3, 6], at: [0, -6], order: 30 },
  { name: 'head', parent: 'torso', image: 'hero/head.png', pivot: [3.5, 8], at: [0.5, -7], order: 40, variants: { blink: 'hero/head-blink.png' } },
  // Shown with equip: { hat: 'pointed' } (no image by default).
  { name: 'hat', parent: 'head', image: '', at: [0.5, -6], order: 42, variants: { pointed: { image: 'hero/hat.png', pivot: [4, 5] } } },
  { name: 'scarf', parent: 'torso', image: 'hero/scarf.png', pivot: [3, 1], at: [1, -6], order: 45, variants: { wool: 'hero/scarf-wool.png' } },
  // The tail is a spring chain: it lags, overshoots and settles, blown back while running.
  { name: 'scarfTail1', parent: 'scarf', image: 'hero/scarf-tail-1.png', pivot: [3, 1], at: [-4, 0], rotation: -8, order: 44, variants: { wool: 'hero/scarf-wool-tail.png' }, spring: { stiffness: 0.3, damping: 0.25, gravity: 0.06, drag: 1.2 } },
  { name: 'scarfTail2', parent: 'scarfTail1', image: 'hero/scarf-tail-2.png', pivot: [3, 1], at: [-3, 0], rotation: 4, order: 44, variants: { wool: 'hero/scarf-wool-tail.png' }, points: { end: [0, 1] }, spring: { stiffness: 0.22, damping: 0.2, gravity: 0.06, drag: 1.4 } },
  { name: 'armBack', parent: 'torso', image: 'hero/arm-back.png', pivot: [1, 1], at: [0, -4], order: 10, points: { hand: [1, 5.5] } },
  { name: 'armFront', parent: 'torso', image: 'hero/arm-front.png', pivot: [1, 1], at: [2, -5], order: 60, variants: { fist: 'hero/arm-front-fist.png' }, points: { hand: [1, 5.5] } },
  { name: 'item', parent: 'armFront', image: '', at: [0, 4.5], order: 61, variants: { lantern: { image: 'hero/lantern.png', pivot: [1.5, 0.5] }, sword: { image: 'hero/sword.png', pivot: [1.5, 8] } } },
  { name: 'thighBack', parent: 'torso', image: 'hero/thigh-back.png', pivot: [1, 0], at: [-1, 0], order: 20 },
  { name: 'shinBack', parent: 'thighBack', image: 'hero/shin-back.png', pivot: [1, 0], at: [0, 2], order: 20 },
  { name: 'footBack', parent: 'shinBack', image: 'hero/foot-back.png', pivot: [1, 0], at: [0, 2], order: 21 },
  { name: 'thighFront', parent: 'torso', image: 'hero/thigh-front.png', pivot: [1, 0], at: [1, 0], order: 25 },
  { name: 'shinFront', parent: 'thighFront', image: 'hero/shin-front.png', pivot: [1, 0], at: [0, 2], order: 25 },
  { name: 'footFront', parent: 'shinFront', image: 'hero/foot-front.png', pivot: [1, 0], at: [0, 2], order: 26 },
]

// Rest ankles (frame coordinates): hips at (11|13, 18), legs 4 px to the ankle.
const REST_ANKLE = { Back: [11, 22], Front: [13, 22] }
/** IK target of a boot whose left edge is at x and whose bottom row is y (the original's numbers). */
const boot = (side, x, y) => [x + 1 - REST_ANKLE[side][0], y - 1 - REST_ANKLE[side][1]]

/** The original scarf tail (pixel offsets) as rotations of the two tail pieces. */
function scarfPose(offsets) {
  const at = (i) => offsets[Math.min(i, offsets.length - 1)]
  const a1 = trail(at(2)[0] - 0, at(2)[1] - 0)
  const a2 = trail(at(5)[0] - at(2)[0], at(5)[1] - at(2)[1])
  return { scarfTail1: { rot: a1 }, scarfTail2: { rot: Math.round((a2 - a1) * 10) / 10 } }
}
const scarfTail = (phase, lift = 0, length = 5) =>
  Array.from({ length }, (_, i) => [-1 - i, Math.round(Math.sin(phase + i * 0.9) * 0.8 + i * 0.25 - lift * (i / length) * 3)])

const pose = (f, values) => ({ f, ease: 'step', parts: values })

const idle = []
for (let i = 0; i < 4; i++) {
  idle.push(pose(i, {
    torso: { y: i === 2 || i === 3 ? 1 : 0 },
    head: { variant: i === 3 ? 'blink' : '' },
    armBack: hang(-1, 4),
    armFront: 0,
    shinBack: { reach: boot('Back', 9, 23) },
    shinFront: { reach: boot('Front', 12, 23) },
    footBack: { worldRot: 0 },
    footFront: { worldRot: 0 },
  }))
}

const run = []
for (let i = 0; i < 8; i++) {
  const p = (i / 8) * Math.PI * 2
  const foot = (phase) => [Math.round(11 + Math.cos(phase) * 4), Math.round(23 - Math.max(0, Math.sin(phase)) * 3)]
  const [bx, by] = foot(p + Math.PI)
  const [fx, fy] = foot(p)
  const lift = (phase) => Math.max(0, Math.sin(phase))
  run.push(pose(i, {
    torso: { x: 1, y: Math.cos(2 * p) > 0.2 ? 0 : 1 },
    armBack: hang(Math.round(-Math.cos(p) * 3), 3),
    armFront: hang(Math.round(Math.cos(p) * 3), 3),
    // The original's feet include the lean (the whole body is 1 px forward).
    shinBack: { reach: boot('Back', bx + 1, by) },
    shinFront: { reach: boot('Front', fx + 1, fy) },
    // Toes point down a little while a foot is in the air.
    footBack: { worldRot: lift(p + Math.PI) > 0.3 ? 20 : 0 },
    footFront: { worldRot: lift(p) > 0.3 ? 20 : 0 },
  }))
}

const jump = [0, 1].map((i) => pose(i, {
  torso: { x: 1, y: -1 },
  armBack: hang(-3, 1),
  armFront: hang(2, -3),
  shinBack: { reach: boot('Back', 9, 21) },
  shinFront: { reach: boot('Front', 15, 20 + i) },
  footBack: { worldRot: 25 },
  footFront: { worldRot: 0 },
}))

const fall = [0, 1].map((i) => pose(i, {
  torso: { y: 0 },
  armBack: hang(-3, -3),
  armFront: hang(3, -4 + i),
  shinBack: { reach: boot('Back', 8, 23) },
  shinFront: { reach: boot('Front', 14, 22) },
  footBack: { worldRot: 15 },
  footFront: { worldRot: 0 },
}))

// Things the frame-by-frame sheet did not have: an attack with the held item, and getting hurt.
// What the frame-by-frame sheet did not have: the engine's starter motions, fitted to these parts.
const starters = motionsForRig({ parts: heroParts.map((part) => ({ variants: {}, points: {}, at: [0, 0], ...part })) }, undefined, ['attack', 'hurt', 'land', 'cast', 'die'])

const hero = {
  format: 'foliage.rig',
  version: 1,
  name: 'Hero',
  size: [24, 24],
  origin: [12, 24],
  pixelsPerUnit: 16,
  style: 'pixel',
  outline: { mode: 'character', color: P.outline },
  parts: heroParts,
  animations: {
    idle: { fps: 4, frames: 4, loop: true, ease: 'step', poses: idle },
    run: { fps: 14, frames: 8, loop: true, ease: 'step', poses: run, events: [[2, 'footstep'], [6, 'footstep']], speed: 112 },
    jump: { fps: 8, frames: 2, loop: false, ease: 'step', poses: jump },
    fall: { fps: 8, frames: 2, loop: true, ease: 'step', poses: fall },
    ...starters,
  },
}

// --- the Warden: taller, broader, a cloak and a beard, the same animations -------------

const KW = {
  o: P.outline, s: P.skin, k: P.skinShade, b: P.beard, B: P.beardDark,
  c: P.cloak, C: P.cloakDark, L: P.cloakLight, m: P.hat, M: P.hatDark, n: P.hatLight,
  p: P.pants, q: P.pantsDark, t: P.boots, T: P.bootsDark, a: P.brass, A: P.brassDark,
  r: P.stone, R: P.stoneDark, l: P.stoneLight,
}
const warden = {
  'warden/head.png': ['..MMMM...', '.MmmmmM..', 'MmnmmmmM.', 'MMMMMMMMM', '.kssssos.', '.kssssss.', '.bbbbbsk.', '.bBbbbbb.', '..bBbbb..', '...bbb...'],
  'warden/head-blink.png': ['..MMMM...', '.MmmmmM..', 'MmnmmmmM.', 'MMMMMMMMM', '.ksssss..', '.kssssBB.', '.bbbbbsk.', '.bBbbbbb.', '..bBbbb..', '...bbb...'],
  'warden/torso.png': ['..LcccC..', '.LLccccC.', '.LccccccC', '.LccccccC', '.LccccccC', '.AaaaaaA.', 'LccccccC.', 'LccccccCC', 'CCCCCCCCC'],
  'warden/arm-back.png': ['CC', 'CC', 'CC', 'CC', 'CC', 'CC', 'CC', 'kk', 'kk'],
  'warden/arm-front.png': ['LL', 'LL', 'Lc', 'Lc', 'Lc', 'Lc', 'Lc', 'ss', 'sk'],
  'warden/thigh-back.png': ['qq', 'qq', 'qq', 'qq', 'qq'],
  'warden/shin-back.png': ['qq', 'qq', 'qq', 'qq', 'qq'],
  'warden/foot-back.png': ['TTTT', 'TTTT'],
  'warden/thigh-front.png': ['pp', 'pp', 'pp', 'pp', 'pp'],
  'warden/shin-front.png': ['pp', 'pp', 'pp', 'pp', 'pp'],
  'warden/foot-front.png': ['tttT', 'tttt'],
  'warden/cape-1.png': ['CCc', 'CCc', 'CCc', 'CCc'],
  'warden/cape-2.png': ['CCc', 'CCc', 'CCc', 'CC.'],
}
for (const [name, rows] of Object.entries(warden)) write(name, art(rows, KW))

const wardenRig = {
  format: 'foliage.rig',
  version: 1,
  name: 'Warden',
  size: [32, 32],
  origin: [16, 32],
  pixelsPerUnit: 16,
  style: 'pixel',
  outline: { mode: 'character', color: P.outline },
  // The hero's animations, with this character's part names where they differ.
  use: [{ file: 'hero.rig.json', map: { scarfTail1: 'cape1', scarfTail2: 'cape2' }, only: ['idle', 'run', 'jump', 'fall', 'attack', 'hurt', 'land', 'cast', 'die'] }],
  parts: [
    { name: 'torso', parent: null, image: 'warden/torso.png', pivot: [4.5, 9], at: [0, -9], order: 30 },
    { name: 'head', parent: 'torso', image: 'warden/head.png', pivot: [4.5, 10], at: [0.5, -9], order: 40, variants: { blink: 'warden/head-blink.png' } },
    { name: 'cape1', parent: 'torso', image: 'warden/cape-1.png', pivot: [3, 0], at: [-2, -8], order: 5, rotation: 8, spring: { stiffness: 0.25, damping: 0.3, gravity: 0.25, drag: 1 } },
    { name: 'cape2', parent: 'cape1', image: 'warden/cape-2.png', pivot: [3, 0], at: [0, 4], order: 5, points: { end: [1.5, 4] }, spring: { stiffness: 0.2, damping: 0.25, gravity: 0.25, drag: 1.2 } },
    { name: 'armBack', parent: 'torso', image: 'warden/arm-back.png', pivot: [1, 1], at: [-1, -7], order: 10, points: { hand: [1, 8.5] } },
    { name: 'armFront', parent: 'torso', image: 'warden/arm-front.png', pivot: [1, 1], at: [3, -7], order: 60, points: { hand: [1, 8.5] } },
    { name: 'item', parent: 'armFront', image: '', at: [0, 7.5], order: 61, variants: { lantern: { image: 'hero/lantern.png', pivot: [1.5, 0.5] } } },
    { name: 'thighBack', parent: 'torso', image: 'warden/thigh-back.png', pivot: [1, 0], at: [-1, 0], order: 20 },
    { name: 'shinBack', parent: 'thighBack', image: 'warden/shin-back.png', pivot: [1, 0], at: [0, 4], order: 20 },
    { name: 'footBack', parent: 'shinBack', image: 'warden/foot-back.png', pivot: [1, 0], at: [0, 4], order: 21 },
    { name: 'thighFront', parent: 'torso', image: 'warden/thigh-front.png', pivot: [1, 0], at: [2, 0], order: 25 },
    { name: 'shinFront', parent: 'thighFront', image: 'warden/shin-front.png', pivot: [1, 0], at: [0, 4], order: 25 },
    { name: 'footFront', parent: 'shinFront', image: 'warden/foot-front.png', pivot: [1, 0], at: [0, 4], order: 26 },
  ],
  animations: {},
}

writeFileSync(join(outDir, 'hero.rig.json'), JSON.stringify(hero, null, 2) + '\n')
writeFileSync(join(outDir, 'warden.rig.json'), JSON.stringify(wardenRig, null, 2) + '\n')
console.log(`Wrote ${written.length} part images, hero.rig.json and warden.rig.json to ${outDir}`)
