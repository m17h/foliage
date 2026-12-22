#!/usr/bin/env node
/**
 * Draws the Lantern platformer demo's pixel art procedurally and writes PNG files
 * plus `*.sprite.json` sheets into src/test-projects/lantern-platformer/assets/sprites/.
 *
 *   node scripts/make-lantern-platformer-art.mjs
 *
 * Everything is deterministic (seeded noise), so running it again gives the
 * same files. One palette for everything, a 1 px dark outline around
 * characters and props, light from the top left. Normal maps are derived
 * from the art itself: a bevel from each shape's edges plus a little relief
 * from its shading, encoded OpenGL style (green = up).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'src', 'test-projects', 'lantern-platformer', 'assets', 'sprites')
const PPU = 16

// --- palette ----------------------------------------------------------------------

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
  grass: '#6cc24a',
  grassLight: '#a4e05a',
  grassDark: '#3e8a3c',
  grassDeep: '#2b5f35',
  dirt: '#8a5a3b',
  dirtLight: '#a8714a',
  dirtDark: '#64402e',
  dirtDeep: '#462a24',
  stone: '#7d8096',
  stoneLight: '#a7abc0',
  stoneDark: '#565a70',
  gem: '#4fe3ff',
  gemLight: '#c8fbff',
  gemDark: '#1f97d6',
  gemDeep: '#1b5fa8',
  white: '#ffffff',
  night0: '#121630',
  night1: '#181d3c',
  night2: '#1f2548',
  star: '#e9ecff',
  starDim: '#8f97c9',
  moon: '#f3efd8',
  moonShade: '#cfc8a8',
  mountFar: '#262c52',
  mountFarLight: '#323a6a',
  snow: '#aab4e8',
  hill: '#1a2540',
  hillLight: '#22314f',
  tree: '#15203a',
  treeLight: '#1f2d4c',
}

const rgba = (hex, a = 255) => {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a]
}

// --- random -------------------------------------------------------------------------

function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// --- images -----------------------------------------------------------------------

class Img {
  constructor(width, height) {
    this.width = width
    this.height = height
    this.data = new Uint8ClampedArray(width * height * 4)
  }
  inside(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height
  }
  set(x, y, color, alpha) {
    x = Math.round(x)
    y = Math.round(y)
    if (!this.inside(x, y)) return
    const c = typeof color === 'string' ? rgba(color, alpha ?? 255) : color
    const i = (y * this.width + x) * 4
    this.data[i] = c[0]
    this.data[i + 1] = c[1]
    this.data[i + 2] = c[2]
    this.data[i + 3] = c[3]
  }
  alpha(x, y) {
    return this.inside(x, y) ? this.data[(y * this.width + x) * 4 + 3] : 0
  }
  get(x, y) {
    const i = (y * this.width + x) * 4
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]]
  }
  rect(x, y, w, h, color) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, color)
  }
  /** Line with a square brush of `size` pixels. */
  line(x0, y0, x1, y1, color, size = 1) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + ((x1 - x0) * s) / steps)
      const y = Math.round(y0 + ((y1 - y0) * s) / steps)
      this.rect(x, y, size, size, color)
    }
  }
  ellipse(cx, cy, rx, ry, color) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx
        const dy = (y - cy) / ry
        if (dx * dx + dy * dy <= 1) this.set(x, y, color)
      }
    }
  }
  /** Draws a 1 px outline around opaque pixels within a frame rectangle. */
  outline(color, fx = 0, fy = 0, fw = this.width, fh = this.height) {
    const c = rgba(color)
    const marks = []
    for (let y = fy; y < fy + fh; y++) {
      for (let x = fx; x < fx + fw; x++) {
        if (this.alpha(x, y) > 0) continue
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
          const xx = x + dx
          const yy = y + dy
          return xx >= fx && yy >= fy && xx < fx + fw && yy < fy + fh && this.alpha(xx, yy) > 200
        })
        if (near) marks.push([x, y])
      }
    }
    for (const [x, y] of marks) this.set(x, y, c)
  }
  blit(src, dx, dy) {
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const c = src.get(x, y)
        if (c[3] > 0) this.set(dx + x, dy + y, c)
      }
    }
  }
}

