import { PerspectiveCamera, Scene, type WebGLRenderer } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { OwnDrawing } from './own-draw'

function setup() {
  const calls: string[] = []
  const renderer = {
    setRenderTarget: () => undefined,
    setScissorTest: () => undefined,
    setViewport: (...v: number[]) => calls.push(`viewport ${v.join(' ')}`),
    setScissor: () => undefined,
  } as unknown as WebGLRenderer
  const camera = new PerspectiveCamera(60, 2)
  const drawn: { aspect: number; first: boolean }[] = []
  const disposers: (() => void)[] = []
  const owner = { live: true, own: (fn: () => void) => disposers.push(fn), fail: vi.fn() }
  const drawing = new OwnDrawing({
    renderer: () => renderer,
    scene: () => new Scene(),
    camera: () => camera,
    size: () => ({ width: 200, height: 100 }),
    draw: (c, first) => drawn.push({ aspect: (c as PerspectiveCamera).aspect, first }),
    persistent: owner as never,
    changed: () => undefined,
  })
  return { drawing, drawn, calls, camera, disposers }
}

describe('game.onDraw', () => {
  it('the engine draws when nothing is registered', () => {
    expect(setup().drawing.run()).toBe(false)
  })

  it('splits the screen: each view gets its part (from the top left) and its shape; the camera is put back', () => {
    const { drawing, drawn, calls, camera } = setup()
    drawing.add((f) => {
      f.view(null, { x: 0, y: 0, width: 0.5, height: 1 })
      f.view(null, { x: 0.5, y: 0, width: 0.5, height: 0.5 })
    })
    expect(drawing.run()).toBe(true)
    expect(drawn).toEqual([{ aspect: 1, first: true }, { aspect: 2, first: false }])
    expect(calls).toContain('viewport 100 50 100 50')
    expect(calls.at(-1)).toBe('viewport 0 0 200 100')
    expect(camera.aspect).toBe(2)
  })

  it('leaving (its behavior ends) gives the drawing back to the engine', () => {
    const { drawing, disposers } = setup()
    drawing.add((f) => f.view())
    disposers.forEach((fn) => fn())
    expect(drawing.run()).toBe(false)
  })
})
