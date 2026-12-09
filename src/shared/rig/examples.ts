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

/** Painted art: a soft capsule from a to b with radius r, shaded round, anti-aliased. */
function capsule(img: PixelImage, a: Vec2, b: Vec2, r: number, base: string, shade: string, light: string): void {
  const c0 = hex(base)
  const cs = hex(shade)
  const cl = hex(light)
  const vx = b[0] - a[0]
  const vy = b[1] - a[1]
  const l2 = vx * vx + vy * vy || 1
  const len = Math.sqrt(l2)
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const t = Math.max(0, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / l2))
      const qx = a[0] + vx * t
      const qy = a[1] + vy * t
      const d = Math.hypot(px - qx, py - qy)
      const cover = Math.max(0, Math.min(1, r + 0.5 - d))
      if (cover <= 0) continue
      // Across the limb: -1 .. 1 (light from the upper left).
      const across = ((px - qx) * -vy + (py - qy) * vx) / len / r
      const k = Math.max(-1, Math.min(1, across))
      let c = k < 0 ? mix(c0, cl, Math.min(1, -k * 0.9) * 0.55) : mix(c0, cs, k * 0.75)
      c = mix(c, cs, Math.max(0, d / r - 0.85) * 1.5)
      const o = (y * img.width + x) * 4
      const prev = img.data[o + 3]! / 255
      const alpha = cover + prev * (1 - cover)
      for (let i = 0; i < 3; i++) img.data[o + i] = Math.round((c[i]! * cover + img.data[o + i]! * prev * (1 - cover)) / Math.max(1e-6, alpha))
      img.data[o + 3] = Math.round(alpha * 255)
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

function painted(name: string, dir: string): BuiltExample {
  const skin = ['#f2c7a5', '#c98f6b', '#ffe2cc'] as const
  const cloth = ['#4f7fd1', '#2f4f93', '#8cb4f0'] as const
  const pants = ['#3d3f52', '#24252f', '#62657c'] as const
  const limb = (w: number, h: number, r: number, c: readonly [string, string, string]) => {
    const img = createImage(w, h)
    capsule(img, [w / 2, r + 0.5], [w / 2, h - r - 0.5], r, c[0], c[1], c[2])
    return img
  }
  const torso = createImage(30, 44)
  capsule(torso, [15, 11], [15, 33], 11, cloth[0], cloth[1], cloth[2])
  const head = createImage(30, 32)
  capsule(head, [15, 15], [15, 17], 12.5, skin[0], skin[1], skin[2])
  for (const [x, y] of [[19, 15], [24, 15]] as const) for (let k = 0; k < 4; k++) put(head, x + (k % 2), y + Math.floor(k / 2), hex('#2a2230'))
  const images: Record<string, PixelImage> = {
    [`${dir}/torso.png`]: torso,
    [`${dir}/head.png`]: head,
    [`${dir}/upper-arm.png`]: limb(12, 28, 5.5, cloth),
    [`${dir}/forearm.png`]: limb(11, 28, 5, skin),
    [`${dir}/thigh.png`]: limb(14, 32, 6.5, pants),
    [`${dir}/shin.png`]: limb(13, 34, 6, pants),
  }
  const flex = { soft: 0.45 }
  let doc = rigOf({
    name,
    size: [112, 160],
    origin: [56, 152],
    pixelsPerUnit: 64,
    style: 'smooth',
    normals: 'derived',
    parts: [
      { name: 'torso', image: `${dir}/torso.png`, pivot: [15, 38], at: [0, -58], order: 30, flex: { soft: 0.4, breathe: { amount: 0.035, speed: 0.35 } } },
      { name: 'head', parent: 'torso', image: `${dir}/head.png`, pivot: [15, 29], at: [1, -32], order: 40 },
      { name: 'armBack', parent: 'torso', image: `${dir}/upper-arm.png`, pivot: [6, 5], at: [-3, -26], order: 10, flex, tint: '#c8cde0' },
      { name: 'forearmBack', parent: 'armBack', image: `${dir}/forearm.png`, pivot: [5.5, 4], at: [0, 20], order: 9, flex, tint: '#d8c8c0' },
      { name: 'thighBack', parent: 'torso', image: `${dir}/thigh.png`, pivot: [7, 6], at: [-3, -2], order: 20, flex, tint: '#c8cde0' },
      { name: 'shinBack', parent: 'thighBack', image: `${dir}/shin.png`, pivot: [6.5, 4], at: [0, 23], order: 19, flex, tint: '#c8cde0' },
      { name: 'thighFront', parent: 'torso', image: `${dir}/thigh.png`, pivot: [7, 6], at: [3, -2], order: 32, flex },
      { name: 'shinFront', parent: 'thighFront', image: `${dir}/shin.png`, pivot: [6.5, 4], at: [0, 23], order: 31, flex },
      { name: 'armFront', parent: 'torso', image: `${dir}/upper-arm.png`, pivot: [6, 5], at: [3, -26], order: 60, flex },
      { name: 'forearmFront', parent: 'armFront', image: `${dir}/forearm.png`, pivot: [5.5, 4], at: [0, 20], order: 61, flex },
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
