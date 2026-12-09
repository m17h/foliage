/**

 * Example characters that move by themselves, to start from: a snake (a

 * chain that follows and slithers, top-down), a spider (legs that step,

 * side view), a jellyfish (tentacle chains that wave and hang) and a

 * painted hero (smooth art whose arms and legs bend). Their pictures are

 * drawn here, so the editor ("New layered character…" › Example) and the

 * agent (`create_character` with `example`) make the same files.

 */

import { readRig, type RigDoc, type Vec2 } from './format'

import { createImage, parseHex, type PixelImage } from './image'

import { motionsForRig } from './motions'

import { setAnimation } from './ops'

import { RigComposer } from './compose'



export const RIG_EXAMPLES = {

  snake: { label: 'Snake', hint: 'Top-down; its body follows the head and slithers (a chain)' },

  spider: { label: 'Spider', hint: 'Side view; eight legs step by themselves' },

  jellyfish: { label: 'Jellyfish', hint: 'Side view; tentacles wave and hang (chains)' },

  painted: { label: 'Painted hero', hint: 'Smooth art; arms, legs and body bend instead of hinging' },

} as const

export type RigExample = keyof typeof RIG_EXAMPLES



export interface BuiltExample {

  doc: RigDoc

  /** Pictures by path relative to the character file. */

  images: Record<string, PixelImage>

}



// --- a tiny painter ------------------------------------------------------------------------



type Rgb = [number, number, number]

const hex = (h: string): Rgb => parseHex(h)

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]



function put(img: PixelImage, x: number, y: number, c: Rgb, a = 255): void {

  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return

  const o = (y * img.width + x) * 4

  img.data[o] = Math.round(c[0])

  img.data[o + 1] = Math.round(c[1])

  img.data[o + 2] = Math.round(c[2])

  img.data[o + 3] = Math.round(a)

}



/** Pixel art: a filled ellipse lit from the top (three tones). */

function blob(img: PixelImage, cx: number, cy: number, rx: number, ry: number, light: string, mid: string, dark: string): void {

  for (let y = 0; y < img.height; y++) {

    for (let x = 0; x < img.width; x++) {

      const dx = (x + 0.5 - cx) / rx

      const dy = (y + 0.5 - cy) / ry

      const d = dx * dx + dy * dy

      if (d > 1) continue

      put(img, x, y, hex(dy < -0.35 && d < 0.6 ? light : dy > 0.45 || d > 0.8 ? dark : mid))

    }

  }

}



function rigOf(raw: Record<string, unknown>): RigDoc {

  const parsed = readRig(raw)

  if (!parsed.ok) throw new Error(parsed.error)

  return parsed.rig

}



// --- the examples -----------------------------------------------------------------------------



function snake(name: string, dir: string): BuiltExample {

  const head = createImage(9, 7)

  blob(head, 4.5, 3.5, 4.5, 3.5, '#9be36a', '#5fb34a', '#2f6e3a')

  put(head, 6, 2, hex('#14161c'))

  put(head, 6, 4, hex('#14161c'))

  put(head, 8, 3, hex('#d9455f'))

  const body = createImage(6, 6)

  blob(body, 3, 3, 3, 3, '#8fd65f', '#5fb34a', '#2f6e3a')

  put(body, 2, 3, hex('#e7d36a'))

  put(body, 3, 3, hex('#e7d36a'))

  const tip = createImage(5, 4)

  blob(tip, 2.5, 2, 2.5, 1.6, '#8fd65f', '#5fb34a', '#2f6e3a')

  const doc = rigOf({

    name,

    size: [128, 112],

    origin: [66, 56],

    pixelsPerUnit: 16,

    outline: { mode: 'character', color: '#1c1626' },

    parts: [

      { name: 'head', image: `${dir}/head.png`, pivot: [4, 3.5], at: [0, 0], order: 10 },

      {

        name: 'body', parent: 'head', image: `${dir}/body.png`, pivot: [5, 3], at: [-3, 0], order: 5,

        chain: { count: 14, tip: `${dir}/tip.png`, follow: { maxBend: 28, straighten: 0.03 }, wave: { amplitude: 24, length: 7, speed: 1 } },

      },

    ],

    animations: {

      idle: { fps: 10, frames: 20, poses: [{ f: 0, parts: { head: { rot: -4 } } }, { f: 10, parts: { head: { rot: 4 } } }] },

      move: { fps: 10, frames: 10, speed: 40, poses: [{ f: 0, parts: {} }] },

    },

  })

  return { doc, images: { [`${dir}/head.png`]: head, [`${dir}/body.png`]: body, [`${dir}/tip.png`]: tip } }

}