// --- PNG ----------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  Buffer.from(data).copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function encodePng(img) {
  const { width, height, data } = img
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    Buffer.from(data.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// --- normal maps --------------------------------------------------------------------

/**
 * Normal map of an image cut into frames: height rises over `bevel` pixels
 * from each shape's edge, plus `detail` times the pixel's brightness, so
 * outlines and dark shading read as grooves and light pixels as bumps.
 */
function normalMap(img, { frameWidth = img.width, frameHeight = img.height, bevel = 2, detail = 0.35, strength = 2.2 } = {}) {
  const { width, height } = img
  const heightAt = new Float32Array(width * height)
  for (let fy = 0; fy < height; fy += frameHeight) {
    for (let fx = 0; fx < width; fx += frameWidth) {
      for (let y = fy; y < fy + frameHeight; y++) {
        for (let x = fx; x < fx + frameWidth; x++) {
          if (img.alpha(x, y) < 128) continue
          let d = bevel
          for (let r = 1; r <= bevel && d === bevel; r++) {
            for (let oy = -r; oy <= r && d === bevel; oy++) {
              for (let ox = -r; ox <= r; ox++) {
                const xx = x + ox
                const yy = y + oy
                const outside = xx < fx || yy < fy || xx >= fx + frameWidth || yy >= fy + frameHeight || img.alpha(xx, yy) < 128
                if (outside) {
                  d = r - 1
                  break
                }
              }
            }
          }
          const [r, g, b] = img.get(x, y)
          const luma = (0.3 * r + 0.59 * g + 0.11 * b) / 255
          const edge = bevel > 0 ? Math.sin((Math.min(d + 0.5, bevel) / bevel) * (Math.PI / 2)) : 1
          heightAt[y * width + x] = edge + detail * luma
        }
      }
    }
  }
  const out = new Img(width, height)
  const h = (x, y, fallback) => (x < 0 || y < 0 || x >= width || y >= height || img.alpha(x, y) < 128 ? fallback : heightAt[y * width + x])
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (img.alpha(x, y) === 0) {
        out.set(x, y, [128, 128, 255, 0])
        continue
      }
      const c = heightAt[y * width + x]
      const nx = -(h(x + 1, y, 0) - h(x - 1, y, 0)) * 0.5 * strength
      const ny = (h(x, y + 1, 0) - h(x, y - 1, 0)) * 0.5 * strength
      void c
      const len = Math.hypot(nx, ny, 1)
      out.set(x, y, [Math.round(((nx / len) * 0.5 + 0.5) * 255), Math.round(((ny / len) * 0.5 + 0.5) * 255), Math.round(((1 / len) * 0.5 + 0.5) * 255), 255])
    }
  }
  return out
}

// --- hero ------------------------------------------------------------------------------

const HERO_W = 24
const HERO_H = 24

/**
 * One hero frame, facing right, feet on the bottom row. `pose`:
 *   bob       body offset down (px)
 *   lean      head/torso offset forward (px)
 *   legs      [[hipX, footX, footY, kneeX], ...] back leg first
 *   arms      [[handX, handY], [handX, handY]] back arm first, relative to the shoulder
 *   scarf     list of tail pixel offsets from the neck, going backwards
 *   blink     eyes closed
 */
