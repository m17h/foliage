/**
 * Reads an object's picture for effects that break it into pieces
 * (`shape: "picture"`): the frame its sprite shows now, as it is shown
 * (flips included), and where it is in the world. A grab is either live
 * (an effect component on the object: it follows the object and its
 * animation) or a snapshot (game code and behaviors breaking an object that
 * is about to go: the pixels and the place are kept).
 */
import type { BufferAttribute, Mesh, Object3D, Texture } from 'three'
import { DEFAULT_DISSOLVE, type DissolvePattern } from '@shared/sprite-dissolve'
import type { Emitter, EffectDoc } from '@shared/effects/format'
import type { SpriteView } from '../render/sprites'
import { makePictureSource, pictureCells, type PictureSource, type PixelReader } from './source'

/** A picture to cut into pieces once the effect is known (how big the pieces are depends on its part). */
export interface PictureGrab {
  width: number
  height: number
  /** Painted art (smooth filtering): pieces are blobs, never single tiny pixels. */
  smooth: boolean
  /** The order the sprite dissolves in (the pieces go in the same order). */
  pattern: DissolvePattern
  read: PixelReader
  /** The picture's quad in the world (live: follows the object). */
  matrix(): ArrayLike<number> | null
}

/** Largest image read back (bigger ones are not broken into pieces). */
const MAX_TEXELS = 4096 * 4096
const images = new WeakMap<Texture, { data: Uint8ClampedArray; width: number; height: number } | null>()
let canvas: HTMLCanvasElement | null = null

/** The RGBA pixels of a texture's image (read back once and kept per texture), or null when it cannot be read. */
function texturePixels(texture: Texture): { data: Uint8ClampedArray; width: number; height: number } | null {
  const known = images.get(texture)
  if (known !== undefined) return known
  let out: { data: Uint8ClampedArray; width: number; height: number } | null = null
  const image = texture.image as (CanvasImageSource & { width: number; height: number; data?: ArrayLike<number> }) | null
  try {
    if (image && image.width > 0 && image.height > 0 && image.width * image.height <= MAX_TEXELS) {
      if (image.data && image.data.length >= image.width * image.height * 4) {
        // A data texture (pictures drawn in code).
        out = { data: new Uint8ClampedArray(image.data as ArrayLike<number>), width: image.width, height: image.height }
      } else if (typeof document !== 'undefined') {
        canvas ??= document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          ctx.clearRect(0, 0, image.width, image.height)
          ctx.drawImage(image, 0, 0)
          out = { data: ctx.getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height }
          canvas.width = 1
          canvas.height = 1
        }
      }
    }
  } catch {
    out = null
  }
  images.set(texture, out)
  return out
}

/** The sprite on an object (its own, not a child object's), or null. */
export function spriteViewOf(object: Object3D | null | undefined): SpriteView | null {
  if (!object) return null
  const own = object.userData.spriteView as SpriteView | undefined
  if (own) return own
  for (const child of object.children) {
    const view = child.userData.spriteView as SpriteView | undefined
    if (view) return view
  }
  return null
}

/**
 * The picture an object's sprite shows now. `snapshot`: its pixels and place are kept as they are (it may be
 * destroyed right after); else it follows the object. Null without a sprite, or when its pixels cannot be read.
 */
