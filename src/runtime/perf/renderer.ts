/**
 * Hooks a WebGLRenderer into the page's frame profiler: shadow map passes
 * are timed (CPU, and GPU while measuring), and draw calls are counted per
 * frame instead of per `render()` call (a frame with a post stack makes
 * many). Shared by the game and the editor viewport.
 */
import type { WebGLRenderer } from 'three'
import { frameProfile, GPU, STAGE } from './profile'
import { stalls, type StallKind } from './stalls'

const hooked = new WeakSet<WebGLRenderer>()

/** Sending pictures and shapes to the graphics card, and reading back from it: what each takes is noted (perf/stalls.ts). */
const SLOW_CALLS: Record<string, StallKind> = {
  texImage2D: 'texture', texSubImage2D: 'texture', texImage3D: 'texture', texSubImage3D: 'texture', texStorage2D: 'texture', texStorage3D: 'texture',
  compressedTexImage2D: 'texture', compressedTexSubImage2D: 'texture', compressedTexSubImage3D: 'texture', generateMipmap: 'texture',
  bufferData: 'buffer', bufferSubData: 'buffer', readPixels: 'readback', getBufferSubData: 'readback',
}

/** Under this a call is too short to matter, and is not noted. */
const SLOW_CALL_MS = 0.3

function timeSlowCalls(gl: WebGL2RenderingContext): void {
  const calls = gl as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>
  for (const [name, kind] of Object.entries(SLOW_CALLS)) {
    const real = calls[name]
    if (typeof real !== 'function') continue
    calls[name] = function (this: unknown, ...args: unknown[]) {
      const t = performance.now()
      const result = real.apply(gl, args)
      const ms = performance.now() - t
      if (ms >= SLOW_CALL_MS) stalls.note(kind, ms, stalls.subject())
      return result
    }
  }
}

export function profileRenderer(renderer: WebGLRenderer): void {
  if (hooked.has(renderer)) return
  hooked.add(renderer)
  const gl = renderer.getContext?.()
  frameProfile.attach(gl ?? null)
  if (gl) timeSlowCalls(gl as WebGL2RenderingContext)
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
