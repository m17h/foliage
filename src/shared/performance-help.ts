/** Advice shared by the frame readout, the AI draft and play_game. Keep the
 * wording about what we measured: a short sample cannot prove causality. */
import type { Quality } from './look/schema'
import type { GameStats } from './play'

export interface QualitySample {
  quality: Quality
  pixels: [number, number]
  /** Median and range of three redraws including the wait for pixel readback. */
  ms: number
  min: number
  max: number
  image: string
}

export interface QualityComparison {
  scene: string
  overridden: boolean
  before: QualitySample
  after: QualitySample
}

export function lowerQuality(quality: string): Quality | null {
  return quality === 'high' ? 'medium' : quality === 'medium' ? 'low' : null
}

export interface FrameAdvice {
  title: string
  detail: string
}

const stages: Record<string, [string, string]> = {
  physics: ['Physics', 'Try simpler collision shapes on scenery and check for objects that never settle.'],
  scripts: ['Game code', 'Check for behaviors that scan the whole scene every frame. Try running those checks less often.'],
  animation: ['Animation', 'Check how many characters animate out of sight. Try updating distant ones less often.'],
  prepare: ['Preparing the scene', 'Check terrain, animated sprites and effects in view. Try reducing detail in the distance.'],
  matrices: ['Moving objects', 'Check for groups moving together. Avoid moving a whole group for one animated part.'],
  shadowFit: ['Fitting shadows', 'Try turning off shadow casting on small props, then check the picture.'],
  instancing: ['Grouping objects', 'Check how many objects move. Keep repeated scenery still when possible.'],
  look: ['Sky and light', 'Check for frequent changes to the sky, sun or reflections.'],
  draw: ['Drawing objects', 'Try sharing materials among repeated objects and hiding distant details.'],
  scene: ['Drawing the scene', 'Check overlapping lights and transparent surfaces. Compare a lower quality setting.'],
  shadows: ['Shadows', 'Try cheaper shadows or turn off shadow casting on small props.'],
  effects: ['Effects', 'Check for large overlapping particles. Try smaller bursts or shorter trails.'],
  post: ['Screen effects', 'Compare the picture with less bloom or fewer full-screen effects.'],
}

export function frameAdvice(stats: GameStats): FrameAdvice {
  const b = stats.breakdown
  if (!b || stats.fps <= 0) return { title: 'Waiting for a reading', detail: 'Let the game run for a moment.' }
  const budget = 1000 / 60
  const busy = Math.max(b.cpuMs, b.gpuMs ?? 0)
  if (busy < budget * 0.8) {
    if (b.hitches > 0) return {
      title: 'A short stall',
      detail: `The longest frame took ${Math.round(b.worstMs)} ms. Repeat the same action to see if the stall comes back.`,
    }
    if (stats.fps >= 58 && b.p95Ms < budget * 1.3) return {
      title: 'Running smoothly',
      detail: 'This sample held close to 60 fps or better. Check a busier area before reducing detail.',
    }
    return {
      title: 'No clear cause yet',
      detail: b.gpuMs === null
        ? 'Graphics timing is unavailable. Check the same spot again and compare picture quality.'
        : 'Frame delivery varies more than the measured work explains. Check again with the game in focus.',
    }
  }
  const gpu = b.gpuMs !== null && b.gpuMs > b.cpuMs
  const parts = Object.entries((gpu ? b.gpuPasses : b.stages) ?? {})
    .filter(([key]) => Object.hasOwn(stages, key))
    .sort((a, b) => b[1] - a[1])
  const first = parts[0]
  if (!first || first[1] < busy * 0.25) return {
    title: 'Work is spread out',
    detail: 'No single measured step stands out. Try the same action several times before changing the scene.',
  }
  const [label, tip] = stages[first[0]]!
  return {
    title: `${label} may be slowing things down`,
    detail: `${first[1].toFixed(1)} ms per frame on the ${gpu ? 'GPU' : 'CPU'}. ${tip}`,
  }
}

export const QUALITY_METHOD = 'Median of three redraws of the same view, including a wait for the graphics card. Excludes gameplay and menus.'

export function compareAdvice({ before, after }: QualityComparison): FrameAdvice {
  const difference = before.ms - after.ms
  if (Math.abs(difference) < Math.max(0.3, before.ms * 0.1) || (before.min <= after.max && after.min <= before.max)) {
    return { title: 'No clear speed difference', detail: 'The readings are close or overlap. Keep the original unless you prefer the preview.' }
  }
  return difference > 0
    ? { title: `Preview drew ${difference.toFixed(1)} ms faster`, detail: 'Check shadows, lighting and fine edges. A quicker redraw may not change the frame rate.' }
    : { title: `Preview drew ${(-difference).toFixed(1)} ms slower`, detail: 'This short test found no speed benefit. Try again in the busiest part of your scene.' }
}

export function performanceDraft(stats: GameStats, comparison?: QualityComparison): string {
  const b = stats.breakdown
  const advice = frameAdvice(stats)
  const measured = b && [
    `${Math.round(stats.fps)} fps, CPU ${b.cpuMs.toFixed(1)} ms, GPU ${b.gpuMs === null ? 'unavailable' : b.gpuMs.toFixed(1) + ' ms'}, 95th percentile ${b.p95Ms.toFixed(1)} ms, ${b.hitches} stalls.`,
    `${stats.entities} objects, ${stats.bodies} physics bodies, ${b.drawCalls} draw calls, ${b.triangles} triangles.`,
    `${advice.title}. ${advice.detail}`,
  ]
  const line = (s: QualitySample) => `${s.quality} at ${s.pixels.join(' × ')} took ${s.ms} ms`
  return [
    'Help this game run more smoothly. Keep the look and gameplay intact. Verify the likely cause, make a small reversible fix and measure again. Ask me before reducing picture quality.',
    ...(measured ?? []),
    ...(comparison ? [QUALITY_METHOD, `${line(comparison.before)}, ${line(comparison.after)}. ${compareAdvice(comparison).title}.`] : []),
  ].join('\n')
}
