/**
 * Packing baked frames into the outputs: one sprite sheet image, its normal
 * map with the same layout, and the `*.sprite.json` that names the
 * animations per direction exactly as the sprite sheet contract wants
 * ("Walk@down-left", `directions`, `mirror`). The result is indistinguishable
 * in kind from a drawn sheet.
 *
 * Layout: a grid of equal cells, one row per (animation, direction) with its
 * drawings left to right, so the sheet reads like a contact sheet in the
 * sprite sheet editor. Very tall sheets wrap several sequences per row.
 */
import { SPRITE_FORMAT, SPRITE_VERSION, serializeSpriteSheet, type SpriteSheet } from '../sprite'
import { clipName } from './directions'

export interface PackedSequence {
  /** Sheet animation name ("Walk"). */
  animation: string
  /** Direction name ("" for one facing). */
  direction: string
  /** RGBA and normal map per drawing (frame size each). */
  frames: { rgba: Uint8Array; normal: Uint8Array }[]
  /** Base frames per drawing (holds) and the base rate. */
  repeats: number[]
  fps: number
  loop: boolean
  /** Ground speed in art pixels per second (walks and runs). */
  speed?: number
}

export interface PackInput {
  frameWidth: number
  frameHeight: number
  /** Pixel corner (from the top-left of a frame) that sits on the entity's position. */
  pivot: [number, number]
  pixelsPerUnit: number
  sequences: readonly PackedSequence[]
  /** Directions in the sheet (empty for one-facing art) and those drawn mirrored. */
  directions: readonly string[]
  mirror: Readonly<Record<string, string>>
  /** Direction whose frames also play under the plain animation name (shown when a sprite has no direction). */
  defaultDirection?: string
  /** File names relative to the sheet. */
  image: string
  normalMap: string
  /** Largest image side before sequences wrap (default 4096). */
  maxSide?: number
}

export interface PackOutput {
  width: number
  height: number
  image: Uint8Array
  normal: Uint8Array
  sheet: SpriteSheet
  text: string
  /** Frame index of each sequence's first drawing (row-major grid numbering). */
  firstFrame: number[]
}

export function packSheet(input: PackInput): PackOutput {
  const fw = input.frameWidth
  const fh = input.frameHeight
  const seqs = input.sequences
  const longest = Math.max(1, ...seqs.map((s) => s.frames.length))
  const maxSide = input.maxSide ?? 4096
  // Sequences per row: one, unless the sheet would get taller than maxSide.
  let perRow = 1
  while (perRow < seqs.length && Math.ceil(seqs.length / perRow) * fh > maxSide && (perRow + 1) * longest * fw <= maxSide) perRow++
  const columns = perRow * longest
  const rows = Math.max(1, Math.ceil(seqs.length / perRow))
  const width = columns * fw
  const height = rows * fh
  const image = new Uint8Array(width * height * 4)
  const normal = new Uint8Array(width * height * 4)
  const firstFrame: number[] = []
  const animations: SpriteSheet['animations'] = {}
  seqs.forEach((seq, s) => {
    const row = Math.floor(s / perRow)
    const col0 = (s % perRow) * longest
    firstFrame.push(row * columns + col0)
    seq.frames.forEach((frame, k) => {
      blit(image, width, frame.rgba, fw, fh, (col0 + k) * fw, row * fh)
      blit(normal, width, frame.normal, fw, fh, (col0 + k) * fw, row * fh)
    })
    const frames: number[] = []
    seq.repeats.forEach((r, k) => {
      for (let i = 0; i < Math.max(1, r); i++) frames.push(row * columns + col0 + k)
    })
    const clip = { frames: frames.length ? frames : [row * columns + col0], fps: seq.fps, loop: seq.loop, ...(seq.speed ? { speed: seq.speed } : {}) }
    animations[clipName(seq.animation, seq.direction)] = clip
    if (seq.direction && seq.direction === input.defaultDirection && !animations[seq.animation]) animations[seq.animation] = clip
  })
  const sheet: SpriteSheet = {
    format: SPRITE_FORMAT,
    version: SPRITE_VERSION,
    image: input.image,
    normalMap: input.normalMap,
    pixelsPerUnit: input.pixelsPerUnit,
    filter: 'pixel',
    pivot: [round4(input.pivot[0] / fw), round4((fh - input.pivot[1]) / fh)],
    frames: { type: 'grid', frameWidth: fw, frameHeight: fh, margin: 0, spacing: 0 },
    animations,
  }
  if (input.directions.length) sheet.directions = [...input.directions]
  if (Object.keys(input.mirror).length) sheet.mirror = { ...input.mirror }
  return { width, height, image, normal, sheet, text: serializeSpriteSheet(sheet), firstFrame }
}

const round4 = (v: number) => Math.round(v * 10000) / 10000

function blit(dst: Uint8Array, dstWidth: number, src: Uint8Array, w: number, h: number, x0: number, y0: number): void {
  for (let y = 0; y < h; y++) dst.set(src.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * dstWidth + x0) * 4)
}
