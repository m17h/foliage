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
  const drawImage = vi.fn()
  const element = (tag: string) => tag === 'canvas'
    ? { getContext: () => ({ drawImage }), toDataURL: () => 'data:image/jpeg;base64,AAAA' }
    : { dataset: {}, style: {}, appendChild() {}, remove() {}, append() {} }
  vi.stubGlobal('document', { baseURI: 'https://game.test/', createElement: element, addEventListener() {}, removeEventListener() {}, hidden: false })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  return drawImage
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GameRuntime', () => {
  it('waits for a scene change before reading the canvas, and never reads a stopped game', async () => {
    await initPhysics()
    const drawImage = fakeDom()
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('fetch', async () => Response.json({
      format: 'foliage.scene', version: 1, name: 'Cave', mode: '2d', gravity: [0, 0, 0], entities: [],
    }))
    const post = vi.fn()
    const listeners = new Set<Parameters<Host['listen']>[0]>()
    const host = {
      post, error: vi.fn(),
      listen(handler: Parameters<Host['listen']>[0]) {
        listeners.add(handler)
        return () => listeners.delete(handler)
      },
    } as unknown as Host
    const runtime = new GameRuntime({ projectName: 'Demo', registry: buildRegistry([]), host, container: { appendChild() {} } as never, printError: () => {} })
    const capture = (requestId: number) => {
      for (const receive of listeners) receive({ type: 'capture', requestId, maxSize: 400 })
    }
    Object.assign(runtime.view.canvas, { width: 800, height: 400 })
    const render = vi.spyOn(runtime.view, 'render')
    runtime.start()
    try {
      const load = runtime.loadScene('scenes/cave.scene.json')
      capture(1)
      expect(drawImage).not.toHaveBeenCalled()
      await load
      expect(drawImage).not.toHaveBeenCalled()
      const cover = vi.spyOn(runtime.transitions.player, 'covering', 'get').mockReturnValue(true)
      runtime.tick(0)
      expect(drawImage).not.toHaveBeenCalled()
      runtime.tick(17)
      expect(drawImage).not.toHaveBeenCalled()
      cover.mockReturnValue(false)
      runtime.tick(34)
      expect(render).toHaveBeenCalledBefore(drawImage)
      expect(post).toHaveBeenCalledWith({ type: 'capture', requestId: 1, image: { mimeType: 'image/jpeg', base64: 'AAAA', width: 400, height: 200 } })
      // A title screen can deliberately hold the game at zero time.
      runtime.clock.reset()
      runtime.clock.scale = 0
      capture(2)
      expect(post).toHaveBeenCalledWith({ type: 'capture', requestId: 2, image: expect.any(Object) })
      runtime.freeze()
      capture(3)
      expect(post).toHaveBeenCalledWith({ type: 'capture', requestId: 3, image: null })
      expect(drawImage).toHaveBeenCalledTimes(2)
    } finally {
      runtime.dispose()
    }
  })

  it('opens a scene once the shaders of what its first update built are ready, and not later than that', async () => {
    await initPhysics()
    fakeDom()
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('fetch', async () => Response.json({ format: 'foliage.scene', version: 1, name: 'Cave', mode: '2d', gravity: [0, 0, 0], entities: [] }))
    const host = { post: vi.fn(), listen: () => () => {}, error: vi.fn() } as unknown as Host
    const runtime = new GameRuntime({ projectName: 'Demo', registry: buildRegistry([]), host, container: { appendChild() {} } as never, printError: () => {} })
    const render = vi.spyOn(runtime.view, 'render')
    let ready = () => {}
    const precompile = vi.fn((..._: unknown[]) => Promise.resolve())
    let changed = true
    Object.assign(runtime.view, { precompile, changedSince: () => changed })
    try {
      await runtime.loadScene('scenes/cave.scene.json')
      precompile.mockImplementation(() => new Promise<void>((resolve) => { ready = resolve }))
      const updates = vi.spyOn(runtime.world, 'update')
      runtime.tick(0)
      await Promise.resolve()
      expect(precompile).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ again: true }))
      runtime.tick(17)
      runtime.tick(34)
      expect(updates).toHaveBeenCalledTimes(1)
      expect(render).not.toHaveBeenCalled()
      ready()
      await new Promise((resolve) => setTimeout(resolve, 0))
      // Its first frame.
      expect(render).toHaveBeenCalledTimes(1)
      runtime.tick(1000)
      expect(updates).toHaveBeenCalledTimes(2)
      // The wait is not game time.
      expect(runtime.clock.elapsed).toBeLessThan(0.05)
      expect(render).toHaveBeenCalledTimes(2)
      runtime.tick(1017)
      expect(precompile).toHaveBeenCalledTimes(2)
      // Nothing new in the first update: no wait.
      changed = false
      precompile.mockImplementation(() => Promise.resolve())
      await runtime.loadScene('scenes/cave.scene.json')
      runtime.tick(2000)
      expect(render).toHaveBeenCalledTimes(4)
    } finally {
      runtime.dispose()
    }
  })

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
