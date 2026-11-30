/**
 * Contracts for pixel art across processes:
 * - IPC: `pixel:runScript` (renderer -> main sandbox) and binary-capable
 *   `project:writeFiles`.
 * - Engine RPC methods (`pixel.*`, main -> live editor) behind the agent's
 *   pixel tools. They all go through the live pixel store, so what an agent
 *   draws appears in the editor at once and is undoable.
 */
import type { EngineCapture } from '../engine-rpc'
import type { FrameSel, PixelOp, OpTarget } from './ops'
import type { PaintInput, PaintOutput } from './script-runtime'
import type { PreviewMode, PreviewBackground } from './render'
import type { Rect } from './raster'
import type { AnimateSpec } from './animate'
import type { ColorRef } from './ops'
import type { DirectionSet } from './directions'
import type { EffectKind } from './fx'
import type { TextureKind } from './tiles'

// --- IPC ---------------------------------------------------------------------------------------

export interface PaintRunRequest {
  source: string
  /** Shared paint modules evaluated before the script, in order. */
  modules?: { path: string; source: string }[]
  input: PaintInput
  timeoutMs?: number
}

export type PaintRunResult =
  | { ok: true; output: PaintOutput; ms: number }
  | { ok: false; error: string; ms: number }

/** One file of an atomic multi-file write (text or bytes). */
export interface ProjectFileWrite {
  path: string
  text?: string
  bytes?: Uint8Array
}

// --- engine RPC ---------------------------------------------------------------------------------

/** What every pixel method returns: compact text for the model, plus an optional preview image. */
export interface PixelToolResult {
  text: string
  image?: EngineCapture
  /** Structured details for the editor and tests. */
  data?: Record<string, unknown>
}

export interface PixelPreviewParams {
  mode?: PreviewMode | 'reference'
  frames?: FrameSel
  layers?: string[]
  region?: Rect
  scale?: number
  grid?: boolean
  coords?: boolean
  background?: PreviewBackground
  maxSize?: number
}

export interface PixelCreateParams {
  path: string
  width: number
  height: number
  /** A built-in palette name, a style name, an existing document (its palette is copied) or colors. */
  palette?: string | { name: string; color: string; key?: string }[]
  ramps?: { name: string; colors: (number | string)[] }[]
  layers?: string[]
  frames?: number
  frameDuration?: number
  pixelsPerUnit?: number
  normalMap?: boolean
  pivot?: [number, number]
  notes?: string
  /** A built-in style or a project `*.pixelstyle.json`: palette, light, scale and drawing rules. */
  style?: string
  /** Fail instead of opening when the document exists already (default false: open it). */
  mustBeNew?: boolean
}

export interface PixelImportParams {
  /** Project image (png, jpg, webp, gif) or sprite sheet (*.sprite.json). */
  source: string
  /** Document to create (default next to the source, "<name>.pixel.json"). */
  path?: string
  /** Convert to this size (default: the image size, or the recovered pixel grid of upscaled pixel art). */
  width?: number
  height?: number
  palette?: string
  colors?: number
  /** Into an existing document: a new layer, or a reference image. */
  into?: { doc: string; as: 'layer' | 'reference'; frame?: number }
  /**
   * Export file names (relative to the document). Without it the export is named after the document and never
   * writes over existing files; naming the source image here writes edits back into it on every save.
   */
  export?: { image?: string; sheet?: string; imageOnly?: boolean; columns?: number }
  /** A plain image cut into frames (the sheet editor's grid), in reading order. */
  frames?: { x: number; y: number; width: number; height: number }[]
  /**
   * Pixel art drawn big: the size of one art pixel in image pixels when the
   * automatic guess is wrong; `false` takes the image as it is.
   */
  pixelSize?: number | false
  /** With recovered pixel art: make its flat backdrop transparent (default false). */
  removeBackground?: boolean
}

