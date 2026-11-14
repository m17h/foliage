#!/usr/bin/env node
/**
 * Draws "Ranger", a 16-bit style top-down RPG character, as a layered
 * character with facing directions, and writes three versions of it:
 *
 *   ranger.rig.json      8 directions: down, down-right, right, up-right, up drawn;
 *                        down-left, left, up-left mirrored (draw 5, mirror 3)
 *   ranger-4.rig.json    4 directions (down, up, right drawn; left mirrored)
 *   ranger-iso.rig.json  isometric: the 4 diagonals (down-right, up-right drawn; the others mirrored)
 *
 * Each part is drawn once per direction it looks different in (head and
 * body: front, back, side and the two three-quarter views); arms and legs are
 * the same image everywhere. The sword is in the right hand: mirrored
 * directions swap it to the far arm so it stays in the right hand.
 *
 *   node scripts/make-topdown-ranger.mjs [output folder]   (default .shots/rig-topdown/assets/ranger)
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { motionsForRig } from '../src/shared/rig/motions.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(process.argv[2] ?? join(root, '.shots', 'rig-topdown', 'assets', 'ranger'))

const K = {
  o: '#1c1626', H: '#4f2d22', h: '#7a4a32', l: '#a0663f', s: '#f4c9a0', k: '#d39673', e: '#1c1626',
  c: '#3e7a3a', C: '#2b5629', L: '#62a85a', b: '#6b4532', a: '#d8a94e',
  p: '#3d3756', P: '#29243d', t: '#6b4532', T: '#45291f', w: '#c8d0e0', W: '#8a90a8', g: '#d8a94e',
}

function art(rows) {
  const width = Math.max(...rows.map((r) => r.length))
  const data = new Uint8Array(width * rows.length * 4)
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]
      if (ch === '.') continue
      const hex = K[ch]
      if (!hex) throw new Error(`no colour for ${ch}`)
      data.set([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255], (y * width + x) * 4)
    }
  })
  return { width, height: rows.length, data }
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

const images = {
  'head-front.png': ['..HHHHHH..', '.HhhllhhH.', 'HhhhhhhhhH', 'HhsssssshH', 'HssessessH', 'HssessessH', '.sssssssk.', '.kssssskk.', '..kkkkkk..'],
  'head-back.png': ['..HHHHHH..', '.HhhllhhH.', 'HhhhhhhhhH', 'HhhhhhhhhH', 'HhhhhhhhhH', 'HhhhhhhhhH', '.HhhhhhhH.', '.kHHHHHHk.', '..kkkkkk..'],
  'head-side.png': ['..HHHHH...', '.HhhlhhH..', 'HhhhhhhhH.', 'Hhhhhsssss', 'Hhhhksseks', 'Hhhhsssss.', '.Hhhssssk.', '..Hkkkkk..', '...kkkk...'],
  'head-3q.png': ['..HHHHHH..', '.HhhllhhH.', 'HhhhhhhhhH', 'Hhhsssssss', 'Hhsssesses', 'Hhsssesses', '.hsssssss.', '.kssssskk.', '..kkkkkk..'],
  'head-3q-back.png': ['..HHHHHH..', '.HhhllhhH.', 'HhhhhhhhhH', 'HhhhhhhhhH', 'HhhhhhhhkH', 'Hhhhhhhhks', '.Hhhhhhhs.', '.kHHHHHkk.', '..kkkkkk..'],
  'body-front.png': ['.LccccC.', 'LLccccCC', 'LccccccC', 'LccccccC', 'bbbabbbb', 'LccccccC', 'LccccccC', '.CCCCCC.'],
  'body-back.png': ['.LccccC.', 'LLcCccCC', 'LccCcccC', 'LccCcccC', 'bbbbbbbb', 'LccccccC', 'LccccccC', '.CCCCCC.'],
  'body-side.png': ['.LcccC', 'LccccC', 'LccccC', 'LccccC', 'bbbbbb', 'LccccC', 'LccccC', '.CCCC.'],
  'body-3q.png': ['.LcccC.', 'LLccccC', 'LcccccC', 'LcccccC', 'bbbbabb', 'LcccccC', 'LcccccC', '.CCCCC.'],
  'body-3q-back.png': ['.LcccC.', 'LLcCccC', 'LccCccC', 'LccCccC', 'bbbbbbb', 'LcccccC', 'LcccccC', '.CCCCC.'],
  'arm.png': ['LcC', 'LcC', 'LcC', 'LcC', 'LcC', 'sss', '.k.'],
  'arm-back.png': ['CcC', 'CcC', 'CcC', 'CcC', 'CcC', 'kkk', '.k.'],
  'leg.png': ['ppP', 'ppP', 'ppP', 'ttT', 'TTT'],
  'leg-back.png': ['PPp', 'PPp', 'PPp', 'TTt', 'TTT'],
  'sword.png': ['.w.', '.w.', '.w.', '.w.', '.W.', 'ggg', '.T.'],
}
mkdirSync(join(outDir, 'parts'), { recursive: true })
for (const [name, rows] of Object.entries(images)) writeFileSync(join(outDir, 'parts', name), png(art(rows)))

const img = (name) => `parts/${name}`
const side = (name) => ({ image: img(name) })

const parts = [
  // Legs at the root: the body bobs on them without lifting the feet.
  { name: 'legFront', parent: null, image: img('leg.png'), pivot: [1.5, 0], at: [-1.5, -5], order: 12,
    views: { up: { at: [1.5, -5] }, right: { at: [0, -5] }, 'down-right': { at: [-1, -5] }, 'up-right': { at: [1, -5] } } },
  { name: 'legBack', parent: null, image: img('leg-back.png'), pivot: [1.5, 0], at: [1.5, -5], order: 10,
    views: { up: { at: [-1.5, -5] }, right: { at: [0, -5], order: 8 }, 'down-right': { at: [2, -5], order: 8 }, 'up-right': { at: [-2, -5], order: 8 } } },
  { name: 'body', parent: null, image: img('body-front.png'), pivot: [4, 8], at: [0, -4], order: 20,
    views: { up: side('body-back.png'), right: { ...side('body-side.png'), pivot: [3, 8] }, 'down-right': { ...side('body-3q.png'), pivot: [3.5, 8] }, 'up-right': { ...side('body-3q-back.png'), pivot: [3.5, 8] } } },
  { name: 'head', parent: 'body', image: img('head-front.png'), pivot: [5, 9], at: [0, -7], order: 40,
    views: { up: side('head-back.png'), right: side('head-side.png'), 'down-right': side('head-3q.png'), 'up-right': side('head-3q-back.png') } },
  // The right arm ("front": nearest the camera in side view) holds the sword.
  { name: 'armFront', parent: 'body', image: img('arm.png'), pivot: [1.5, 1], at: [-5.5, -7], order: 30,
    views: { up: { at: [5.5, -7], order: 15 }, right: { at: [0, -7], order: 30 }, 'down-right': { at: [-5, -7], order: 30 }, 'up-right': { at: [4.5, -7], order: 15 } } },
  { name: 'armBack', parent: 'body', image: img('arm-back.png'), pivot: [1.5, 1], at: [5.5, -7], order: 30,
    views: { up: { at: [-5.5, -7], order: 30 }, right: { at: [0, -7], order: 5 }, 'down-right': { at: [4.5, -7], order: 15 }, 'up-right': { at: [-4.5, -7], order: 30 } } },
  { name: 'sword', parent: 'armFront', image: img('sword.png'), pivot: [1.5, 5.5], at: [0, 5], order: 31,
    views: { up: { order: 14 }, 'up-right': { order: 14 }, left: { visible: false }, 'down-left': { visible: false }, 'up-left': { visible: false } } },
  // Mirrored directions show the far arm's sword instead, so the right hand keeps it after the flip.
  { name: 'swordLeftHand', parent: 'armBack', image: img('sword.png'), pivot: [1.5, 5.5], at: [0, 5], order: 4, visible: false,
    views: { left: { visible: true }, 'down-left': { visible: true, order: 16 }, 'up-left': { visible: true, order: 31 } } },
]

const all = {
  down: {}, 'down-right': {}, right: {}, 'up-right': {}, up: {},
  'down-left': { mirror: 'down-right' }, left: { mirror: 'right' }, 'up-left': { mirror: 'up-right' },
}
const four = { down: {}, right: {}, up: {}, left: { mirror: 'right' } }
const iso = { 'down-right': {}, 'up-right': {}, 'down-left': { mirror: 'down-right' }, 'up-left': { mirror: 'up-right' } }

const animations = motionsForRig({ parts: parts.map((p) => ({ variants: {}, points: {}, ...p })) })
const rig = (name, views, defaultView) => ({
  format: 'foliage.rig',
  version: 1,
  name,
  size: [24, 30],
  origin: [12, 30],
  pixelsPerUnit: 16,
  style: 'pixel',
  outline: { mode: 'character', color: K.o },
  views,
  defaultView,
  parts,
  animations,
})
writeFileSync(join(outDir, 'ranger.rig.json'), JSON.stringify(rig('Ranger', all, 'down'), null, 2) + '\n')
writeFileSync(join(outDir, 'ranger-4.rig.json'), JSON.stringify(rig('Ranger (4 directions)', four, 'down'), null, 2) + '\n')
writeFileSync(join(outDir, 'ranger-iso.rig.json'), JSON.stringify(rig('Ranger (isometric)', iso, 'down-right'), null, 2) + '\n')
console.log(`Wrote Ranger (8 directions, 4 directions, isometric) to ${outDir}`)
