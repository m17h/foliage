/**
 * Pure numbers behind the world look: what each quality level turns on, and
 * how a `look` (named grade plus sliders) becomes shader parameters. Unit
 * tested; the renderer only copies these into uniforms.
 */
import type { GradeName, Look, Quality, ToneMappingName } from '@shared/look/schema'

export interface QualitySettings {
  /** Multisampling of the HDR scene target (0 = off). */
  msaa: number
  /** FXAA after tone mapping (used where MSAA is off). */
  fxaa: boolean
  ao: boolean
  /** Ambient occlusion samples per pixel, at half resolution. */
  aoSamples: number
  /** Bloom mip levels (0 = off). */
  bloomLevels: number
  /** Shadow map size when one map covers the whole scene. */
  shadowMapSize: number
  /** Per-cascade map size for big worlds. */
  cascadeMapSize: number
  /** How far sun shadows reach in big worlds (meters). */
  cascadeDistance: number
  /** Size of a face of the environment cube. */
  envSize: number
  /** Soft shadow filter radius. */
  shadowRadius: number
  /** Most device pixels per CSS pixel the game draws (high-DPI screens; Low draws one per CSS pixel). */
  maxPixelRatio: number
  /** Point and spot lights that may shine at once (render/crowd.ts). */
  lightBudget: number
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { msaa: 0, fxaa: true, ao: false, aoSamples: 0, bloomLevels: 4, shadowMapSize: 1024, cascadeMapSize: 1024, cascadeDistance: 70, envSize: 64, shadowRadius: 2, maxPixelRatio: 1, lightBudget: 6 },
  medium: { msaa: 4, fxaa: false, ao: true, aoSamples: 10, bloomLevels: 5, shadowMapSize: 2048, cascadeMapSize: 2048, cascadeDistance: 140, envSize: 128, shadowRadius: 3, maxPixelRatio: 2, lightBudget: 12 },
  high: { msaa: 4, fxaa: false, ao: true, aoSamples: 16, bloomLevels: 6, shadowMapSize: 4096, cascadeMapSize: 2048, cascadeDistance: 260, envSize: 128, shadowRadius: 3, maxPixelRatio: 2, lightBudget: 12 },
}

/** Past this radius of the shadow casters, the sun uses cascaded shadows that follow the camera. */
export const CASCADE_SCENE_RADIUS = 40

export const TONE_MAPPING_INDEX: Record<ToneMappingName, number> = { neutral: 0, filmic: 1, agx: 2 }

export interface GradeParams {
  /** Multiplies linear color before tone mapping (white balance). */
  whiteBalance: [number, number, number]
  /** Added to shadows (display space). */
  lift: [number, number, number]
  /** Power curve per channel (display space): >1 brightens midtones. */
  gamma: [number, number, number]
  /** Multiplies highlights (display space). */
  gain: [number, number, number]
  contrast: number
  saturation: number
}

type GradeBase = Partial<{ temperature: number; tint: number; lift: [number, number, number]; gamma: [number, number, number]; gain: [number, number, number]; contrast: number; saturation: number }>

const GRADE_BASES: Record<GradeName, GradeBase> = {
  none: {},
  warm: { temperature: 0.22, gain: [1.03, 1, 0.95], saturation: 0.05 },
  cool: { temperature: -0.22, lift: [0, 0.006, 0.016] },
  vivid: { saturation: 0.3, contrast: 0.12 },
  muted: { saturation: -0.3, contrast: -0.06, lift: [0.018, 0.018, 0.02] },
  cinematic: { lift: [0, 0.012, 0.028], gain: [1.05, 1, 0.92], contrast: 0.1, saturation: -0.05 },
  noir: { saturation: -1, contrast: 0.25 },
  storybook: { saturation: 0.15, contrast: -0.04, lift: [0.03, 0.024, 0.036], gamma: [1.05, 1.05, 1.05] },
}

/** White balance multiplier for temperature (warm +) and tint (magenta +), luminance kept. */
export function whiteBalance(temperature: number, tint: number): [number, number, number] {
  const r = 1 + 0.16 * temperature + 0.04 * tint
  const g = 1 - 0.08 * tint
  const b = 1 - 0.22 * temperature + 0.04 * tint
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return [r / y, g / y, b / y]
}

/** The grade's shader parameters: named grade, then the sliders on top. */
export function gradeParams(look: Pick<Look, 'grade' | 'temperature' | 'tint' | 'contrast' | 'saturation'>): GradeParams {
  const base = GRADE_BASES[look.grade] ?? {}
  return {
    whiteBalance: whiteBalance((base.temperature ?? 0) + look.temperature, (base.tint ?? 0) + look.tint),
    lift: base.lift ?? [0, 0, 0],
    gamma: base.gamma ?? [1, 1, 1],
    gain: base.gain ?? [1, 1, 1],
    contrast: (base.contrast ?? 0) + look.contrast,
    saturation: Math.max(-1, (base.saturation ?? 0) + look.saturation),
  }
}

/** Bloom strength for the `bloom` slider (0..1). */
export function bloomStrength(amount: number): number {
  return amount * 0.22
}