export interface PixelReferenceParams {
  /** Project image to draw from. */
  image: string
  /** Document to create or update. */
  doc: string
  width?: number
  height?: number
  /** Built-in palette or style name, or an existing document's path; default: extracted from the image. */
  palette?: string
  colors?: number
  /** `start` makes the automatic first pass (default for a new document); `score` only compares. */
  action?: 'start' | 'score'
  /** Layer to draw into / compare (default "Art"). */
  layer?: string
  frame?: number
  /** Where the reference lands on the canvas (default: fit, bottom-aligned). */
  placement?: { x: number; y: number; width: number; height: number; crop?: Rect | null }
  /** Pixel art drawn big: one art pixel's size in image pixels (corrects the guess); `false`: never treat it as pixel art. */
  pixelSize?: number | false
  /** Make a flat backdrop transparent first (default true). */
  removeBackground?: boolean
}

export interface PixelRpcMethods {
  'pixel.list': { params: Record<string, never>; result: PixelToolResult }
  'pixel.create': { params: PixelCreateParams; result: PixelToolResult }
  'pixel.inspect': {
    params: { doc: string; grid?: { layer?: string; frame?: number; rect?: Rect; merged?: boolean }; checks?: boolean; scripts?: boolean }
    result: PixelToolResult
  }
  'pixel.apply': {
    params: { doc: string; ops: (PixelOp & OpTarget)[]; layer?: string; frames?: FrameSel; preview?: boolean | PixelPreviewParams; label?: string }
    result: PixelToolResult
  }
  'pixel.script': {
    params: { doc: string; source?: string; script?: string; name?: string; seed?: number; layer?: string; uses?: string[]; timeoutMs?: number; preview?: boolean | PixelPreviewParams; save?: boolean }
    result: PixelToolResult
  }
  'pixel.preview': { params: PixelPreviewParams & { doc: string; compareSteps?: number }; result: PixelToolResult }
  'pixel.import': { params: PixelImportParams; result: PixelToolResult }
  'pixel.reference': { params: PixelReferenceParams; result: PixelToolResult }
  'pixel.history': { params: { doc: string; undo?: number; redo?: number }; result: PixelToolResult }
  'pixel.export': { params: { doc: string; gif?: boolean; aseprite?: boolean }; result: PixelToolResult }
}

/** Where a tile texture comes from: generated from a ramp, or cut from a document layer. */
export type TileSource = { texture: TextureKind; ramp: string; seed?: number } | { doc?: string; layer?: string; frame?: number; rect?: Rect }

/** Craft tools: checks and fixes, animation by parts, generators, part hand-off. */
export interface PixelCraftRpcMethods {
  'pixel.check': { params: { doc: string; frames?: number[]; layers?: string[]; fix?: boolean; tile?: boolean }; result: PixelToolResult }
  'pixel.animate': {
    params: Omit<AnimateSpec, 'tracks'> & {
      doc: string
      tracks: AnimateSpec['tracks']
      split?: { name: string; from?: string; colors?: ColorRef[]; rect?: Rect; pivot?: [number, number] }[]
      preview?: boolean
    }
    result: PixelToolResult
  }
  'pixel.generate': {
    params: {
      kind: 'autotile' | 'effect' | 'texture' | 'iso-ground' | 'directions'
      path?: string
      doc?: string
      palette?: string
      style?: string
      rule?: 'corner16' | 'blob47'
      view?: 'topdown' | 'side'
      tile?: number
      fill?: TileSource
      base?: TileSource | null
      lip?: TileSource | null
      variants?: number
      seed?: number
      map?: number[][]
      effect?: EffectKind
      size?: number
      texture?: TextureKind
      ramp?: string
      depth?: number
      animation?: string
      from?: number
      to?: number
      set?: DirectionSet
      symmetric?: boolean
    }
    result: PixelToolResult
  }
  'pixel.parts': { params: { doc: string; frame?: number; folder?: string; untagged?: 'skip' | 'body' }; result: PixelToolResult }
}
