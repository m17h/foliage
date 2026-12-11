/**
 * One animation in one direction, from cells to finished frames: light
 * bands with hysteresis (twice around a loop, so the first frame also sees
 * the last), band clean-up, shading and lines, A-B-A flicker repair, then
 * the user's painted fixes (only where the pose still matches).
 */
import { parseHex } from '../pixel/color'
import type { BakeFix } from './recipe'
import type { BakePalette } from './palette'
import { cloneCells, poseHash, type Cells } from './resolve'
import { KIND_EMPTY, KIND_FILL, cleanBandClusters, cleanBands, computeBands, shadeFrame, type ShadeSettings, type ShadedFrame } from './shade'
import { cleanIslands, formLight, smoothSilhouette } from './forms'
import { applyOverlay, type FrameOverlay, type OverlayOptions } from './marks'
import { boilBetween, countFlicker, repairFlicker } from './temporal'
import { frameDepth } from './gear'

export interface SequenceOptions {
  loop: boolean
  /** A-B-A repair (default true). */
  repair?: boolean
  /** Thin parts by part id (left alone by the repair). */
  thin?: Uint8Array
  /** Painted fixes for this animation and direction. */
  fixes?: readonly BakeFix[]
  /** Surface movement (meters) below which a color change counts as boil. */
  boilEpsilon?: number
  /** Clean-up before shading: smallest color island kept, silhouette smoothing, form light amount, kept detail classes. */
  forms?: { islands: number; smooth: boolean; form: number; keep?: Uint8Array; bandClusters: number }
  /** Eyes, strokes and smears per frame (drawn after the flicker repair). */
  overlays?: readonly (FrameOverlay | null)[]
  overlay?: OverlayOptions
  /** Also give each finished pixel's depth (gear layers sort against the body with it). */
  depth?: boolean
}

export interface SequenceResult {
  frames: ShadedFrame[]
  /** Pose fingerprint per frame (touch-ups key on it). */
  poses: string[]
  /** A-B-A pixels before repair, and how many were restored. */
  flicker: { found: number; repaired: number }
  /** Average boil per frame step (0..1). */
  boil: number
  /** Fixes applied, and fixes whose frame's pose changed (kept in the recipe, not applied). */
  fixesApplied: number
  fixesStale: number
  /** Depth of every finished pixel per frame (meters from the camera plane, 0 empty), with `depth`. */
  depth?: Float32Array[]
}

export function bakeSequence(rendered: readonly Cells[], palette: BakePalette, settings: ShadeSettings, options: SequenceOptions): SequenceResult {
  const n = rendered.length
  // Poses are fingerprinted on what was rendered (clean-ups may change with settings, touch-ups should not).
  const poses = rendered.map(poseHash)
  const f = options.forms
  const cells = f ? rendered.map((c) => {
    const copy = cloneCells(c)
    cleanIslands(copy, f.islands, f.keep)
    if (f.smooth) smoothSilhouette(copy)
    formLight(copy, settings.light2d, f.form)
    return copy
  }) : [...rendered]
  const bands: Int8Array[] = new Array(n)
  const run = (from: number, seed: { cells: Cells; band: Int8Array } | null) => {
    let prev = seed
    for (let t = from; t < n; t++) {
      bands[t] = computeBands(cells[t]!, settings.thresholds, settings.hysteresis, prev)
      prev = { cells: cells[t]!, band: bands[t]! }
    }
  }
  run(0, null)
  if (options.loop && n > 1 && settings.hysteresis > 0) run(0, { cells: cells[n - 1]!, band: bands[n - 1]! })
  for (let t = 0; t < n; t++) {
    cleanBands(cells[t]!, bands[t]!)
    if (f?.bandClusters) cleanBandClusters(cells[t]!, bands[t]!, f.bandClusters)
  }
  const frames = cells.map((c, t) => shadeFrame(c, bands[t]!, palette, settings))
  const flicker = options.repair === false ? { found: countFlicker(frames, options.loop), repaired: 0 } : repairFlicker(frames, options.loop, { thin: options.thin })
  if (options.overlays && options.overlay) {
    for (let t = 0; t < n; t++) {
      const o = options.overlays[t]
      if (o) applyOverlay(frames[t]!, cells[t]!, o, palette, options.overlay)
    }
  }
  let applied = 0
  let stale = 0
  for (const fix of options.fixes ?? []) {
    const frame = frames[fix.frame]
    if (!frame) continue
    if (poses[fix.frame] !== fix.pose) {
      stale++
      continue
    }
    applyFix(frame, fix, palette)
    applied++
  }
  let boil = 0
  const eps = options.boilEpsilon ?? 0.02
  for (let t = 1; t < n; t++) boil += boilBetween({ frame: frames[t - 1]!, cells: cells[t - 1]! }, { frame: frames[t]!, cells: cells[t]! }, eps)
  if (options.loop && n > 2) boil += boilBetween({ frame: frames[n - 1]!, cells: cells[n - 1]! }, { frame: frames[0]!, cells: cells[0]! }, eps)
  const steps = options.loop && n > 2 ? n : Math.max(1, n - 1)
  const depth = options.depth ? frames.map((frame, t) => frameDepth(frame, cells[t]!, options.overlays?.[t] ?? null)) : undefined
  return { frames, poses, flicker, boil: n > 1 ? boil / steps : 0, fixesApplied: applied, fixesStale: stale, ...(depth ? { depth } : {}) }
}

