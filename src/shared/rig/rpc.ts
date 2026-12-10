/**
 * Engine RPC methods for layered characters (see `../engine-rpc.ts`). They
 * run in the live editor through the rig store, so the user sees changes at
 * once and can undo them; results are short text plus pictures (contact
 * sheets) the agent can look at.
 */
import type { RigEase, RigOutlineMode, RigNormals, RigStyle, RigProp, RigView, RigPartView, RigSpring } from './format'

/** A chain or legs as tools accept them (`true` turns a move on with its defaults). */
export type RigChainInput = { count: number; spacing?: number; images?: RigSourceInput[]; tip?: RigSourceInput; taper?: number; tipInFront?: boolean; follow?: true | { maxBend?: number; straighten?: number }; wave?: true | { amplitude?: number; length?: number; speed?: number }; hang?: true | { gravity?: number; stiffness?: number; damping?: number } }
export type RigLegsInput = { feet: string[]; groups?: (0 | 1)[]; stride?: number; lift?: number; stepTime?: number; bob?: number; ground?: 'side' | 'top'; body?: string }
import type { SplitTemplate, Rect } from './split'

/** A part source as tools accept it (paths relative to the character file). */
export type RigSourceInput = string | { image: string; rect?: [number, number, number, number]; pivot?: [number, number] } | { sheet: string; frame: number | string; pivot?: [number, number] }

export interface RigPartInput {
  name: string
  parent?: string | null
  image?: RigSourceInput
  pivot?: [number, number]
  at?: [number, number]
  rotation?: number
  scale?: [number, number]
  order?: number
  variants?: Record<string, RigSourceInput>
  variant?: string
  normalMap?: RigSourceInput
  points?: Record<string, [number, number]>
  visible?: boolean
  outline?: boolean
  views?: Partial<Record<RigView, RigPartView>>
  spring?: Partial<RigSpring>
  chain?: RigChainInput | null
  flex?: true | { soft?: number; breathe?: { amount?: number; speed?: number } } | null
}

export type RigPoseValue = number | Record<string, unknown>

export interface RigAnimationInput {
  fps?: number
  frames?: number
  loop?: boolean
  ease?: RigEase
  /** Key poses: { f, ease?, parts: { part: rotation | { x, y, rot, reach, ... } } }. Merged into existing poses at the same frame. */
  poses?: { f: number; ease?: RigEase; parts: Record<string, RigPoseValue> }[]
  /** Per-part tracks; each given property track replaces the existing one. */
  tracks?: Record<string, Partial<Record<RigProp, unknown[]>>>
  events?: [number, string][]
  /** Start the animation over instead of merging into it. */
  replace?: boolean
  /** Play over another animation: these parts (default the keyed ones) replace the base's. */
  over?: { animation: string; parts?: string[] }
  holds?: number[]
  speed?: number
}

export interface RigEdit {
  settings?: {
    name?: string
    size?: [number, number]
    origin?: [number, number]
    pixelsPerUnit?: number
    style?: RigStyle
    outline?: { mode: RigOutlineMode; color?: string; inner?: string; corners?: boolean }
    normals?: RigNormals
    views?: Partial<Record<RigView, { mirror?: RigView }>>
    defaultView?: RigView
    legs?: RigLegsInput | null
  }
  addParts?: RigPartInput[]
  updateParts?: (Partial<RigPartInput> & { name: string; rename?: string })[]
  removeParts?: string[]
  animations?: Record<string, RigAnimationInput>
  removeAnimations?: string[]
  renameAnimations?: Record<string, string>
  /** Starter motions fitted to this character (by its body template); existing animations are kept unless `overwrite`. */
  starterMotions?: { names?: string[]; overwrite?: boolean }
  use?: { file: string; map?: Record<string, string>; offsetScale?: number; only?: string[] }[]
}

export interface RigImageResult {
  mimeType: 'image/png'
  base64: string
  width: number
  height: number
  /** What the picture shows. */
  caption: string
}

export interface RigToolResult {
  path: string
  text: string
  images: RigImageResult[]
}

export interface RigViewOptions {
  /** Animations to show (default: all, one sheet each, at most 6). */
  animations?: string[]
  /** Screen pixels per art pixel (default fits about 120 px per frame). */
  scale?: number
  onion?: boolean
  bones?: boolean
  /** Part -> variant shown (equipment) while rendering. */
  equip?: Record<string, string>
  /** Slot -> item of game data ("table/id") worn while rendering (shared/gear). */
  gear?: Record<string, string>
  /** Also show the rest pose exploded and the parts sheet. */
  parts?: boolean
}

export interface RigRpcMethods {
  'rig.describe': { params: { character: string }; result: RigToolResult }
  'rig.create': {
    params: {
      path: string
      name?: string
      size?: [number, number]
      origin?: [number, number]
      pixelsPerUnit?: number
      style?: RigStyle
      outline?: { mode: RigOutlineMode; color?: string; inner?: string; corners?: boolean }
      parts?: RigPartInput[]
      example?: 'snake' | 'spider' | 'jellyfish' | 'painted'
      starterMotions?: string[] | boolean
    }
    result: RigToolResult
  }
  'rig.fromImage': {
    params: {
      image: string
      path?: string
      template?: SplitTemplate
      regions?: Record<string, Rect[]>
      overlap?: number
      pixelsPerUnit?: number
      starterMotions?: string[] | boolean
    }
    result: RigToolResult
  }
  'rig.edit': { params: { character: string; edit: RigEdit }; result: RigToolResult }
  'rig.copyAnimations': {
    params: { from: string; to: string; animations?: string[]; map?: Record<string, string>; offsetScale?: number; link?: boolean }
    result: RigToolResult
  }
  'rig.view': { params: { character: string } & RigViewOptions; result: RigToolResult }
}
