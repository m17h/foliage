/**
 * Shared constants for the viewport engine: render layers and theme colors.
 *
 * Colors mirror `styles/theme.css`. They are written as sRGB hex values and
 * either fed to materials (which convert to the linear working space) or to
 * raw shaders that write sRGB directly.
 */

/** Render layers. Entity meshes live on SCENE and opt into SELECTED/HOVER for the outline mask passes (shared with the paused game). */
export { LAYER_HOVER, LAYER_SCENE, LAYER_SELECTED } from '@runtime/render/selection-outline'
/** Editor-only helpers (grid, icons, light/camera helpers). */
export const LAYER_HELPERS = 3
/** The sky dome (kept out of the outline's depth prepass). */
export const LAYER_SKY = 4

export const THEME = {
  accent: '#6e7bff',
  accentHover: '#8490ff',
  axisX: '#f25468',
  axisY: '#7fd04a',
  axisZ: '#4c8dff',
  fg: '#e7e9ee',
  fgMuted: '#a3a8b3',
  fgSubtle: '#737984',
  app: '#0c0d10',
  panel: '#131519',
  overlay: '#1e2127',
  line: '#23262c',
  lineStrong: '#343842',
  warning: '#f2b441',
} as const

export const AXIS_COLORS = [THEME.axisX, THEME.axisY, THEME.axisZ] as const

/** Converts "#rrggbb" to normalized sRGB components (for raw shaders that output sRGB). */
export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** Maximum device pixel ratio the renderer uses. */
export const MAX_DPR = 2

/**
 * Render orders of editor overlays among see-through objects. Sprites sort by
 * depth, then `order` (clamped to ±10000); editor objects use orders far
 * outside that range and are kept out of the depth sort (see
 * `editorTransparentSort`): the 3D grid draws before every sprite, helpers
 * (icons, frames) after everything, and the flat 2D grid between the two.
 */
export const RENDER_ORDER_GRID_3D = -1e9
export const RENDER_ORDER_GRID_FLAT = 1e9 - 1
export const RENDER_ORDER_HELPERS = 1e9