function spider(name: string, dir: string): BuiltExample {

  const body = createImage(16, 9)

  blob(body, 10.5, 4.5, 5.5, 4.5, '#7d6aa8', '#4f3f78', '#2a2147')

  blob(body, 3.5, 5, 3.5, 3, '#7d6aa8', '#4f3f78', '#2a2147')

  put(body, 1, 4, hex('#f25c5c'))

  put(body, 2, 4, hex('#f25c5c'))

  const near = (len: number) => {

    const img = createImage(2, len)

    for (let y = 0; y < len; y++) {

      put(img, 0, y, hex('#3a2e5c'))

      put(img, 1, y, hex(y < len - 1 ? '#5b4a8a' : '#3a2e5c'))

    }

    return img

  }

  const far = (len: number) => {

    const img = createImage(2, len)

    for (let y = 0; y < len; y++) for (let x = 0; x < 2; x++) put(img, x, y, hex('#2a2147'))

    return img

  }

  const images: Record<string, PixelImage> = {

    [`${dir}/body.png`]: body,

    [`${dir}/thigh.png`]: near(8),

    [`${dir}/shin.png`]: near(12),

    [`${dir}/thigh-far.png`]: far(8),

    [`${dir}/shin-far.png`]: far(12),

  }

  // Four legs a side: thighs up and out, shins down to the ground (knees point away from the body).

  const legs: Record<string, unknown>[] = []

  const attach = [5, 2, -1, -4]

  const thighTurn = [-140, -115, 115, 140]

  const shinWorld = [-28, -8, 8, 28]

  const feet: string[] = []

  for (const side of ['Near', 'Far'] as const) {

    attach.forEach((x, i) => {

      const thigh = `thigh${side}${i + 1}`

      const shin = `shin${side}${i + 1}`

      const far = side === 'Far'

      legs.push({ name: thigh, parent: 'body', image: `${dir}/${far ? 'thigh-far' : 'thigh'}.png`, pivot: [1, 0.5], at: [x + (far ? 1 : 0), far ? -1 : 1], rotation: thighTurn[i]! + (far ? (i < 2 ? -8 : 8) : 0), order: far ? 1 : 30 })

      legs.push({ name: shin, parent: thigh, image: `${dir}/${far ? 'shin-far' : 'shin'}.png`, pivot: [1, 0.5], at: [0, 7], rotation: shinWorld[i]! - thighTurn[i]!, order: far ? 0 : 31 })

      feet.push(shin)

    })

  }

  let doc = rigOf({

    name,

    size: [48, 36],

    origin: [24, 34],

    pixelsPerUnit: 16,

    outline: { mode: 'character', color: '#140f22' },

    parts: [{ name: 'body', image: `${dir}/body.png`, pivot: [8, 4.5], at: [0, -13], order: 10 }, ...legs],

    legs: { feet, stride: 4, lift: 3, stepTime: 0.12, bob: 1, ground: 'side' },

    animations: {

      idle: { fps: 8, frames: 16, poses: [{ f: 0, parts: { body: { y: 0 } } }, { f: 8, parts: { body: { y: 1 } } }] },

      walk: { fps: 12, frames: 12, speed: 32, poses: [{ f: 0, parts: { body: { rot: -2 } } }, { f: 6, parts: { body: { rot: 0 } } }] },

    },

  })

  // Stand on the ground: lift or lower the body so the lowest foot touches the origin line.

  const composer = new RigComposer((s) => images[typeof s === 'string' ? s : 'image' in s ? s.image : ''] ?? null)

  const lowest = Math.max(...feet.map((f) => composer.restEnd(doc, doc.parts.find((p) => p.name === f)!)[1]))

  const shift = Math.round(34 - lowest)

  doc = { ...doc, parts: doc.parts.map((p) => (p.name === 'body' ? { ...p, at: [p.at[0], p.at[1] + shift] as Vec2 } : p)) }

  // Feet next to each other take turns.

  const ends = feet.map((f) => composer.restEnd(doc, doc.parts.find((p) => p.name === f)!))

  const order = feet.map((_, i) => i).sort((a, b) => ends[a]![0] - ends[b]![0] || ends[a]![1] - ends[b]![1])

  const groups = new Array<number>(feet.length).fill(0)

  order.forEach((i, k) => (groups[i] = k % 2))

  doc = { ...doc, legs: { ...doc.legs!, groups } }

  return { doc, images }

}



