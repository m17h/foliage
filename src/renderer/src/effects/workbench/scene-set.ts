/**
 * The workbench stage dressed like the scene the effect plays in: its
 * background and light ("Scene" background), its look in 3D (bloom, tone
 * mapping, grade, as the game draws it) and its pixels per meter in 2D. Pure.
 */
import type { Look } from '@shared/look/schema'
import type { SceneDoc } from '@shared/scene'
import { hexToRgb, rgbToHex } from '@shared/effects/curves'
import { stageLook, type StageSet } from '../stage'

type SceneLike = Pick<SceneDoc, 'mode' | 'environment'>

const shade = (hex: string, by: number): string => {
  const [r, g, b] = hexToRgb(hex)
  const f = (c: number) => Math.max(0, Math.min(1, by < 0 ? c * (1 + by) : c + (1 - c) * by))
  return rgbToHex([f(r), f(g), f(b)])
}

/** The scene's background and light for the stage. */
export function sceneSet(scene: SceneLike | null | undefined): StageSet {
  if (!scene) return { sky: '#2b3240', ground: '#22262e', ambient: 0.75, sun: 1.1 }
  const env = scene.environment
  const ambient = Math.min(1.6, 0.35 + env.ambientIntensity * 1.5)
  const sky = env.sky
  if (scene.mode === '2d' || !sky || sky.kind === 'color') return { sky: env.background, ground: shade(env.background, -0.35), ambient, sun: 1.2 }
  if (sky.horizon) return { sky: sky.horizon, ground: shade(sky.horizon, -0.5), ambient, sun: 1.6 }
  const hour = sky.timeOfDay ?? 14
  if (hour >= 7.5 && hour <= 16.5) return { sky: '#9fb7d0', ground: '#5f6a58', ambient: 0.9, sun: 1.8 }
  if (hour >= 5.5 && hour <= 18.5) return { sky: '#cf9a78', ground: '#4c4640', ambient: 0.6, sun: 1.1 }
  return { sky: '#0e1322', ground: '#161a22', ambient: 0.15, sun: 0.2 }
}

/**
 * The look 3D effects are drawn with: a 3D scene's own look (as the game draws it; its
 * whole grade with the scene's background), none for a 3D scene without one (the game draws
 * it plain), the default look otherwise. 2D pixel art has none.
 */
export function sceneLook(scene: SceneLike | null | undefined, pixel: boolean, full: boolean): Look | null {
  if (pixel) return null
  if (scene?.mode === '3d') return scene.environment.look ? stageLook(scene.environment.look, full) : null
  return stageLook(null)
}
