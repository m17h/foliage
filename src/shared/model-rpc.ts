/** Engine RPC methods about 3D models (agent tool `describe_model`). */

export interface ModelDescription {
  path: string
  /** False when the file cannot be shown (see `error`); the counts below may still be filled from the file. */
  ok: boolean
  error: string | null
  /** Animations with their length in seconds: the names `model.play()` and the component's `animation` take. `source`: the library a clip comes from (absent for the file's own). */
  clips: { name: string; duration: number; source?: string }[]
  /** Bone names (three's spelling: "Hand.R" in the file becomes "HandR"; both work in code). */
  bones: string[]
  /** Other named nodes (first 60). */
  nodes: string[]
  skinned: boolean
  triangles: number
  materials: number
  textures: number
  /** Rest-pose size in meters as authored (width x, height y, depth z) and the lowest point (y). */
  size: [number, number, number] | null
  bottom: number | null
  /** Files a .gltf needs next to it. */
  externalFiles: string[]
  /** Things that are ignored or approximated (cameras or lights in the file, several scenes). */
  notes: string[]
  /** Shared motion: the sidecar's libraries and how their clips land on this skeleton (null without a skeleton). */
  motion?: {
    sidecar: string
    libraries: { path: string; clips: number; error: string | null }[]
    /** Skeleton naming and whether it is the engine's convention. */
    scheme: string
    humanoid: boolean
    /** Body parts the engine could not find on this skeleton ("left arm"). */
    missing: string[]
    /** Retargeting summary and warnings for the first library. */
    summary: string | null
    warnings: string[]
    problems: string[]
  } | null
}

/** A clip found by `motion.search`. */
export interface MotionSearchResult {
  /** Clip name. */
  name: string
  /** What to pass to `motion.use` / the use_motion tool: the name for clips the model already has, a `pack:` reference otherwise. */
  clip: string
  /** Library path, or the pack name. */
  source: string
  /** The model can already play it (no copying needed). */
  attached: boolean
  summary: string
  score: number
  why: string[]
}

export interface ModelRpcMethods {
  /** Loads a model of the project and describes it. */
  'model.describe': {
    params: { path: string }
    result: ModelDescription
  }
  /** Searches the model's animation libraries and the installed motion packs by description. */
  'motion.search': {
    params: { query: string; model?: string; category?: string; limit?: number }
    result: { results: MotionSearchResult[]; searched: { source: string; clips: number }[]; note: string | null }
  }
  /** Makes a clip playable by a model (copying it from a pack into the project when needed) and optionally sets it on entities. */
  'motion.use': {
    params: { model: string; clip: string; entities?: string[] }
    result: { model: string; clip: string; library: string | null; copied: boolean; entities: string[]; summary: string | null; warnings: string[] }
  }
}
