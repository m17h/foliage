/**
 * What the effect stage (workbench, view_effect, thumbnails) adds for effects
 * that bend the picture or break an object's picture, so both show:
 *
 *   - a little scene behind the effect (a bend of an empty background is
 *     invisible): a brick wall (and a stone floor in 3D) in tones of the
 *     set's colors, whose straight lines show every bend, in whole art
 *     pixels in 2D;
 *   - a little test creature for parts that come from the object's own
 *     picture (`shape: "picture"`), which breaks apart into its pixels and
 *     dissolves in step with them, as an enemy would in the game.
 */
import {
  BufferAttribute,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type BufferGeometry,
  type Material,
} from 'three'
import type { EffectDoc } from '@shared/effects/format'
import { DEFAULT_DISSOLVE } from '@shared/sprite-dissolve'
import { createSpriteMaterial } from '@runtime/render/sprites/assets'
import { addDissolveAttributes, writeDissolve } from '@runtime/render/sprites/dissolve'
import type { PictureGrab } from '@runtime/effects/sprite-source'

/** The effect has a part that bends the picture behind it. */
export function hasBends(doc: EffectDoc): boolean {
  return doc.emitters.some((e) => !!e.distort)
}

/** The effect has a part that breaks the object's own picture into pieces. */
export function breaksPicture(doc: EffectDoc): boolean {
  return doc.emitters.some((e) => e.shape.type === 'picture' && !e.distort && !e.beam && !e.ribbon)
}

// --- the little scene behind it ------------------------------------------------------------------

const _a = new Color()
const _c = new Color()

/**
 * Texels of one repeat of the brick wall: bricks of 8 x 4 (mortar included), every other row shifted, with
 * an arched window and darker weathered patches (never green: the test creature is), so a smooth bend that moves whole areas (a wobble) shows against
 * something that does not repeat every brick.
 */
const WALL_W = 64
const WALL_H = 32
/** Texels of one repeat of the stone floor (2 x 2 flagstones of 8). */
const FLOOR_N = 16

/** A small repeatable picture; pixel art keeps hard texels, 3D is filtered smoothly. */
function sceneTexture(width: number, height: number, pixel: boolean): DataTexture {
  const texture = new DataTexture(new Uint8Array(width * height * 4), width, height, RGBAFormat, UnsignedByteType)
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = pixel ? NearestFilter : LinearFilter
  texture.minFilter = pixel ? NearestFilter : LinearMipmapLinearFilter
  texture.generateMipmaps = !pixel
  texture.anisotropy = pixel ? 1 : 4
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  return texture
}

/** The same small numbers every time (each brick its own shade). */
function hash(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return h - Math.floor(h)
}

/** Lightness steps of the scene around a background: lighter on dark sets, darker on light ones, so the scene always reads. */
function tones(background: string): { h: number; s: number; base: number; dir: number } {
  _a.set(background)
  const hsl = { h: 0, s: 0, l: 0 }
  _a.getHSL(hsl)
  // Bricks a little lighter than a dark or mid set, a little darker than a light one.
  return { h: hsl.h, s: Math.min(0.35, hsl.s * 0.9), base: hsl.l, dir: hsl.l > 0.6 ? -1 : 1 }
}

function put(data: Uint8Array, i: number, h: number, s: number, l: number): void {
  _c.setHSL(((h % 1) + 1) % 1, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l)))
  const hex = _c.getHex()
  data[i * 4] = (hex >> 16) & 255
  data[i * 4 + 1] = (hex >> 8) & 255
  data[i * 4 + 2] = hex & 255
  data[i * 4 + 3] = 255
}

/** Where the wall's window is (texels from the top left): an arch of 8 x 13 with a sill below. */
const WINDOW = { x: 44, y: 7, w: 8, h: 13 }
/** Weathered patches: middle and radius in texels. */
const WORN = [
  { x: 12, y: 27, r: 6 },
  { x: 30, y: 4, r: 4 },
  { x: 58, y: 25, r: 5 },
]

function inWindow(x: number, y: number): boolean {
  const { x: wx, y: wy, w, h } = WINDOW
  if (x < wx || x >= wx + w || y < wy || y >= wy + h) return false
  // The arch: a half circle over the top.
  const r = w / 2
  const dy = y - (wy + r)
  if (dy >= 0) return true
  const dx = x + 0.5 - (wx + r)
  return dx * dx + (dy + 0.5) * (dy + 0.5) <= r * r
}

/** How weathered a texel is (0..1), wrapping round the repeat. */
function worn(x: number, y: number): number {
  let best = 0
  for (const m of WORN) {
    const dx = Math.min(Math.abs(x - m.x), WALL_W - Math.abs(x - m.x))
    const dy = Math.min(Math.abs(y - m.y), WALL_H - Math.abs(y - m.y))
    const d = Math.hypot(dx, dy * 1.4) / m.r + (hash(x, y) - 0.5) * 0.5
    best = Math.max(best, 1 - d)
  }
  return Math.max(0, Math.min(1, best * 2))
}