export function grabPicture(object: Object3D | null | undefined, snapshot: boolean): PictureGrab | null {
  const view = spriteViewOf(object)
  const data = view?.sheet
  if (!view || !data || view.frameIndex < 0) return null
  const frame = data.frames[view.frameIndex]
  if (!frame) return null
  const mesh = view.object as Mesh
  if (!mesh.visible) return null
  const pixels = texturePixels(data.texture)
  if (!pixels) return null
  const uv = (mesh.geometry.getAttribute('uv') as BufferAttribute).array as ArrayLike<number>
  // The quad's corners as drawn: top-left, top-right, bottom-left (flips are in the UVs).
  const tlU = uv[0]!, tlV = uv[1]!, trU = uv[2]!, blV = uv[5]!
  const width = frame.width
  const height = frame.height
  const flipY = data.texture.flipY
  const sample = (x: number, y: number, out: Uint8ClampedArray | number[]) => {
    const u = tlU + ((x + 0.5) / width) * (trU - tlU)
    const v = blV + ((y + 0.5) / height) * (tlV - blV)
    const tx = Math.min(pixels.width - 1, Math.max(0, Math.floor(u * pixels.width)))
    const row = flipY ? (1 - v) * pixels.height : v * pixels.height
    const ty = Math.min(pixels.height - 1, Math.max(0, Math.floor(row)))
    const o = (ty * pixels.width + tx) * 4
    out[0] = pixels.data[o]!
    out[1] = pixels.data[o + 1]!
    out[2] = pixels.data[o + 2]!
    out[3] = pixels.data[o + 3]!
  }
  let read: PixelReader = sample
  if (snapshot) {
    // Kept as they are now (the animation or the image may change after).
    const kept = new Uint8ClampedArray(width * height * 4)
    const px = [0, 0, 0, 0]
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        sample(x, y, px)
        kept.set(px, (y * width + x) * 4)
      }
    }
    read = (x, y, out) => {
      const o = (y * width + x) * 4
      out[0] = kept[o]!
      out[1] = kept[o + 1]!
      out[2] = kept[o + 2]!
      out[3] = kept[o + 3]!
    }
  }
  mesh.updateWorldMatrix(true, false)
  const fixed = snapshot ? Float64Array.from(mesh.matrixWorld.elements) : null
  // Opacity and tint are the sprite's: a faded-out sprite breaks into nothing visible, so it is read as drawn.
  return {
    width,
    height,
    smooth: data.sheet.filter !== 'pixel',
    pattern: view.component.dissolve?.pattern ?? DEFAULT_DISSOLVE.pattern,
    read,
    matrix: fixed ? () => fixed : () => (mesh.parent ? mesh.matrixWorld.elements : null),
  }
}

/** The first part of an effect that breaks the object's picture, or null. */
export function picturePart(doc: EffectDoc): Emitter | null {
  return doc.emitters.find((e) => e.shape.type === 'picture' && !e.beam && !e.ribbon && !e.distort) ?? null
}

/** Cuts a grabbed picture into the pieces an effect's picture part wants. */
export function pictureSourceFor(grab: PictureGrab, doc: EffectDoc, once = false): PictureSource | null {
  const part = picturePart(doc)
  if (!part) return null
  const cut = pictureCells(grab.read, { width: grab.width, height: grab.height, chunk: part.shape.chunk, max: part.max, pattern: grab.pattern, smooth: grab.smooth })
  return makePictureSource(cut, grab.width, grab.height, grab.matrix, once)
}

/**
 * The picture of an object's sprite as it is drawn now, for an effect playing on the object (its `effect`
 * component, or one attached to it): cut again whenever the sprite shows another frame, so pieces break
 * off the frame on screen. Before the sprite has loaded it has no pieces (the part comes from a ball).
 */
export class LivePictureSource implements PictureSource {
  emitted = 0
  onProgress: ((share: number) => void) | null = null
  readonly once = false
  private cut: PictureSource | null = null
  private sheet: unknown = null
  private frame = -1
  private u0 = NaN
  private u1 = NaN

  constructor(
    private readonly owner: Object3D,
    private readonly part: Pick<Emitter, 'max'> & { shape: Pick<Emitter['shape'], 'chunk'> },
  ) {}

  /** Cuts the picture again when the sprite shows something else. */
  private refresh(): void {
    const view = spriteViewOf(this.owner)
    const sheet = view?.sheet ?? null
    const frame = view?.frameIndex ?? -1
    const uv = view ? ((view.object as Mesh).geometry.getAttribute('uv') as BufferAttribute).array : null
    const u0 = uv ? uv[0]! : NaN
    const u1 = uv ? uv[2]! : NaN
    if (sheet === this.sheet && frame === this.frame && u0 === this.u0 && u1 === this.u1) return
    this.sheet = sheet
    this.frame = frame
    this.u0 = u0
    this.u1 = u1
    const grab = grabPicture(this.owner, false)
    if (!grab) {
      this.cut = null
      return
    }
    const cells = pictureCells(grab.read, { width: grab.width, height: grab.height, chunk: this.part.shape.chunk, max: this.part.max, pattern: grab.pattern, smooth: grab.smooth })
    this.cut = makePictureSource(cells, grab.width, grab.height, grab.matrix)
    if (this.emitted > this.cut.count) this.emitted = 0
  }

  get cells(): Float32Array {
    return this.cut?.cells ?? EMPTY
  }
  get count(): number {
    return this.cut?.count ?? 0
  }
  get cellW(): number {
    return this.cut?.cellW ?? 1
  }
  get cellH(): number {
    return this.cut?.cellH ?? 1
  }
  get chunk(): number {
    return this.cut?.chunk ?? 1
  }

  matrix(): ArrayLike<number> | null {
    this.refresh()
    return this.cut ? this.cut.matrix() : null
  }
}

const EMPTY = new Float32Array(0)
