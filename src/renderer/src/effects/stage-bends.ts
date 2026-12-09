/**
 * What the effect stage (workbench, view_effect, thumbnails) adds for effects
 * that bend the picture or break an object's picture, so both show:
 *
 *   - a test pattern behind the effect (a bend of an empty background is
 *     invisible): a checker in two tones of the set's background, in whole
 *     art pixels in 2D;
 *   - a little test creature for parts that come from the object's own
 *     picture (`shape: "picture"`), which breaks apart into its pixels and
 *     dissolves in step with them, as an enemy would in the game.
 */
import {
  BufferAttribute,
  Color,
  DataTexture,
  DoubleSide,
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

// --- the test pattern ---------------------------------------------------------------------------

const _a = new Color()
const _b = new Color()

/** A 2 x 2 checker in two tones around a background color (repeated by the material). */
function checkerTexture(): DataTexture {
  const texture = new DataTexture(new Uint8Array(16), 2, 2, RGBAFormat, UnsignedByteType)
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = NearestFilter
  texture.minFilter = NearestFilter
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.generateMipmaps = false
  return texture
}

function paintChecker(texture: DataTexture, background: string): void {
  _a.set(background)
  const hsl = { h: 0, s: 0, l: 0 }
  _a.getHSL(hsl)
  // Two tones a little either side of the background, so the set still reads as its color.
  const dark = Math.max(0, hsl.l - 0.08)
  const light = Math.min(1, hsl.l + (hsl.l < 0.25 ? 0.12 : 0.08))
  _a.setHSL(hsl.h, hsl.s, light)
  _b.setHSL(hsl.h, hsl.s, dark)
  const data = texture.image.data as Uint8Array
  const put = (i: number, c: Color) => {
    const hex = c.getHex()
    data[i * 4] = (hex >> 16) & 255
    data[i * 4 + 1] = (hex >> 8) & 255
    data[i * 4 + 2] = hex & 255
    data[i * 4 + 3] = 255
  }
  put(0, _a)
  put(1, _b)
  put(2, _b)
  put(3, _a)
  texture.needsUpdate = true
}

/** The test pattern behind a bending effect: a wall (and, in 3D, the floor) in a checker of the set's colors. */
export class BendBackdrop {
  readonly wall: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly texture = checkerTexture()
  private readonly floorTexture = checkerTexture()

  constructor(
    private readonly pixel: number,
    extent: number,
  ) {
    // Unlit: the pattern shows on every set, the dark one too.
    const material = new MeshBasicMaterial({ map: this.texture, side: DoubleSide })
    this.wall = new Mesh(new PlaneGeometry(1, 1), material)
    this.wall.name = 'Test pattern'
    this.wall.raycast = () => {}
    if (pixel) {
      // 2D: behind everything, cells of whole art pixels (3 at least, more for wide effects framed from far).
      const span = 400
      const cell = Math.max(3, Math.round((extent * pixel) / 10)) / pixel
      this.wall.scale.set(span, span, 1)
      this.wall.position.set(0, 0, -2)
      this.texture.repeat.set(span / (cell * 2), span / (cell * 2))
    } else {
      // 3D: a wall behind the effect, facing the stage's camera; cells of a fifth of the effect.
      const span = Math.max(40, extent * 30)
      const cell = Math.max(0.05, extent / 5)
      this.wall.scale.set(span, span, 1)
      this.texture.repeat.set(span / (cell * 2), span / (cell * 2))
      const dir = { x: 0.62, z: 0.78 }
      const len = Math.hypot(dir.x, dir.z)
      const back = Math.max(1.5, extent * 1.4)
      this.wall.position.set((-dir.x / len) * back, span / 2 - 0.01, (-dir.z / len) * back)
      this.wall.rotation.y = Math.atan2(dir.x, dir.z)
      this.floorTexture.repeat.set(span / (cell * 2), span / (cell * 2))
    }
  }

  /** The floor's own checker (3D). */
  floorMap(): DataTexture | null {
    return this.pixel ? null : this.floorTexture
  }

  setColors(background: string, ground: string): void {
    paintChecker(this.texture, background)
    paintChecker(this.floorTexture, ground)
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