function drawHero(img, ox, pose) {
  const g = new Img(HERO_W, HERO_H)
  const bob = pose.bob ?? 0
  const lean = pose.lean ?? 0
  const top = 3 + bob
  const sx = 13 + lean // shoulder (front) x
  const sy = top + 9

  // Back arm (behind the body, darker).
  const [backHand, frontHand] = pose.arms
  g.line(sx - 2, sy + 1, sx - 2 + backHand[0], sy + 1 + backHand[1], P.coatDark, 2)
  g.rect(sx - 2 + backHand[0], sy + 1 + backHand[1] + 1, 2, 1, P.skinShade)

  // Legs: back leg darker, front leg lighter; boots point forward.
  pose.legs.forEach(([hipX, footX, footY, kneeX], i) => {
    const hip = [hipX + lean, top + 15]
    const knee = [kneeX + lean, Math.round((hip[1] + footY) / 2)]
    const color = i === 0 ? P.pantsDark : P.pants
    g.line(hip[0], hip[1], knee[0], knee[1], color, 2)
    g.line(knee[0], knee[1], footX + lean, footY - 1, color, 2)
    const boot = i === 0 ? P.bootsDark : P.boots
    g.rect(footX + lean, footY - 1, 3, 2, boot)
    g.set(footX + lean + 2, footY - 1, i === 0 ? P.bootsDark : P.bootsDark)
  })

  // Torso (coat), with a light left edge and a dark right edge.
  const tx = 10 + lean
  g.rect(tx, top + 9, 5, 6, P.coat)
  g.rect(tx, top + 9, 1, 6, P.coatLight)
  g.rect(tx + 4, top + 10, 1, 5, P.coatDark)
  g.rect(tx - 1, top + 14, 7, 2, P.coat) // coat hem flares out
  g.rect(tx - 1, top + 15, 7, 1, P.coatDark)
  g.rect(tx, top + 13, 5, 1, P.belt)

  // Head: hair cap and back, face, eye.
  const hx = 9 + lean
  g.rect(hx + 1, top, 5, 1, P.hairDark)
  g.rect(hx, top + 1, 7, 2, P.hair)
  g.rect(hx + 2, top + 1, 3, 1, P.hairLight)
  g.rect(hx, top + 3, 2, 4, P.hair)
  g.rect(hx, top + 6, 2, 1, P.hairDark)
  g.rect(hx + 2, top + 3, 5, 5, P.skin)
  g.rect(hx + 2, top + 3, 5, 1, P.hair) // fringe
  g.set(hx + 6, top + 3, P.hairLight)
  g.rect(hx + 2, top + 7, 4, 1, P.skinShade) // jaw shade
  g.set(hx + 3, top + 4, P.skinShade) // ear
  if (pose.blink) g.rect(hx + 5, top + 5, 2, 1, P.skinShade)
  else {
    g.set(hx + 5, top + 4, P.outline)
    g.set(hx + 5, top + 5, P.outline)
  }
  g.set(hx + 6, top + 6, P.skinShade) // nose shadow

  // Scarf around the neck, tail trailing behind.
  g.rect(hx + 1, top + 8, 6, 2, P.scarf)
  g.rect(hx + 1, top + 9, 6, 1, P.scarfDark)
  g.set(hx + 5, top + 8, P.scarfLight)
  for (const [i, [dx, dy]] of pose.scarf.entries()) {
    g.set(hx + dx, top + 8 + dy, i % 3 === 2 ? P.scarfDark : P.scarf)
    g.set(hx + dx, top + 9 + dy, P.scarfDark)
  }

  // Front arm over the body, hand in skin color.
  g.line(sx, sy, sx + frontHand[0], sy + frontHand[1], P.coatLight, 2)
  g.rect(sx + frontHand[0], sy + frontHand[1] + 1, 2, 1, P.skin)

  g.outline(P.outline)
  img.blit(g, ox, 0)
}

const scarfTail = (phase, lift = 0, length = 5) =>
  Array.from({ length }, (_, i) => [-1 - i, Math.round(Math.sin(phase + i * 0.9) * 0.8 + i * 0.25 - lift * (i / length) * 3)])