function jellyfish(name: string, dir: string): BuiltExample {

  const bell = createImage(18, 12)

  for (let y = 0; y < 12; y++) {

    for (let x = 0; x < 18; x++) {

      const dx = (x + 0.5 - 9) / 9

      const dy = (y + 0.5 - 11) / 11

      if (dx * dx + dy * dy > 1 || y > 10) continue

      put(bell, x, y, hex(dy < -0.75 ? '#ffd6f2' : dy < -0.35 ? '#f59ad8' : '#c45fb0'), 235)

    }

  }

  put(bell, 6, 7, hex('#3a1f45'))

  put(bell, 11, 7, hex('#3a1f45'))

  const seg = createImage(3, 5)

  for (let y = 0; y < 5; y++) {

    put(seg, 0, y, hex('#c45fb0'))

    put(seg, 1, y, hex('#f59ad8'))

    put(seg, 2, y, hex('#a24a93'))

  }

  const tip = createImage(2, 4)

  for (let y = 0; y < 4; y++) {

    put(tip, 0, y, hex('#f59ad8'))

    if (y < 3) put(tip, 1, y, hex('#c45fb0'))

  }

  const tentacles = [-6, -2, 2, 6].map((x, i) => ({

    name: `tentacle${i + 1}`, parent: 'bell', image: `${dir}/tentacle.png`, pivot: [1.5, 0], at: [x, 4], order: i % 2 ? 2 : 1,

    chain: { count: 7, tip: `${dir}/tip.png`, wave: { amplitude: 10 + i * 2, length: 5 + (i % 2), speed: 0.8 + i * 0.1 }, hang: { gravity: 0.4, stiffness: 0.55, damping: 0.4 } },

  }))

  const doc = rigOf({

    name,

    size: [48, 64],

    origin: [24, 60],

    pixelsPerUnit: 16,

    outline: { mode: 'character', color: '#2a1036' },

    parts: [{ name: 'bell', image: `${dir}/bell.png`, pivot: [9, 7], at: [0, -46], order: 5 }, ...tentacles],

    animations: {

      idle: { fps: 10, frames: 20, poses: [{ f: 0, parts: { bell: { y: 0, squash: 0 } } }, { f: 6, parts: { bell: { y: -2, squash: -0.12 } } }, { f: 12, parts: { bell: { y: -1, squash: 0.08 } } }] },

      swim: { fps: 12, frames: 12, speed: 24, poses: [{ f: 0, parts: { bell: { squash: 0.15 } } }, { f: 4, parts: { bell: { squash: -0.15, y: -2 } } }] },

    },

  })

  return { doc, images: { [`${dir}/bell.png`]: bell, [`${dir}/tentacle.png`]: seg, [`${dir}/tip.png`]: tip } }

}



// --- painted art: shapes by distance, shaded round, outlined ------------------------------------



/** A shape of painted art: its signed distance (negative inside, pixels) and its color at a point. */

interface PaintShape {

  sd(x: number, y: number): number

  color(x: number, y: number, d: number): Rgb

  /** How opaque it is over what is under it (blush, fold lines). */

  alpha?: number

  /** A detail inside the silhouette (eyes, a belt): not part of the outline. */

  detail?: boolean

}



const segDistance = (x: number, y: number, a: Vec2, b: Vec2): { d: number; t: number } => {

  const vx = b[0] - a[0]

  const vy = b[1] - a[1]

  const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1)))

  return { d: Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t), t }

}



/** A capsule from a to b whose radius goes from ra to rb. */

const taper = (a: Vec2, b: Vec2, ra: number, rb = ra) => (x: number, y: number) => {

  const { d, t } = segDistance(x, y, a, b)

  return d - (ra + (rb - ra) * t)

}