/** A brick wall in tones of the background: straight mortar lines show every bend, each brick its own shade. */
function paintWall(texture: DataTexture, background: string): void {
  const { h, s, base, dir } = tones(background)
  const data = texture.image.data as Uint8Array
  for (let y = 0; y < WALL_H; y++) {
    const row = Math.floor(y / 4)
    const shift = row % 2 ? 4 : 0
    const inY = y % 4
    for (let x = 0; x < WALL_W; x++) {
      const i = (WALL_H - 1 - y) * WALL_W + x
      // The window: dark glass with a lighter frame inside its edge, and a sill under it.
      if (inWindow(x, y)) {
        const frame = !inWindow(x - 1, y) || !inWindow(x + 1, y) || !inWindow(x, y - 1)
        const bar = x === WINDOW.x + WINDOW.w / 2 || y === WINDOW.y + 8
        put(data, i, h, s * 0.8, frame || bar ? base + 0.03 * dir : base - (dir > 0 ? 0.12 : 0.3))
        continue
      }
      if (y === WINDOW.y + WINDOW.h && x >= WINDOW.x - 1 && x <= WINDOW.x + WINDOW.w) {
        put(data, i, h, s, base + 0.14 * dir)
        continue
      }
      const bx = (x + shift) % WALL_W
      const brick = Math.floor(bx / 8)
      const inX = bx % 8
      const wear = worn(x, y)
      // Rows from the top: the mortar line is each brick's bottom row and its last column.
      if (inY === 3 || inX === 7) {
        put(data, i, h, s * 0.6, base - (0.05 + wear * 0.02) * dir)
        continue
      }
      const shade = (hash(brick, row) - 0.5) * 0.07
      const edge = inY === 0 ? 0.035 : inY === 2 ? -0.02 : 0
      put(data, i, h, s, base + (0.085 + shade + edge - wear * 0.045) * dir)
    }
  }
  texture.needsUpdate = true
}

/** A stone floor in tones of the ground: flagstones with dark joints. */
function paintFloor(texture: DataTexture, ground: string): void {
  const { h, s, base, dir } = tones(ground)
  const data = texture.image.data as Uint8Array
  for (let y = 0; y < FLOOR_N; y++) {
    for (let x = 0; x < FLOOR_N; x++) {
      const i = y * FLOOR_N + x
      if (x % 8 === 7 || y % 8 === 7) {
        put(data, i, h, s * 0.6, base - 0.04 * dir)
        continue
      }
      const shade = (hash(Math.floor(x / 8) + 5, Math.floor(y / 8) + 3) - 0.5) * 0.06
      const edge = y % 8 === 0 || x % 8 === 0 ? 0.025 : 0
      put(data, i, h, s, base + (0.07 + shade + edge) * dir)
    }
  }
  texture.needsUpdate = true
}

/** Texels a pixel-art wall's texel spans (whole art pixels, dividing the wall's span so the grid stays on the art's). */
const PIXEL_STEPS = [1, 2, 3, 4, 6, 8]

/**
 * The little scene behind a bending effect (a bend of an empty background is invisible): a brick wall
 * and, in 3D, a stone floor, in tones of the set's colors. Straight lines and edges show every bend, and
 * it reads as a place, not a test card. Bricks are whole art pixels in 2D, a size to suit the effect.
 */
export class BendBackdrop {
  readonly wall: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly texture: DataTexture
  private readonly floorTexture: DataTexture

  constructor(
    private readonly pixel: number,
    extent: number,
  ) {
    this.texture = sceneTexture(WALL_W, WALL_H, !!pixel)
    this.floorTexture = sceneTexture(FLOOR_N, FLOOR_N, !!pixel)
    // Unlit: the scene shows on every set, the dark one too.
    const material = new MeshBasicMaterial({ map: this.texture, side: DoubleSide })
    this.wall = new Mesh(new PlaneGeometry(1, 1), material)
    this.wall.name = 'Little scene'
    this.wall.raycast = () => {}
    if (pixel) {
      // 2D: behind everything; a texel is whole art pixels (more for wide effects framed from far).
      const span = 384
      const wanted = (extent * pixel) / 40
      const step = PIXEL_STEPS.reduce((best, k) => (Math.abs(k - wanted) < Math.abs(best - wanted) ? k : best), 1)
      const texel = step / pixel
      this.wall.scale.set(span, span, 1)
      this.wall.position.set(0, 0, -2)
      this.texture.repeat.set(span / (WALL_W * texel), span / (WALL_H * texel))
    } else {
      // 3D: a wall behind the effect, facing the stage's camera; bricks a third of the effect wide.
      const span = Math.max(40, extent * 30)
      const brick = Math.max(0.12, extent / 3)
      this.wall.scale.set(span, span, 1)
      this.texture.repeat.set(span / (brick * (WALL_W / 8)), span / (brick * (WALL_H / 8)))
      const dir = { x: 0.62, z: 0.78 }
      const len = Math.hypot(dir.x, dir.z)
      const back = Math.max(1.5, extent * 1.4)
      this.wall.position.set((-dir.x / len) * back, span / 2 - 0.01, (-dir.z / len) * back)
      this.wall.rotation.y = Math.atan2(dir.x, dir.z)
      const stone = Math.max(0.15, extent / 2.5)
      this.floorTexture.repeat.set(span / (stone * 2), span / (stone * 2))
    }
  }

