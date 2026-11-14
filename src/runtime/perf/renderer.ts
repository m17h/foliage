/**
 * Hooks a WebGLRenderer into the page's frame profiler: shadow map passes
 * are timed (CPU, and GPU while measuring), and draw calls are counted per
 * frame instead of per `render()` call (a frame with a post stack makes
 * many). Shared by the game and the editor viewport.
 */
import type { WebGLRenderer } from 'three'
import { frameProfile, GPU, STAGE } from './profile'

const hooked = new WeakSet<WebGLRenderer>()

export function profileRenderer(renderer: WebGLRenderer): void {
  if (hooked.has(renderer)) return
  hooked.add(renderer)
  const gl = renderer.getContext?.()
  frameProfile.attach(gl ?? null)
  // Counted per frame: the host resets them when a frame begins (see beginRendererFrame).
  renderer.info.autoReset = false
  const shadowMap = renderer.shadowMap as typeof renderer.shadowMap & { render: (...args: unknown[]) => void }
  const render = shadowMap.render
  if (typeof render !== 'function') return
  shadowMap.render = function (this: unknown, ...args: unknown[]) {
    const lights = args[0] as unknown[] | undefined
    // Most calls draw nothing (post passes, or shadows that need no update).
    if (!shadowMap.enabled || !lights?.length || (!shadowMap.autoUpdate && !shadowMap.needsUpdate)) return render.apply(shadowMap, args)
    const t = performance.now()
    const resume = frameProfile.gpuPass
    frameProfile.beginGpu(GPU.shadows)
    try {
      return render.apply(shadowMap, args)
    } finally {
      if (resume >= 0) frameProfile.beginGpu(resume)
      else frameProfile.endGpu()
      frameProfile.add(STAGE.shadows, performance.now() - t)
    }
  }
}

/** A frame begins on this renderer: draw counts start from zero. */
export function beginRendererFrame(renderer: WebGLRenderer): void {
  renderer.info.reset()
}

/** A frame was drawn: its draw calls and triangles go to the profiler. */
export function endRendererFrame(renderer: WebGLRenderer): void {
  const info = renderer.info.render
  frameProfile.counts(info.calls, info.triangles)
}
