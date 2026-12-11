/**
 * Engine RPC methods of pixel-art bakes (agent tools `model_to_pixel_art`,
 * `model_to_pixel_art` with a recipe, `baked_pixel_art`). They run in
 * the editor, which owns the GPU renderer, and answer with a text report and
 * pictures (contact sheets at real size and enlarged).
 */
import type { BakeRecipeInput } from './recipe'

/** Recipe fields an agent may set (everything but the file bookkeeping). */
export type BakeSettings = Omit<BakeRecipeInput, 'format' | 'version' | 'model' | 'outputs' | 'baked' | 'fixes'>

export interface BakeToolImage {
  base64: string
  mimeType: 'image/png'
  width: number
  height: number
}

export interface BakeToolResult {
  text: string
  images: BakeToolImage[]
}

export interface BakeRpcMethods {
  /** Makes a recipe for a model (or reuses `name`'s) and bakes it now. */
  'bake.create': {
    params: { model: string; name?: string; settings?: Record<string, unknown> }
    result: BakeToolResult
  }
  /** Changes a recipe (null removes a field: back to its default) and bakes it again. */
  'bake.update': {
    params: { recipe: string; settings: Record<string, unknown> }
    result: BakeToolResult
  }
  /** Pictures of a bake: one animation in every direction (or one direction), real size and enlarged; optionally the temporal pass before/after; with `gear`, wearing it (every animation). */
  'bake.preview': {
    params: { recipe: string; animation?: string; direction?: string; scale?: number; stability?: boolean; gear?: Record<string, string> }
    result: BakeToolResult
  }
  /** Paints pixels on one frame (kept through re-bakes while the pose is unchanged), or clears its fixes. */
  'bake.touchUp': {
    params: { recipe: string; animation: string; direction?: string; frame: number; pixels?: [number, number, string][]; clear?: boolean }
    result: BakeToolResult
  }
}