/** Paints a fix onto a frame; colors not in the palette are added to it (up to 255 colors). */
export function applyFix(frame: ShadedFrame, fix: Pick<BakeFix, 'pixels'>, palette: BakePalette): void {
  for (const [x, y, color] of fix.pixels) {
    if (x >= frame.width || y >= frame.height) continue
    const i = y * frame.width + x
    if (!color) {
      frame.pixels[i] = 0
      frame.kind[i] = KIND_EMPTY
      frame.normal.fill(0, i * 4, i * 4 + 4)
      continue
    }
    const value = paletteValue(palette, color)
    if (!value) continue
    if (!frame.kind[i]) {
      frame.kind[i] = KIND_FILL
      frame.normal.set([128, 128, 255, 255], i * 4)
    }
    frame.pixels[i] = value
  }
}

/** Value of a hex color in the palette, adding it when missing (0 when the palette is full). */
export function paletteValue(palette: BakePalette, hex: string): number {
  const c = parseHex(hex)
  const at = palette.colors.findIndex((p) => p[0] === c[0] && p[1] === c[1] && p[2] === c[2])
  if (at >= 0) return at + 1
  if (palette.colors.length >= 255) return 0
  palette.colors.push([c[0], c[1], c[2], 255])
  return palette.colors.length
}

/** The left-right mirror image of a frame (normal map x flipped too). */
export function mirrorFrame(frame: ShadedFrame): ShadedFrame {
  const { width: w, height: h } = frame
  const out: ShadedFrame = {
    width: w,
    height: h,
    pixels: new Uint8Array(w * h),
    kind: new Uint8Array(w * h),
    band: new Int8Array(w * h),
    cls: new Uint8Array(w * h),
    part: new Uint8Array(w * h),
    normal: new Uint8Array(w * h * 4),
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const j = y * w + (w - 1 - x)
      out.pixels[j] = frame.pixels[i]!
      out.kind[j] = frame.kind[i]!
      out.band[j] = frame.band[i]!
      out.cls[j] = frame.cls[i]!
      out.part[j] = frame.part[i]!
      out.normal[j * 4] = frame.normal[i * 4 + 3] ? 255 - frame.normal[i * 4]! : 0
      out.normal[j * 4 + 1] = frame.normal[i * 4 + 1]!
      out.normal[j * 4 + 2] = frame.normal[i * 4 + 2]!
      out.normal[j * 4 + 3] = frame.normal[i * 4 + 3]!
    }
  }
  return out
}

/**
 * How different a view is from the mirror image of another (0 = mirror
 * images): pixels where coverage or class differ, over covered pixels. Used
 * to decide whether a model is symmetric enough to mirror directions.
 * Canvases share one size with the pivot on the center line.
 */
export function mirrorMismatch(a: Cells, b: Cells): { mismatch: number; classes: Map<number, number> } {
  const { width: w, height: h } = a
  let covered = 0
  let differ = 0
  const classes = new Map<number, number>()
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const j = y * w + (w - 1 - x)
      const ca = a.cls[i]!
      const cb = b.cls[j]!
      if (!ca && !cb) continue
      covered++
      if (ca !== cb) {
        differ++
        for (const c of [ca, cb]) if (c) classes.set(c, (classes.get(c) ?? 0) + 1)
      }
    }
  }
  return { mismatch: covered ? differ / covered : 0, classes }
}