function heroFrames() {
  const frames = []
  // Idle: breathing and a blink.
  for (let i = 0; i < 4; i++) {
    frames.push({
      bob: i === 2 || i === 3 ? 1 : 0,
      legs: [[10, 9, 23, 10], [12, 12, 23, 12]],
      arms: [[-1, 4], [0, 4]],
      scarf: scarfTail(i * 1.6, 0, 4),
      blink: i === 3,
    })
  }
  // Run: 8 frames, opposite arm and leg swing, two bounces per cycle.
  for (let i = 0; i < 8; i++) {
    const p = (i / 8) * Math.PI * 2
    const foot = (phase) => {
      const x = Math.round(11 + Math.cos(phase) * 4)
      const lift = Math.max(0, Math.sin(phase)) * 3
      return [x, Math.round(23 - lift)]
    }
    const [bx, by] = foot(p + Math.PI)
    const [fx, fy] = foot(p)
    frames.push({
      bob: Math.cos(2 * p) > 0.2 ? 0 : 1,
      lean: 1,
      legs: [
        [10, bx, by, Math.round((10 + bx) / 2 + 1)],
        [12, fx, fy, Math.round((12 + fx) / 2 + 1)],
      ],
      arms: [
        [Math.round(-Math.cos(p) * 3), 3],
        [Math.round(Math.cos(p) * 3), 3],
      ],
      scarf: scarfTail(p * 2, 0.6, 6),
    })
  }
  // Jump (rising): legs tucked, arms back, scarf trailing down.
  for (let i = 0; i < 2; i++) {
    frames.push({
      bob: -1,
      lean: 1,
      legs: [[10, 8, 21, 8], [12, 14, 20 + i, 15]],
      arms: [[-3, 1], [2, -3]],
      scarf: scarfTail(i * 2, -0.4, 6),
    })
  }
  // Fall: legs reaching down, arms up, scarf fluttering up.
  for (let i = 0; i < 2; i++) {
    frames.push({
      bob: 0,
      legs: [[10, 8, 23, 9], [12, 14, 22, 13]],
      arms: [[-3, -3], [3, -4 + i]],
      scarf: Array.from({ length: 5 }, (_, k) => [-1 - k, -Math.round(k * 0.6) - (k % 2 === i ? 1 : 0)]),
    })
  }
  return frames
}

function makeHero() {
  const poses = heroFrames()
  const img = new Img(HERO_W * poses.length, HERO_H)
  poses.forEach((pose, i) => drawHero(img, i * HERO_W, pose))
  write('hero.png', img)
  write('hero_n.png', normalMap(img, { frameWidth: HERO_W, frameHeight: HERO_H, bevel: 2, detail: 0.3 }))
  writeSheet('hero.sprite.json', {
    image: 'hero.png',
    normalMap: 'hero_n.png',
    pixelsPerUnit: PPU,
    filter: 'pixel',
    pivot: [0.5, 0],
    frames: { type: 'grid', frameWidth: HERO_W, frameHeight: HERO_H },
    animations: {
      idle: { frames: [0, 1, 2, 3], fps: 4, loop: true },
      run: { frames: [4, 5, 6, 7, 8, 9, 10, 11], fps: 14, loop: true },
      jump: { frames: [12, 13], fps: 8, loop: false },
      fall: { frames: [14, 15], fps: 8, loop: true },
    },
  })
}

// --- gem -----------------------------------------------------------------------------------

function makeGem() {
  const size = 12
  const widths = [9, 7, 4, 1, 4, 7]
  const img = new Img(size * widths.length, size)
  widths.forEach((w, i) => {
    const g = new Img(size, size)
    const cx = 5.5
    const half = w / 2
    for (let y = 1; y <= 10; y++) {
      // Crown (y 1-4) widens, pavilion (y 4-10) narrows to a point.
      const t = y <= 4 ? 0.45 + ((y - 1) / 3) * 0.55 : 1 - (y - 4) / 6.5
      const hw = Math.max(0.5, half * t)
      for (let x = Math.floor(cx - hw + 0.5); x <= Math.ceil(cx + hw - 0.5); x++) {
        const u = (x - (cx - hw)) / Math.max(1, 2 * hw) // 0 left .. 1 right
        let c = y <= 4 ? (u < 0.5 ? P.gemLight : P.gem) : u < 0.35 ? P.gem : u < 0.7 ? P.gemDark : P.gemDeep
        if (w <= 1) c = y <= 4 ? P.gemLight : P.gemDark
        g.set(x, y, c)
      }
    }
    if (w >= 4) g.set(Math.round(cx - half * 0.4), 2, P.white)
    g.outline(P.outline)
    if (i === 0) {
      g.set(10, 0, P.white)
      g.set(11, 1, P.gemLight)
    }
    img.blit(g, i * size, 0)
  })
  write('gem.png', img)
  writeSheet('gem.sprite.json', {
    image: 'gem.png',
    pixelsPerUnit: PPU,
    filter: 'pixel',
    pivot: [0.5, 0.5],
    frames: { type: 'grid', frameWidth: size, frameHeight: size },
    animations: { spin: { frames: [0, 1, 2, 3, 4, 5], fps: 9, loop: true } },
  })
}

