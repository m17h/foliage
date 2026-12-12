import { describe, expect, it, vi } from 'vitest'
import { AmbientLight, Color, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera, Scene, ShaderMaterial } from 'three'
import { DEFAULT_ENVIRONMENT, type Environment } from '@shared/scene'
import { defaultLook } from '@shared/look/schema'
import { GameRenderer, needsStudioLight } from './renderer'
import { SceneScan } from './scan'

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

it('submits HDR scene programs once on live activation and skips work already done during startup', async () => {
  const camera = new PerspectiveCamera()
  const events: string[] = []
  let target = 'screen'
  const renderer = {
    info: { reset() {}, render: { calls: 0, triangles: 0 } },
    setRenderTarget(value: string) { target = value },
    getRenderTarget: () => target,
    compile: vi.fn(() => events.push('compile ' + target)),
    compileAsync: async () => events.push('startup ' + target),
  }
  const look = {
    usesPost: false, active3d: true,
    setEnvironment(env: Environment) { this.usesPost = !!env.look },
    frameTarget: () => 'hdr',
    beginFrame() {}, endFrame() {}, advance() {},
    draw() { events.push('draw ' + target) },
  }
  // Run the frame and startup paths without a DOM or GPU.
  const view: GameRenderer = Object.assign(Object.create(GameRenderer.prototype), {
    renderer, look, scene: new Scene(), scan: new SceneScan(), directional: [],
    ambient: new AmbientLight(), background: new Color(), applyQuality() {},
    crowd: { begin() {}, end() {} },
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
  expect(events.splice(0)).toEqual(['startup hdr', 'draw screen'])
  view.setEnvironment(DEFAULT_ENVIRONMENT)
  view.setEnvironment(env)
  renderer.compile.mockImplementationOnce(() => { throw new Error('shader failed') })
  expect(() => view.render(camera)).toThrow('shader failed')
  expect(target).toBe('screen')
  expect(view.scene.matrixWorldAutoUpdate).toBe(true)
})
