/**
 * Zero-settings defaults: every recipe field left out is derived from the
 * model, the project and the chosen style, so a first bake of a typical
 * low-poly character already looks like deliberate pixel art.
 *
 *   view        the recipe; else the style's view; else the open scene:
 *               2D with gravity = side, 2D without = top-down, 3D = side
 *   directions  side 1 (the engine flips), top-down and isometric 4,
 *               props 1
 *   height      characters: the style's character height (else side 40,
 *               top-down / isometric 32 px); props keep the same pixels per
 *               meter as a 1.8 m character, so a house is house-sized
 *   pixels/unit the style's, else the 2D camera's, else 16
 *   outline     the style's rule, else "auto" (each part outlined in a deep
 *               tone of its own color)
 *   colors      the model's own, clustered into few classes; with a style,
 *               each mapped to the style's nearest ramp
 */
import type { PixelStyle } from '../pixel/styles'
import { VIEW_PITCH, defaultDirectionCount } from './directions'
import { paletteBudget } from './palette'
import type { BakeClip, BakeDetail, BakeLightName, BakeOutline, BakeRecipe, BakeViewName } from './recipe'

export interface ModelFacts {
  /** Rest-pose height in meters. */
  height: number
  skinned: boolean
  clips: readonly { name: string; duration: number }[]
}

export interface ProjectFacts {
  /** Mode of the open scene and whether it has gravity. */
  sceneMode: '2d' | '3d' | null
  gravity: boolean
  /** Pixels per unit of the open 2D scene's pixel-perfect camera, if any. */
  cameraPixelsPerUnit: number | null
}

export interface ResolvedBake {
  view: BakeViewName
  pitch: number
  /** World Y squash for isometric props (tiles with walls half the tile width); 1 for characters. */
  yScale: number
  /** Turn added to every facing (isometric props: 45° so world axes run along the 2:1 lines). */
  facingOffset: number
  directionCount: number
  mirror: 'auto' | 'always' | 'never'
  /** Model height in sprite pixels and render pixels per meter. */
  heightPx: number
  renderPixelsPerUnit: number
  /** World scale written to the sprite sheet. */
  sheetPixelsPerUnit: number
  outline: BakeOutline
  innerLines: boolean
  bands: number
  hysteresis: number
  light: [number, number, number]
  highlights: boolean
  detail: BakeDetail
  maxClasses: number
  creases: boolean
  chunky: boolean
  /** Clean-up before shading: smallest color island, silhouette smoothing, form light share, band clusters merged. */
  islands: number
  smooth: boolean
  form: number
  bandClusters: number
  /** Most colors for this size and detail. */
  budget: number
  eyes: boolean
  smears: boolean
  /** Inner lines between parts at least this far apart in depth (meters). */
  lineDepth: number
  samples: number
  clips: BakeClip[]
  animated: boolean
}

export const LIGHT_DIRECTIONS: Readonly<Record<BakeLightName, [number, number, number]>> = {
  'top-left': [-0.55, 0.62, 0.56],
  'top-right': [0.55, 0.62, 0.56],
  front: [0, 0.35, 0.94],
  top: [0, 0.94, 0.35],
  left: [-0.9, 0.25, 0.36],
  right: [0.9, 0.25, 0.36],
}

const SHADING_BANDS = { flat: 1, hard: 2, medium: 3, soft: 4 } as const
const DETAIL_CLASSES = { low: 6, medium: 10, high: 16 } as const
const DEFAULT_HEIGHT: Record<BakeViewName, number> = { side: 40, topdown: 32, isometric: 32, overhead: 32 }
/** Top-down 3/4 (oblique): the camera looks down this much and heights are stretched back to full size, like hand-drawn RPG art (fronts and tops both visible, walls at full height). */
export const TOPDOWN_PITCH = 35
const ISO_Y_SCALE = Math.sqrt(2 / 3)
/** A character this tall (meters) is drawn at the character height; props share its pixels per meter. */
export const REFERENCE_CHARACTER_HEIGHT = 1.8

export function defaultView(recipe: Pick<BakeRecipe, 'view'>, style: PixelStyle | null, project: ProjectFacts): BakeViewName {
  if (recipe.view) return recipe.view
  if (style) return style.view === 'topdown' ? 'topdown' : style.view === 'isometric' ? 'isometric' : 'side'
  if (project.sceneMode === '2d') return project.gravity ? 'side' : 'topdown'
  return 'side'
}

