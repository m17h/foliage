/** Fixed sizes shared by the splat system and its shaders. */

/** Texels per object in the object table (RGBA32F rows; the table grows, there is no object limit). */
export const OBJECT_TEXELS = 8
/** Width of the preprocessed-splat targets (texels; one texel per drawn splat in each target). */
export const PREP_WIDTH = 2048
/** Width of the order texture (one drawn-splat index per texel). */
export const ORDER_WIDTH = 4096
/** Width of the run table (one texel per run of splats picked by the level of detail). */
export const RUN_WIDTH = 1024

/**
 * What each Quality level does with splats:
 * - `budget`: most splats drawn per frame over all splat objects (level of
 *   detail picks coarser splats for far things to stay inside it);
 * - `lodPixels`: a node is refined while its splats would look bigger than
 *   this many pixels (lower = sharper and more splats);
 * - `depthAlpha`: how opaque a splat must be to hide what is behind it from
 *   later passes (water, particles, fog, outlines);
 * - `kernel`: how far a splat's quad reaches, in standard deviations (Low
 *   trims the faint edges: fewer pixels drawn);
 * - `shDegree`: higher-order colour (view-dependent shine) drawn: none, band
 *   1 (9 numbers per splat) or all three bands (45).
 */
export const SPLAT_QUALITY = {
  low: { budget: 1_000_000, lodPixels: 2.2, depthAlpha: 0.55, kernel: 2.4, shDegree: 0 },
  medium: { budget: 2_500_000, lodPixels: 1.3, depthAlpha: 0.5, kernel: 2.83, shDegree: 1 },
  high: { budget: 6_000_000, lodPixels: 0.8, depthAlpha: 0.5, kernel: 2.83, shDegree: 3 },
} as const
export type SplatQualityName = keyof typeof SPLAT_QUALITY