  /** The floor's own picture (3D). */
  floorMap(): DataTexture | null {
    return this.pixel ? null : this.floorTexture
  }

  setColors(background: string, ground: string): void {
    paintWall(this.texture, background)
    paintFloor(this.floorTexture, ground)
  }

  dispose(): void {
    this.wall.geometry.dispose()
    this.wall.material.dispose()
    this.texture.dispose()
    this.floorTexture.dispose()
  }
}

// --- the test creature --------------------------------------------------------------------------

/** Side of the test creature, art pixels. */
export const CREATURE_SIZE = 16

const CREATURE_COLORS = {
  k: [0x1d, 0x2b, 0x3a],
  g: [0x4b, 0xbf, 0x73],
  l: [0xa6, 0xe8, 0x8a],
  d: [0x2a, 0x8a, 0x5a],
  w: [0xf4, 0xf4, 0xf4],
} as const

/** A little green creature (16 x 16 pixel art, rows from the bottom): what the stage breaks apart. */
export function testCreature(): Uint8ClampedArray {
  const n = CREATURE_SIZE
  const out = new Uint8ClampedArray(n * n * 4)
  const body = (x: number, y: number) => x >= 0 && y >= 1 && x < n && y < n && ((x - 7.5) / 6.6) ** 2 + ((y - 6.2) / 5.8) ** 2 <= 1
  const put = (x: number, y: number, c: readonly number[]) => {
    const o = (y * n + x) * 4
    out[o] = c[0]!
    out[o + 1] = c[1]!
    out[o + 2] = c[2]!
    out[o + 3] = 255
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!body(x, y)) continue
      const edge = !body(x - 1, y) || !body(x + 1, y) || !body(x, y - 1) || !body(x, y + 1)
      if (edge) put(x, y, CREATURE_COLORS.k)
      else {
        const shade = (x - 7.5) * 0.6 - (y - 6.5) * 0.8
        put(x, y, shade < -3 ? CREATURE_COLORS.l : shade > 2.5 ? CREATURE_COLORS.d : CREATURE_COLORS.g)
      }
    }
  }
  // Eyes and a mouth.
  for (const [x, y] of [[4, 7], [5, 7], [4, 8], [5, 8], [10, 7], [11, 7], [10, 8], [11, 8]] as const) put(x, y, CREATURE_COLORS.w)
  for (const [x, y] of [[5, 7], [11, 7], [7, 4], [8, 4]] as const) put(x, y, CREATURE_COLORS.k)
  return out
}

/** The test creature as a sprite on the stage (dissolving as its pieces go), and its picture for the effect. */
export class TestCreature {
  readonly mesh: Mesh<BufferGeometry, Material>
  private readonly texture: DataTexture
  private readonly pixels = testCreature()

  constructor(pixel: number) {
    const n = CREATURE_SIZE
    this.texture = new DataTexture(new Uint8Array(this.pixels), n, n, RGBAFormat, UnsignedByteType)
    this.texture.colorSpace = SRGBColorSpace
    this.texture.magFilter = NearestFilter
    this.texture.minFilter = NearestFilter
    this.texture.generateMipmaps = false
    this.texture.needsUpdate = true
    const geometry = new PlaneGeometry(1, 1)
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(16).fill(1), 4))
    addDissolveAttributes(geometry, (size) => new BufferAttribute(new Float32Array(4 * size), size))
    this.mesh = new Mesh(geometry, createSpriteMaterial(this.texture, null, false, false))
    this.mesh.name = 'Test creature'
    this.mesh.raycast = () => {}
    // One art pixel a pixel in 2D; a meter tall in 3D.
    const size = pixel ? n / pixel : 1
    this.mesh.scale.set(size, size, 1)
    this.mesh.position.set(0, size / 2, 0.01)
  }

  /** How much of it has broken off (0..1): it dissolves in the same order. */
  setBroken(share: number): void {
    writeDissolve(this.mesh.geometry, { ...DEFAULT_DISSOLVE, amount: share }, CREATURE_SIZE, CREATURE_SIZE, false)
  }

  /** Its picture, where it is drawn (follows the mesh). */
  grab(): PictureGrab {
    const n = CREATURE_SIZE
    const pixels = this.pixels
    const mesh = this.mesh
    return {
      width: n,
      height: n,
      smooth: false,
      pattern: 'noise',
      read: (x, y, out) => {
        const o = (y * n + x) * 4
        out[0] = pixels[o]!
        out[1] = pixels[o + 1]!
        out[2] = pixels[o + 2]!
        out[3] = pixels[o + 3]!
      },
      matrix: () => {
        mesh.updateWorldMatrix(true, false)
        return mesh.matrixWorld.elements
      },
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as Material).dispose()
    this.texture.dispose()
  }
}