export function resolveBake(recipe: BakeRecipe, model: ModelFacts, project: ProjectFacts, style: PixelStyle | null): ResolvedBake {
  const animated = model.clips.length > 0
  const character = model.skinned && animated
  const view = defaultView(recipe, style, project)
  const directionCount = recipe.directions ?? defaultDirectionCount(view, character)
  const characterPx = style?.sizes.character[1] ?? DEFAULT_HEIGHT[view]
  const modelHeight = Math.max(0.01, model.height)
  let heightPx: number
  let renderPixelsPerUnit: number
  // Isometric: one meter is one 2:1 ground tile (32 x 16 by default), so characters and buildings stand on the same tiles.
  const tileWidth = style?.sizes.tile[0] && view === 'isometric' && style.view === 'isometric' ? style.sizes.tile[0] : 32
  if (view === 'isometric' && !recipe.height) {
    renderPixelsPerUnit = tileWidth / Math.SQRT2
    heightPx = Math.max(8, Math.round(modelHeight * renderPixelsPerUnit))
  } else if (recipe.height) {
    heightPx = recipe.height
    renderPixelsPerUnit = recipe.height / modelHeight
  } else if (character) {
    heightPx = characterPx
    renderPixelsPerUnit = characterPx / modelHeight
  } else {
    renderPixelsPerUnit = characterPx / REFERENCE_CHARACTER_HEIGHT
    heightPx = Math.max(8, Math.min(256, Math.round(modelHeight * renderPixelsPerUnit)))
    renderPixelsPerUnit = heightPx / modelHeight
  }
  const prop = !character
  const shading = SHADING_BANDS[recipe.shading]
  const small = heightPx <= 32
  const detail = recipe.detail
  const light = Array.isArray(recipe.light) ? normalize(recipe.light as [number, number, number]) : LIGHT_DIRECTIONS[recipe.light as BakeLightName] ?? LIGHT_DIRECTIONS['top-left']
  const clips: BakeClip[] = recipe.clips?.length
    ? recipe.clips.filter((c) => model.clips.some((m) => m.name === c.clip))
    : model.clips.map((c) => ({ clip: c.name }))
  return {
    view,
    pitch: view === 'topdown' ? TOPDOWN_PITCH : VIEW_PITCH[view],
    yScale: view === 'topdown' ? 1 / Math.cos((TOPDOWN_PITCH * Math.PI) / 180) : view === 'isometric' && prop ? ISO_Y_SCALE : 1,
    facingOffset: (view === 'isometric' && prop ? 45 : 0) + recipe.turn,
    directionCount,
    mirror: recipe.mirror,
    heightPx,
    renderPixelsPerUnit,
    sheetPixelsPerUnit: recipe.pixelsPerUnit ?? style?.pixelsPerUnit ?? project.cameraPixelsPerUnit ?? 16,
    outline: recipe.outline ?? (style ? style.outline : 'auto'),
    innerLines: recipe.innerLines,
    // Small sprites: at most two tones per color under "medium" (three tones crowd a 20-pixel character).
    bands: heightPx <= 24 && recipe.shading === 'medium' ? 2 : shading,
    hysteresis: shading >= 3 ? 0.06 : 0.05,
    light,
    highlights: recipe.highlights && shading > 1,
    detail: recipe.detail,
    maxClasses: DETAIL_CLASSES[recipe.detail],
    creases: recipe.detail === 'high',
    chunky: recipe.chunky ?? (character && heightPx <= 36),
    islands: detail === 'low' ? 4 : detail === 'high' ? 1 : small ? 3 : 2,
    smooth: detail !== 'high',
    form: recipe.form ?? (prop ? 0.2 : detail === 'low' ? 0.7 : detail === 'high' ? 0.35 : 0.55),
    bandClusters: detail === 'low' ? 4 : detail === 'high' ? 1 : 3,
    budget: paletteBudget(heightPx, detail),
    eyes: recipe.eyes === 'auto' && character,
    smears: recipe.smears,
    lineDepth: 0.045 * Math.min(modelHeight, 2.2),
    samples: 4,
    clips,
    animated,
  }
}

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** Bones made bigger by "chunky" proportions (readability at small sizes), by common rig names. */
export function chunkyScale(bone: string): number {
  const n = bone.toLowerCase().replace(/[^a-z]/g, '')
  if (/^(head|neck)?head$|^head/.test(n) && !/headtop|headend/.test(n)) return 1.22
  if (/hand(l|r|left|right)?$/.test(n) && !/handle/.test(n)) return 1.35
  if (/foot(l|r|left|right)?$/.test(n)) return 1.12
  return 1
}