const ellipseSd = (cx: number, cy: number, rx: number, ry: number) => (x: number, y: number) => {

  const k = Math.hypot((x - cx) / rx, (y - cy) / ry)

  return (k - 1) * Math.min(rx, ry)

}



const boxSd = (cx: number, cy: number, hx: number, hy: number, r = 0) => (x: number, y: number) => {

  const qx = Math.abs(x - cx) - hx + r

  const qy = Math.abs(y - cy) - hy + r

  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r

}



/** Light comes from the upper left (y down). */

const LIGHT: Vec2 = [-0.55, -0.83]



/**

 * A round, lit color for a shape: lighter where its edge faces the light, darker where it faces away,

 * deeper in the middle as it is. `depth`: how far in (pixels) the shading reaches.

 */

function lit(sd: (x: number, y: number) => number, tones: readonly [string, string, string], depth: number): PaintShape['color'] {

  const base = hex(tones[0])

  const shade = hex(tones[1])

  const light = hex(tones[2])

  return (x, y, d) => {

    const nx = sd(x + 0.5, y) - sd(x - 0.5, y)

    const ny = sd(x, y + 0.5) - sd(x, y - 0.5)

    const len = Math.hypot(nx, ny) || 1

    const facing = (nx * LIGHT[0] + ny * LIGHT[1]) / len

    const edge = Math.max(0, Math.min(1, 1 + d / depth))

    if (facing > 0) return mix(base, light, Math.pow(edge, 0.8) * facing * 0.75)

    return mix(base, shade, Math.pow(edge, 0.7) * -facing * 0.85)

  }

}



const flat = (color: string): PaintShape['color'] => {

  const c = hex(color)

  return () => c

}



/** A part whose body shapes take shading as given, with the details and a soft dark outline. */

function paint(width: number, height: number, shapes: PaintShape[], outline = '#2b1d29', line = 1.8): PixelImage {

  const img = createImage(width, height)

  const ink = hex(outline)

  for (let y = 0; y < height; y++) {

    for (let x = 0; x < width; x++) {

      const px = x + 0.5

      const py = y + 0.5

      let body = Infinity

      for (const s of shapes) if (!s.detail) body = Math.min(body, s.sd(px, py))

      const cover = Math.max(0, Math.min(1, 0.5 - body))

      if (cover <= 0) continue

      let c: Rgb | null = null

      for (const s of shapes) {

        const d = s.sd(px, py)

        const k = Math.max(0, Math.min(1, 0.5 - d)) * (s.alpha ?? 1)

        if (k <= 0) continue

        const own = s.color(px, py, d)

        c = c ? mix(c, own, k) : own

      }

      if (!c) continue

      // The outline: a band just inside the silhouette.

      c = mix(c, ink, Math.max(0, Math.min(1, line + 0.5 + body)))

      put(img, x, y, c, cover * 255)

    }

  }

  return img

}



/** A body shape, lit. */

const shape = (sd: (x: number, y: number) => number, tones: readonly [string, string, string], depth: number, extra: Partial<PaintShape> = {}): PaintShape => ({ sd, color: lit(sd, tones, depth), ...extra })



