/**
 * Model files the engine can't show directly (FBX, OBJ, Collada) are
 * converted to a .glb beside them through Foliage's 3D tools (Blender), in the
 * background (src/main/blender/convert*.ts). The editor shows how each one
 * is doing and places the .glb when the source is placed.
 */

/** Extensions converted to .glb (lowercase, with the dot). */
export const CONVERTIBLE_MODEL_EXTENSIONS = ['.fbx', '.obj', '.dae'] as const
export type ConvertibleModelExtension = (typeof CONVERTIBLE_MODEL_EXTENSIONS)[number]

/** The project file where conversions are recorded (inside the engine's data folder). */
export const MODEL_CONVERSIONS_FILE = '.foliage/model-conversions.json'

export function convertibleModelExtension(path: string): ConvertibleModelExtension | null {
  const lower = path.toLowerCase()
  return CONVERTIBLE_MODEL_EXTENSIONS.find((ext) => lower.endsWith(ext)) ?? null
}

/** True for an .fbx, .obj or .dae path. */
export function isConvertibleModelPath(path: string): boolean {
  return convertibleModelExtension(path) !== null
}

/** "FBX" for "assets/hero.fbx". */
export function modelFormatLabel(path: string): string {
  return (convertibleModelExtension(path) ?? '').slice(1).toUpperCase() || 'This'
}

export type ModelConversionState =
  /** Waiting for its turn (or for the file to stop changing). */
  | 'queued'
  | 'converting'
  /** The .glb is up to date with the source. */
  | 'done'
  | 'failed'
  /** Blender isn't set up on this computer, so nothing was converted. */
  | 'needs-blender'
  /** The .glb beside it was changed or replaced since it was made: it is kept until "Convert again". */
  | 'kept'
  /** Not converted yet (found in a project opened without Blender, or never asked). */
  | 'not-converted'

export interface ModelConversionFacts {
  /** Width, height, depth in meters (engine axes: Y up). */
  size: [number, number, number]
  triangles: number
  bones: number
  clips: { name: string; seconds: number }[]
  materials: number
  textures: number
}

export interface ModelConversion {
  /** Project-relative source path ("assets/hero.fbx"). */
  source: string
  /** The .glb it becomes (or became); null until known. */
  glb: string | null
  state: ModelConversionState
  /** One plain sentence for the user (the error when failed). */
  message: string
  /** Things worth knowing about the result (scaled from centimeters, missing textures). */
  notes: string[]
  facts: ModelConversionFacts | null
}

/** Main -> renderer: every known conversion of the open project. */
export interface ModelConversionsState {
  project: string | null
  items: ModelConversion[]
  /** Blender can run conversions right now. */
  blenderReady: boolean
}