// --- wisp (a floating light) ------------------------------------------------------------------

function makeWisp() {
  const size = 12
  const img = new Img(size * 4, size)
  for (let f = 0; f < 4; f++) {
    const cx = f * size + 5.5
    const cy = 5.5
    const pulse = [0, 0.4, 0.8, 0.4][f]
    for (let y = 0; y < size; y++) {
      for (let x = f * size; x < (f + 1) * size; x++) {
        const d = Math.hypot(x - cx, y - cy)
        if (d < 1.6) img.set(x, y, P.white)
        else if (d < 2.6) img.set(x, y, '#fff2b0')
        else if (d < 3.6 + pulse) img.set(x, y, '#ffc95a', 200)
        else if (d < 5 + pulse) img.set(x, y, '#ff9d3a', ((x + y + f) % 2 === 0 ? 90 : 0))
      }
    }
  }
  write('wisp.png', img)
  writeSheet('wisp.sprite.json', {
    image: 'wisp.png',
    pixelsPerUnit: PPU,
    filter: 'pixel',
    pivot: [0.5, 0.5],
    frames: { type: 'grid', frameWidth: size, frameHeight: size },
    animations: { glow: { frames: [0, 1, 2, 3, 2, 1], fps: 8, loop: true } },
  })
}

// --- terrain ---------------------------------------------------------------------------------

/** Deterministic 0..1 value for a grid cell. */
function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 982451653)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Ground or a floating platform: grass on top, dirt and stones below, rounded ends. */
function terrain(tilesWide, tilesHigh, seed, { floating = false } = {}) {
  const w = tilesWide * 16
  const h = tilesHigh * 16
  const r = rng(seed)
  const img = new Img(w, h)
  // Silhouette: ends rounded, the underside jagged (and tapered for floating platforms).
  const bottom = []
  for (let x = 0; x < w; x++) {
    const edge = Math.min(x, w - 1 - x)
    let b = h - 1 - Math.round(r() * 2)
    if (floating) b = Math.min(b, Math.round(h - 1 - Math.max(0, 6 - edge * 0.5)) - (r() < 0.25 ? 2 : 0))
    else if (edge < 6) b -= Math.round((6 - edge) * 1.2)
    bottom.push(b)
  }
  const topOf = (x) => {
    const edge = Math.min(x, w - 1 - x)
    return edge === 0 ? 3 : edge === 1 ? 1 : 0
  }
  for (let x = 0; x < w; x++) {
    for (let y = topOf(x); y <= bottom[x]; y++) {
      // Clustered noise (cells of 3 x 2 pixels, offset per row) reads as soil, not static.
      const cell = hash2(Math.floor((x + (Math.floor(y / 2) % 2) * 1.5) / 3), Math.floor(y / 2), seed)
      const n = cell * 0.8 + r() * 0.2
      const depth = y / h
      let c = n < 0.18 ? P.dirtLight : n < 0.8 ? P.dirt : P.dirtDark
      if (depth > 0.55 && n < 0.5) c = P.dirtDark
      if (depth > 0.8 && n < 0.6) c = P.dirtDeep
      if (bottom[x] - y < 2) c = P.dirtDeep
      img.set(x, y, c)
    }
  }
  // Stones.
  const stones = Math.round((w * h) / 260)
  for (let i = 0; i < stones; i++) {
    const sx = 3 + r() * (w - 6)
    const sy = 8 + r() * (h - 12)
    const rx = 1.5 + r() * 2.5
    const ry = 1 + r() * 1.6
    if (sy + ry >= bottom[Math.round(sx)] - 1) continue
    img.ellipse(sx, sy, rx + 0.8, ry + 0.8, P.dirtDeep)
    img.ellipse(sx, sy, rx, ry, P.stone)
    img.ellipse(sx - rx * 0.35, sy - ry * 0.35, rx * 0.45, ry * 0.4, P.stoneLight)
    img.set(sx + rx * 0.6, sy + ry * 0.5, P.stoneDark)
  }
  // Grass: a light top edge, blades hanging over the dirt.
  for (let x = 0; x < w; x++) {
    const t = topOf(x)
    const hang = 3 + Math.round(r() * 2) + (r() < 0.15 ? 2 : 0)
    for (let y = t; y < t + hang && y <= bottom[x]; y++) {
      const k = y - t
      img.set(x, y, k === 0 ? (r() < 0.5 ? P.grassLight : P.grass) : k < 2 ? P.grass : k === hang - 1 ? P.grassDeep : P.grassDark)
    }
  }
  img.outline(P.outline)
  // Tufts on top (one row above would leave the image, so they sit in the top rows).
  for (let i = 0; i < w / 7; i++) {
    const x = 2 + Math.round(r() * (w - 5))
    img.set(x, 0, P.grassLight)
    img.set(x + 1, 1, P.grassLight)
  }
  return img
}

