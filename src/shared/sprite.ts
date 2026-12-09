/**
 * Sprite sheets: how an image is cut into frames and which frames form
 * animations. Stored next to the image as `<name>.sprite.json`.
 *
 * A `sprite` component can point straight at an image (the whole image is
 * one frame, with the defaults below) or at a sprite sheet file.
 */
import { z } from 'zod'
import { formatField } from './naming'
import { stringifyPretty } from './scene'
import { ColorCyclesSchema } from './color-cycle'

export const SPRITE_FILE_SUFFIX = '.sprite.json'
export const SPRITE_FORMAT = 'foliage.sprite'
export const SPRITE_VERSION = 1

export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const

/** World units are meters; a 16 px tile at 16 pixels per unit is 1 m wide. */
export const DEFAULT_PIXELS_PER_UNIT = 100

/** Conventional facing names: "down" faces the viewer, then clockwise as seen on screen. */
export const SPRITE_DIRECTIONS = ['down', 'down-left', 'left', 'up-left', 'up', 'up-right', 'right', 'down-right'] as const
export type SpriteDirection = (typeof SPRITE_DIRECTIONS)[number]
/** The four straight directions, for 4-direction top-down art. */
export const SPRITE_DIRECTIONS_4 = ['down', 'left', 'up', 'right'] as const
/** The four diagonals, for 4-direction isometric art. */
export const SPRITE_DIRECTIONS_ISO_4 = ['down-left', 'up-left', 'up-right', 'down-right'] as const

/** Name of the clip that shows `animation` for a facing direction. */
export function directionalAnimation(animation: string, direction: string): string {
  return direction ? `${animation}@${direction}` : animation
}

export const SPRITE_FILTERS = ['smooth', 'pixel'] as const
export type SpriteFilter = (typeof SPRITE_FILTERS)[number]

const Vec2 = z.tuple([z.number(), z.number()])

/** Frames laid out in a regular grid, numbered left to right, top to bottom, from 0. */
export const GridFramesSchema = z.object({
  type: z.literal('grid'),
  frameWidth: z.number().int().positive(),
  frameHeight: z.number().int().positive(),
  /** Pixels between the image edge and the first frame. */
  margin: z.number().int().min(0).default(0),
  /** Pixels between neighbouring frames. */
  spacing: z.number().int().min(0).default(0),
  /** Number of frames to use; omitted means every cell that fits. */
  count: z.number().int().positive().optional(),
})

/** Hand-placed frames, addressed by name or by index. */
export const ListFramesSchema = z.object({
  type: z.literal('list'),
  frames: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        /** Top-left corner and size in image pixels. */
        x: z.number().int().min(0),
        y: z.number().int().min(0),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        /** Overrides the sheet pivot for this frame. */
        pivot: Vec2.optional(),
      }),
    )
    .max(4096),
})

export const SpriteAnimationSchema = z.object({
  /** Frame indices (or names, for list frames) in playback order. */
  frames: z.array(z.union([z.number().int().min(0), z.string().min(1)])).min(1).max(1024),
  /** Frames per second. */
  fps: z.number().positive().max(240).default(10),
  loop: z.boolean().default(true),
  /** Ground speed in art pixels per second at which planted feet do not slide (walk and run cycles); the entity should move at speed / pixelsPerUnit units per second. */
  speed: z.number().min(0).max(100000).optional(),
})
export type SpriteAnimation = z.infer<typeof SpriteAnimationSchema>

