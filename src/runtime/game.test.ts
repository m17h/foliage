/**
 * Constructs the real GameRuntime without a browser: the WebGL renderer and
 * DOM input are replaced by stand-ins that behave like the real ones where it
 * matters (the renderer reports its size from inside its constructor).
 */
import { OrthographicCamera, Scene } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Host } from './host'

vi.mock('./render/renderer', () => {
  class FakeRenderer {
    readonly canvas = {}
    readonly scene = new Scene()
    width = 800
    height = 400
    readonly renderer = {
      getPixelRatio: () => 2,
      getDrawingBufferSize: (target: { set(x: number, y: number): unknown }) => target.set(1600, 800),
    }
    constructor(_container: unknown, onResize: (width: number, height: number) => void) {
      // Like the real GameRenderer: the first resize happens during construction.
      onResize(this.width, this.height)
    }
    get aspect() {
      return this.width / this.height
    }
    setEnvironment() {}
    ensureStudioEnvironment() {}
    render() {}
    dispose() {}
  }
  return { GameRenderer: FakeRenderer }
})
vi.mock('./input', async (importOriginal) => ({ ...(await importOriginal<typeof import('./input')>()), bindDomInput: () => () => {} }))

const { GameRuntime } = await import('./game')
const { initPhysics } = await import('./physics/world')
const { buildRegistry } = await import('./behaviors')

function fakeDom() {
  const element = () => ({ dataset: {}, style: {}, appendChild() {}, remove() {}, append() {} })
  vi.stubGlobal('document', { createElement: element, addEventListener() {}, removeEventListener() {}, hidden: false })
  vi.stubGlobal('cancelAnimationFrame', () => {})
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GameRuntime', () => {
  it('constructs (the renderer sizes itself before the runtime has it) and fits cameras', async () => {
    await initPhysics()
    fakeDom()
    const posts: unknown[] = []
    const host = { post: (m: unknown) => posts.push(m), listen: () => () => {}, error: () => {} } as unknown as Host
    const runtime = new GameRuntime({ projectName: 'Demo', registry: buildRegistry([]), host, container: { appendChild() {} } as never, printError: () => {} })
    runtime.startScene('scenes/main.scene.json', {
      format: 'foliage.scene',
      version: 1,
      name: 'Main',
      mode: '2d',
      gravity: [0, 0, 0],
      environment: { background: '#000000', ambientColor: '#ffffff', ambientIntensity: 0.5 },
      entities: [
        {
          id: 'cam',
          name: 'Camera',
          parent: null,
          enabled: true,
          transform: { position: [0, 0, 10], rotation: [0, 0, 0], scale: [1, 1, 1] },
          components: { camera: { projection: 'orthographic', fov: 60, orthoSize: 5, near: 0.1, far: 100, pixelPerfect: true, pixelsPerUnit: 16 } },
        },
      ],
    })
    expect(runtime.sceneMode).toBe('2d')
    expect(runtime.physics.planar).toBe(true)
    expect(runtime.physics.gravity.toArray()).toEqual([0, 0, 0])
    const camera = runtime.camera as OrthographicCamera
    expect(camera).toBeInstanceOf(OrthographicCamera)
    // 800 device px tall at 16 px per unit: zoom 5 (160 px design height), 10 units tall.
    expect(camera.top - camera.bottom).toBeCloseTo(10)
    expect(camera.right - camera.left).toBeCloseTo(20)
    runtime.dispose()
  })
})