function makeTerrain() {
  const pieces = [
    ['ground', 24, 4, 11, false],
    ['ground-short', 14, 4, 12, false],
    ['platform-3', 3, 1, 21, true],
    ['platform-5', 5, 1, 22, true],
  ]
  for (const [name, tw, th, seed, floating] of pieces) {
    const img = terrain(tw, th, seed, { floating })
    write(`${name}.png`, img)
    write(`${name}_n.png`, normalMap(img, { bevel: 3, detail: 0.55, strength: 2.4 }))
    writeSheet(`${name}.sprite.json`, {
      image: `${name}.png`,
      normalMap: `${name}_n.png`,
      pixelsPerUnit: PPU,
      filter: 'pixel',
      // The entity's position is the middle of the walkable top edge.
      pivot: [0.5, 1],
    })
  }
}

// --- background layers ----------------------------------------------------------------------

function makeSky() {
  const w = 640
  const h = 384
  const r = rng(5)
  const img = new Img(w, h)
  // Dithered bands from dark (top) to lighter (horizon).
  const bands = [P.night0, P.night1, P.night2]
  for (let y = 0; y < h; y++) {
    const t = (y / h) * (bands.length - 1)
    const i = Math.floor(t)
    const f = t - i
    for (let x = 0; x < w; x++) {
      const dither = ((x + y * 2) % 4) / 4 + (((x * 3 + y) % 2) * 0.125)
      img.set(x, y, bands[Math.min(bands.length - 1, i + (f > dither ? 1 : 0))])
    }
  }
  for (let i = 0; i < 260; i++) {
    const x = Math.floor(r() * w)
    const y = Math.floor(r() * h * 0.85)
    const big = r() < 0.08
    img.set(x, y, r() < 0.3 ? P.star : P.starDim)
    if (big) {
      img.set(x + 1, y, P.starDim)
      img.set(x - 1, y, P.starDim)
      img.set(x, y + 1, P.starDim)
      img.set(x, y - 1, P.starDim)
      img.set(x, y, P.white)
    }
  }
  // Moon with craters.
  const mx = 470
  const my = 70
  img.ellipse(mx, my, 19, 19, '#2a2f5a')
  img.ellipse(mx, my, 17, 17, P.moon)
  img.ellipse(mx + 5, my + 4, 15, 15, P.moonShade)
  img.ellipse(mx - 2, my - 2, 15, 15, P.moon)
  for (const [cx, cy, cr] of [[-6, -5, 3], [4, 6, 2.2], [7, -7, 1.6], [-3, 8, 1.5]]) img.ellipse(mx + cx, my + cy, cr, cr, P.moonShade)
  write('sky.png', img)
  writeSheet('sky.sprite.json', { image: 'sky.png', pixelsPerUnit: PPU, filter: 'pixel', pivot: [0.5, 0.5] })
}