export const SpriteSheetSchema = z.object({
  format: formatField(SPRITE_FORMAT),
  version: z.literal(SPRITE_VERSION).default(SPRITE_VERSION),
  /** Image path relative to this file's folder. */
  image: z.string().min(1),
  /** Optional normal map with the same layout, for sprites that react to lights. */
  normalMap: z.string().min(1).optional(),
  /** Image pixels per world unit (meter). Pixel art typically uses its tile size, e.g. 16. */
  pixelsPerUnit: z.number().positive().default(DEFAULT_PIXELS_PER_UNIT),
  /** `pixel` keeps hard pixel edges (pixel art); `smooth` blends (painted or high-resolution art). */
  filter: z.enum(SPRITE_FILTERS).default('smooth'),
  /** Point of a frame that sits on the entity's position: [0,0] bottom-left, [0.5,0.5] center, [0.5,0] bottom-center. */
  pivot: Vec2.default([0.5, 0.5]),
  /** Omitted: the whole image is frame 0. */
  frames: z.discriminatedUnion('type', [GridFramesSchema, ListFramesSchema]).optional(),
  /**
   * Animation name -> clip. A clip drawn for one facing direction is named
   * "<animation>@<direction>", e.g. "walk@down-left" (see `directions`).
   */
  animations: z.record(z.string().min(1).max(60), SpriteAnimationSchema).default({}),
  /**
   * Facing directions this art exists for, for characters seen from above or
   * in isometric view. When a sprite faces a direction, playing "walk" shows
   * "walk@<direction>" if the sheet has it and plain "walk" otherwise.
   * Conventional names (`SPRITE_DIRECTIONS`): "down" faces the viewer, then
   * clockwise on screen. Side-view art needs none of this: it flips.
   */
  directions: z.array(z.string().min(1).max(40)).max(32).optional(),
  /**
   * Directions shown by mirroring another one left-to-right instead of having
   * their own frames: `{ "left": "right" }` draws "right" flipped for "left".
   */
  mirror: z.record(z.string().min(1).max(40), z.string().min(1).max(40)).optional(),
  /**
   * Color cycles of the art (see color-cycle.ts): pixels of a cycle's colors
   * move along it over time (water, lava, runes). Pixel Studio writes them from
   * ramps marked to cycle; every sprite showing the sheet cycles.
   */
  cycles: ColorCyclesSchema.optional(),
})
export type SpriteSheet = z.infer<typeof SpriteSheetSchema>

export type SpriteSheetParseResult = { ok: true; sheet: SpriteSheet } | { ok: false; error: string }

/** Parse `*.sprite.json` text. Never throws. */
export function parseSpriteSheet(text: string): SpriteSheetParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  const parsed = SpriteSheetSchema.safeParse(raw)
  if (!parsed.success) {
    const error = parsed.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`)
      .join('\n')
    return { ok: false, error }
  }
  return { ok: true, sheet: parsed.data }
}

export function serializeSpriteSheet(sheet: SpriteSheet): string {
  return stringifyPretty(SpriteSheetSchema.parse(sheet))
}

/** A frame's rectangle in image pixels (origin top-left). */
export interface FrameRect {
  x: number
  y: number
  width: number
  height: number
  pivot: [number, number]
}

/**
 * Rectangles of every frame of a sheet for an image of the given size. A
 * sheet without `frames` (or a plain image) has one frame covering the image.
 */
export function sheetFrames(sheet: Pick<SpriteSheet, 'frames' | 'pivot'>, imageWidth: number, imageHeight: number): FrameRect[] {
  const frames = sheet.frames
  if (!frames) return [{ x: 0, y: 0, width: imageWidth, height: imageHeight, pivot: sheet.pivot }]
  if (frames.type === 'list') {
    return frames.frames.map((frame) => ({
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      pivot: frame.pivot ?? sheet.pivot,
    }))
  }
  const { frameWidth, frameHeight, margin, spacing } = frames
  const columns = Math.max(0, Math.floor((imageWidth - 2 * margin + spacing) / (frameWidth + spacing)))
  const rows = Math.max(0, Math.floor((imageHeight - 2 * margin + spacing) / (frameHeight + spacing)))
  const total = Math.min(columns * rows, frames.count ?? Infinity)
  const out: FrameRect[] = []
  for (let index = 0; index < total; index++) {
    const column = index % columns
    const row = Math.floor(index / columns)
    out.push({
      x: margin + column * (frameWidth + spacing),
      y: margin + row * (frameHeight + spacing),
      width: frameWidth,
      height: frameHeight,
      pivot: sheet.pivot,
    })
  }
  return out
}

/** Index of a frame given by index or (for list frames) by name; -1 when it does not exist. */
export function frameIndex(sheet: Pick<SpriteSheet, 'frames'>, frame: number | string, frameCount: number): number {
  if (typeof frame === 'number') return frame >= 0 && frame < frameCount ? frame : -1
  if (sheet.frames?.type === 'list') return sheet.frames.frames.findIndex((entry) => entry.name === frame)
  return -1
}

export function isImagePath(path: string): boolean {
  const lower = path.toLowerCase()
  return IMAGE_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

export function isSpriteSheetPath(path: string): boolean {
  return path.toLowerCase().endsWith(SPRITE_FILE_SUFFIX)
}
