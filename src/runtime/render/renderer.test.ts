import { describe, expect, it, vi } from 'vitest'
import { AmbientLight, Color, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera, Scene, ShaderMaterial } from 'three'
import { DEFAULT_ENVIRONMENT, type Environment } from '@shared/scene'
import { defaultLook } from '@shared/look/schema'
import { GameRenderer, needsStudioLight } from './renderer'
import { emptyRoom } from './light-room'
import { SceneScan } from './scan'

/** The parts of a renderer a frame walks through, doing nothing. */
const idle = () => ({
  lights: { live: false, room: emptyRoom(), reset() {}, begin() {}, end() {}, advance() {} },
  crowd: { begin() {}, end() {}, replaced: [], wouldInstance: () => false, lightBudget: 12 },
  effectLights: () => 0, frameLights: [],
})

describe('retiring a Play canvas', () => {
  it.each(['active', 'lost', 'unsupported'])('releases an owned context once after disposing its users (%s)', async (state) => {
    const events: string[] = []
    const track = (name: string) => () => events.push(name)
    const view: GameRenderer = Object.assign(Object.create(GameRenderer.prototype), {
      renderer: {
        dispose: track('renderer'), getContext: () => ({
          isContextLost: () => state === 'lost',
          getExtension: (name: string) => name === 'WEBGL_lose_context' && state !== 'unsupported' ? { loseContext: track('release') } : null,
        }),
        compileAsync: track('late compile'),
      },
      canvas: { removeEventListener: track('unlisten'), remove: track('remove') },
      envTarget: { dispose: track('lighting') }, look: { dispose: track('look') }, crowd: { dispose: track('crowd') }, lights: { dispose: track('lights') },
    })
    vi.stubGlobal('window', { removeEventListener: track('resize') })
    try {
      view.dispose()
      view.dispose()
      expect(await view.precompile(new PerspectiveCamera())).toEqual({ programs: 0, ms: 0 })
      expect(events).toEqual(['resize', 'unlisten', 'unlisten', 'lighting', 'lights', 'crowd', 'look', 'renderer', ...(state === 'active' ? ['release'] : []), 'remove'])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('studio lighting in a 2D scene', () => {
  it('checks the current materials, including a lit part of a multi-material mesh', () => {
    const mesh = new Mesh()
    const flat = new MeshBasicMaterial()
    mesh.material = [flat, new ShaderMaterial()]
    expect(needsStudioLight(mesh)).toBe(false)
    for (const material of [new MeshStandardMaterial(), new MeshPhysicalMaterial(), new MeshLambertMaterial(), new MeshPhongMaterial()]) {
      mesh.material = material
      expect(needsStudioLight(mesh)).toBe(true)
      mesh.material = [flat, material]
      expect(needsStudioLight(mesh)).toBe(true)
    }
    mesh.material = flat
    expect(needsStudioLight(mesh)).toBe(false)
  })
})

it('starts a scene once its materials are read, asking for each shader in its final form', async () => {
  const camera = new PerspectiveCamera()
  const scene = new Scene()
  const material = new MeshStandardMaterial()
  material.userData.loading = true
  scene.add(new Mesh(undefined, material))
  const asked: boolean[] = []
  const events: string[] = []
  const look = {
    active3d: true, ownLights: [], replacedSun: null, imagesLoading: false, beginFrame() {}, endFrame() {}, forgetCaptures() { events.push('sky light again') },
    compile(objects: Mesh[]) { for (const o of objects) asked.push((o.material as MeshStandardMaterial).userData.loading) }, draw() {},
  }
  const view: GameRenderer = Object.assign(Object.create(GameRenderer.prototype), {
    renderer: { getRenderTarget: () => null, setRenderTarget() {}, shadowMap: {} }, look, scene, scan: new SceneScan(), directional: [], background: new Color(),
    gate: { more: false, count() {}, dryRun(frame: () => void) { frame(); return asked.length === 1 ? 1 : 0 }, whenReady: async () => { events.push('ready'); return true } },
    ...idle(),
  })
  // Preparing a frame gives the object a copy of its material, which loads again.
  let prepared = 0
  const prepare = () => { if (prepared++ === 1) material.userData.loading = true }
  let settled = 0
  const settle = async () => { settled++; material.userData.loading = false }
  const { programs } = await view.precompile(camera, prepare, settle)
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.every((loading) => loading === false)).toBe(true)
  expect(settled).toBeGreaterThan(1)
  expect(programs).toBe(1)
  expect(events).toContain('sky light again')
})

it('submits HDR scene programs once on live activation and skips work already done during startup', async () => {
  const camera = new PerspectiveCamera()
  const events: string[] = []
  let target = 'screen'
  const renderer = {
    info: { reset() {}, render: { calls: 0, triangles: 0 } }, shadowMap: {},
    setRenderTarget(value: string) { target = value },
    getRenderTarget: () => target,
    compile: vi.fn(() => events.push('compile ' + target)),
  }
  const look = {
    usesPost: false, active3d: true, ownLights: [], replacedSun: null,
    setEnvironment(env: Environment) { this.usesPost = !!env.look },
    frameTarget: () => 'hdr',
    beginFrame() {}, endFrame() {}, advance() {}, forgetCaptures() {}, imagesLoading: false,
    compile() { events.push('startup') },
    draw() { if (!dry) events.push('draw ' + target) },
  }
  let dry = false
  const gate = { more: false, count() {}, held: 0, holding: null, dryRun(frame: () => void) { dry = true; frame(); dry = false; return 0 }, whenReady: async () => true }
  // Run the frame and startup paths without a DOM or GPU.
  const view: GameRenderer = Object.assign(Object.create(GameRenderer.prototype), {
    renderer, look, gate, options: {}, scene: new Scene(), scan: new SceneScan(), directional: [],
    ambient: new AmbientLight(), background: new Color(), applyQuality() {},
    ...idle(),
  })
  const env = { ...DEFAULT_ENVIRONMENT, look: defaultLook() }
  view.setEnvironment(env)
  view.setEnvironment(env)
  view.render(camera)
  view.setEnvironment(env)
  view.render(camera)
  expect(events.splice(0)).toEqual(['compile hdr', 'draw screen', 'draw screen'])
  view.setEnvironment(DEFAULT_ENVIRONMENT)
  view.setEnvironment(env)
  await view.precompile(camera)
  view.render(camera)
  expect(events.splice(0)).toEqual(['startup', 'draw screen'])
  view.setEnvironment(DEFAULT_ENVIRONMENT)
  view.setEnvironment(env)
  renderer.compile.mockImplementationOnce(() => { throw new Error('shader failed') })
  expect(() => view.render(camera)).toThrow('shader failed')
  expect(target).toBe('screen')
  expect(view.scene.matrixWorldAutoUpdate).toBe(true)
})