/** A silhouette layer: `height(x)` gives the skyline; filled below, a light rim on top. */
function silhouette(w, h, height, fill, rim, extra) {
  const img = new Img(w, h)
  for (let x = 0; x < w; x++) {
    const top = Math.round(height(x))
    for (let y = Math.max(0, top); y < h; y++) img.set(x, y, y === top ? rim : fill)
  }
  extra?.(img)
  return img
}

function makeMountains() {
  const w = 768
  const h = 176
  const r = rng(9)
  const peaks = Array.from({ length: 9 }, (_, i) => ({ x: i * 96 + r() * 60, y: 30 + r() * 55, s: 0.7 + r() * 0.6 }))
  const height = (x) => {
    let best = h
    for (const p of peaks) best = Math.min(best, p.y + Math.abs(x - p.x) * p.s * (1 + 0.15 * Math.sin(x * 0.13)))
    return best + Math.sin(x * 0.05) * 3
  }
  const img = silhouette(w, h, height, P.mountFar, P.mountFarLight, (g) => {
    // Each column belongs to the peak that forms its skyline. Slopes left of a peak face the
    // light (top left): lighter, dithered into the shadow side; snow on the top of each peak.
    for (let x = 0; x < w; x++) {
      const top = Math.round(height(x))
      let owner = peaks[0]
      let best = Infinity
      for (const p of peaks) {
        const y = p.y + Math.abs(x - p.x) * p.s
        if (y < best) {
          best = y
          owner = p
        }
      }
      const lit = x < owner.x
      for (let y = top + 1; y < h; y++) {
        const depth = y - top
        if (lit && depth < 34 && (depth < 26 || (x + y) % 2 === 0)) g.set(x, y, P.mountFarLight)
        const fromPeak = y - owner.y
        if (fromPeak < 9 && depth < 5 - Math.abs(x - owner.x) * 0.08 && (fromPeak < 6 || (x + y) % 2 === 0)) {
          g.set(x, y, lit ? P.snow : P.mountFarLight)
        }
      }
    }
  })
  write('mountains.png', img)
  writeSheet('mountains.sprite.json', { image: 'mountains.png', pixelsPerUnit: PPU, filter: 'pixel', pivot: [0.5, 0] })
}

function makeHills() {
  const w = 1024
  const h = 144
  const r = rng(13)
  const trees = Array.from({ length: 70 }, () => ({ x: r() * w, size: 10 + r() * 16 }))
  const ground = (x) => 92 + Math.sin(x * 0.012) * 12 + Math.sin(x * 0.031 + 1) * 6
  const height = (x) => {
    let best = ground(x)
    for (const t of trees) {
      const dx = Math.abs(x - t.x)
      if (dx < t.size * 0.45) best = Math.min(best, ground(t.x) - t.size * 1.9 + dx * 4.2 * (1 + ((Math.round(x) % 3) === 0 ? 0.15 : 0)))
    }
    return best
  }
  const img = silhouette(w, h, height, P.tree, P.treeLight, (g) => {
    for (let x = 0; x < w; x++) {
      const top = Math.round(ground(x)) + 6
      for (let y = top; y < h; y++) if ((x * 7 + y * 3) % 11 === 0) g.set(x, y, P.hillLight)
    }
  })
  write('hills.png', img)
  writeSheet('hills.sprite.json', { image: 'hills.png', pixelsPerUnit: PPU, filter: 'pixel', pivot: [0.5, 0] })
}

// --- output ------------------------------------------------------------------------------

function write(name, img) {
  writeFileSync(join(outDir, name), encodePng(img))
}

function writeSheet(name, sheet) {
  const ordered = { format: 'foliage.sprite', version: 1, ...sheet }
  writeFileSync(join(outDir, name), JSON.stringify(ordered, null, 2) + '\n')
}

mkdirSync(outDir, { recursive: true })
makeHero()
makeGem()
makeWisp()
makeTerrain()
makeSky()
makeMountains()
makeHills()
console.log(`Wrote the Lantern platformer art to ${outDir}`)