function painted(name: string, dir: string): BuiltExample {

  const skin = ['#f0c4a0', '#c58867', '#ffe3cd'] as const

  const tunic = ['#3f7fc9', '#24497f', '#8fc0f2'] as const

  const trim = ['#e8b64c', '#a8742a', '#fff0b0'] as const

  const pants = ['#4a4458', '#2a2533', '#77708c'] as const

  const leather = ['#8a5634', '#56301d', '#c08458'] as const

  const hair = ['#5a3726', '#33190f', '#9a6440'] as const

  const scarf = ['#d9483f', '#8e2328', '#ff8a6e'] as const



  // Torso (60 x 88; the hip pivot near the bottom): a tunic flaring a little at the hem, a belt with a

  // buckle, a strap across it and a scarf at the neck.

  const tunicSd = taper([30, 24], [30, 66], 18, 22)

  const torso = paint(60, 88, [

    shape(tunicSd, tunic, 9),

    shape(boxSd(30, 76, 21, 6, 5), tunic, 6),

    { sd: boxSd(30, 79, 20, 1.2), color: flat(trim[0]), detail: true },

    { sd: taper([30, 30], [30, 56], 1), color: flat(tunic[1]), alpha: 0.45, detail: true },

    { sd: taper([19, 17], [44, 60], 2.6), color: lit(taper([19, 17], [44, 60], 2.6), leather, 2), detail: true },

    { sd: boxSd(30, 63, 21, 4.2, 1.5), color: lit(boxSd(30, 63, 21, 4.2, 1.5), leather, 3), detail: true },

    { sd: boxSd(37, 63, 4, 3.4, 1), color: lit(boxSd(37, 63, 4, 3.4, 1), trim, 2), detail: true },

    { sd: boxSd(37, 63, 1.6, 1.4, 0.5), color: flat(leather[1]), detail: true },

    shape(taper([20, 16], [42, 18], 6.5, 6), scarf, 4),

  ])



  // Head (60 x 64; the pivot at the bottom of the neck), facing right: face, ear, hair with a fringe,

  // big eyes with a shine, brows, a nose, a small smile and a blush.

  const faceSd = ellipseSd(31, 32, 19, 18.5)

  const hairSd = (x: number, y: number) => {

    const cap = ellipseSd(28, 26, 21.5, 19)(x, y)

    // Where the hair stops: low at the back, a fringe of locks over the forehead.

    const line = x < 22 ? 44 : x < 30 ? 44 - (x - 22) * 2.4 : 23 + 3.2 * Math.abs(Math.sin((x - 30) * 0.42))

    return Math.max(cap, y - line)

  }

  const head = paint(60, 64, [

    shape(taper([29, 48], [29, 60], 6.5), skin, 4),

    shape(faceSd, skin, 8),

    shape(ellipseSd(20, 35, 4, 5.5), skin, 3),

    shape(hairSd, hair, 7),

    shape(taper([13, 22], [9, 38], 5, 3), hair, 3),

    { sd: ellipseSd(43, 40, 3.4, 2.2), color: flat('#f08a8a'), alpha: 0.4, detail: true },

    { sd: ellipseSd(37.5, 33.5, 3, 3.9), color: flat('#ffffff'), detail: true },

    { sd: ellipseSd(46.3, 33.2, 2.3, 3.7), color: flat('#ffffff'), detail: true },

    { sd: ellipseSd(38.4, 34.2, 2, 2.7), color: flat('#2a1e2c'), detail: true },

    { sd: ellipseSd(46.9, 33.9, 1.7, 2.5), color: flat('#2a1e2c'), detail: true },

    { sd: ellipseSd(37.7, 32.9, 0.8, 0.8), color: flat('#ffffff'), detail: true },

    { sd: ellipseSd(46.3, 32.7, 0.7, 0.7), color: flat('#ffffff'), detail: true },

    { sd: taper([34, 27.5], [40, 26.5], 0.9), color: flat(hair[1]), detail: true },

    { sd: taper([44, 26.5], [48.5, 27], 0.8), color: flat(hair[1]), detail: true },

    { sd: taper([48.6, 35.5], [49.4, 39.2], 1.1), color: flat(skin[1]), alpha: 0.6, detail: true },

    { sd: taper([42.5, 44.5], [46.5, 43.6], 0.8), color: flat('#7a2c35'), detail: true },

  ])



  // Upper arm (a sleeve with a band at the elbow), forearm ending in a gloved hand.

  const upperArm = paint(24, 56, [shape(taper([12, 12], [12, 44], 9.5, 8), tunic, 6), { sd: boxSd(12, 44, 8, 2.2, 1), color: lit(boxSd(12, 44, 8, 2.2, 1), trim, 2), detail: true }])

  const forearm = paint(22, 60, [

    shape(taper([11, 9], [11, 38], 7.5, 6.5), skin, 5),

    shape(boxSd(11, 40, 8, 4, 2.5), leather, 3),

    shape(ellipseSd(11.5, 49, 8, 8.5), leather, 5),

    { sd: taper([7, 52], [15, 52], 0.7), color: flat(leather[1]), alpha: 0.7, detail: true },

  ])

  // Thigh (trousers) and shin ending in a boot whose toe points the way the character faces.

  const thigh = paint(28, 64, [shape(taper([14, 13], [14, 52], 12, 10.5), pants, 7)])

  const shin = paint(32, 70, [

    shape(taper([13, 9], [13, 40], 10.5, 9.5), pants, 6),

    shape(taper([13, 44], [13, 58], 10.5, 10), leather, 6),

    shape(taper([12, 60], [23, 62], 7, 5.5), leather, 5),

    shape(boxSd(13, 43, 11, 3.5, 2), leather, 3),

    { sd: boxSd(17, 67, 13, 1.5, 1), color: flat(leather[1]), detail: true },

  ])



  const images: Record<string, PixelImage> = {

    [`${dir}/torso.png`]: torso,

    [`${dir}/head.png`]: head,

    [`${dir}/upper-arm.png`]: upperArm,

    [`${dir}/forearm.png`]: forearm,

    [`${dir}/thigh.png`]: thigh,

    [`${dir}/shin.png`]: shin,

  }

  const flex = { soft: 0.45 }

  let doc = rigOf({

    name,

    size: [224, 320],

    origin: [112, 304],

    pixelsPerUnit: 128,

    style: 'smooth',

    normals: 'derived',

    parts: [

      { name: 'torso', image: `${dir}/torso.png`, pivot: [30, 76], at: [0, -116], order: 30, flex: { soft: 0.4, breathe: { amount: 0.035, speed: 0.35 } } },

      { name: 'head', parent: 'torso', image: `${dir}/head.png`, pivot: [30, 58], at: [2, -64], order: 40 },

      { name: 'armBack', parent: 'torso', image: `${dir}/upper-arm.png`, pivot: [12, 10], at: [-6, -52], order: 10, flex, tint: '#c8cde0' },

      { name: 'forearmBack', parent: 'armBack', image: `${dir}/forearm.png`, pivot: [11, 8], at: [0, 40], order: 9, flex, tint: '#d8c8c0' },

      { name: 'thighBack', parent: 'torso', image: `${dir}/thigh.png`, pivot: [14, 12], at: [-6, -4], order: 20, flex, tint: '#c8cde0' },

      { name: 'shinBack', parent: 'thighBack', image: `${dir}/shin.png`, pivot: [13, 8], at: [0, 46], order: 19, flex, tint: '#c8cde0' },

      { name: 'thighFront', parent: 'torso', image: `${dir}/thigh.png`, pivot: [14, 12], at: [6, -4], order: 29, flex },

      { name: 'shinFront', parent: 'thighFront', image: `${dir}/shin.png`, pivot: [13, 8], at: [0, 46], order: 31, flex },

      { name: 'armFront', parent: 'torso', image: `${dir}/upper-arm.png`, pivot: [12, 10], at: [6, -52], order: 60, flex },

      { name: 'forearmFront', parent: 'armFront', image: `${dir}/forearm.png`, pivot: [11, 8], at: [0, 40], order: 61, flex },

    ],

  })

  const lookup = (s: unknown) => images[typeof s === 'string' ? s : ''] ?? null

  for (const [n, a] of Object.entries(motionsForRig(doc, lookup as never, ['idle', 'walk', 'run', 'jump', 'attack']))) doc = setAnimation(doc, n, a)

  // A wave hello: the forearm bends far, so the elbow curves.

  doc = setAnimation(doc, 'wave', rigOf({

    animations: {

      wave: {

        fps: 12, frames: 16, ease: 'smooth',

        poses: [

          { f: 0, parts: { armFront: -75, forearmFront: -60, head: 3 } },

          { f: 4, parts: { armFront: -85, forearmFront: -115 } },

          { f: 8, parts: { armFront: -75, forearmFront: -60, head: 1 } },

          { f: 12, parts: { armFront: -85, forearmFront: -115 } },

        ],

      },

    },

  }).animations.wave!)

  return { doc, images }

}



/** Builds an example character; picture paths go in `<stem>-parts/` next to the character file. */

export function buildExample(example: RigExample, name: string, stem: string): BuiltExample {

  const dir = `${stem}-parts`

  switch (example) {

    case 'snake':

      return snake(name, dir)

    case 'spider':

      return spider(name, dir)

    case 'jellyfish':

      return jellyfish(name, dir)

    case 'painted':

      return painted(name, dir)

  }

}

