import { DepthTexture, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderTarget, type Camera, type Object3D, type ShaderMaterial, type WebGLRenderer } from 'three'
import { describe, expect, it } from 'vitest'
import { effectDepth } from './material'
import { EffectsPass } from './pass'

/**
 * WebGL refuses a draw into a target whose own depth is bound as a texture (a feedback loop), whether the shader
 * reads it or not: fires and smoke vanished in the pixel look and on Low quality. A multisampled target draws
 * into buffers of its own, so its depth texture is free to read.
 */
function run(options: { samples: number; quality: 'low' | 'medium' | 'high'; artPixels: boolean; camera?: Camera }) {
  const depth = new DepthTexture(320, 180)
  const target = new WebGLRenderTarget(320, 180, { samples: options.samples, depthTexture: depth })
  const scene = new Scene()
  const spark = new Mesh(new PlaneGeometry(), new MeshBasicMaterial())
  const smoke = new Mesh(new PlaneGeometry(), new MeshBasicMaterial())
  smoke.userData.effectHeavy = true
  scene.add(spark, smoke)
  const pass = new EffectsPass({ passObjects: (out: Object3D[]) => void out.push(spark, smoke) })
  const draws: { into: 'scene' | 'own'; width: number; drawn: string[]; depth: boolean; soft: boolean }[] = []
  let into: WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true, shadowMap: { autoUpdate: true, needsUpdate: false },
    setRenderTarget: (t: WebGLRenderTarget | null) => { into = t }, setClearColor() {}, clear() {},
    render(what: Object3D, camera: Camera) {
      const quad = (what as Mesh).isMesh ? ((what as Mesh).material as ShaderMaterial) : null
      const drawn = quad ? ['mix'] : what.children.filter((o) => o.layers.test(camera.layers)).map((o) => (o === smoke ? 'smoke' : 'spark'))
      draws.push({ into: into === target ? 'scene' : 'own', width: into!.width, drawn, depth: (quad ? quad.uniforms.tDepth!.value : effectDepth.uSceneDepth.value) === depth, soft: effectDepth.uDepthInfo.value.w > 0 })
    },
  }
  pass.before()
  pass.after(renderer as unknown as WebGLRenderer, scene, options.camera ?? new PerspectiveCamera(), target, depth, options.quality, options.artPixels)
  pass.dispose()
  return draws
}

describe('the effects pass', () => {
  const cameras = { angledFlat: new OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 200), perspective: new PerspectiveCamera() }

  it('never draws into the picture while its own depth is bound, and draws every effect', () => {
    for (const camera of Object.values(cameras)) for (const quality of ['low', 'medium', 'high'] as const) for (const artPixels of [false, true]) {
      const draws = run({ samples: 0, quality, artPixels, camera })
      const refused = draws.filter((d) => d.into === 'scene' && d.depth)
      expect(refused, `${quality} ${artPixels ? 'pixel look' : 'smooth'}`).toEqual([])
      expect(draws.flatMap((d) => d.drawn).sort()).toEqual(['mix', 'smoke', 'spark'])
      // The big soft ones still fade against the scene, from a target of their own.
      expect(draws.find((d) => d.drawn.includes('smoke'))).toMatchObject({ into: 'own', depth: true, soft: true })
    }
  })

  it('keeps the pixel look at its own size and halves the smooth picture below High', () => {
    const size = (artPixels: boolean, quality: 'low' | 'medium') => run({ samples: 0, quality, artPixels }).find((d) => d.drawn.includes('smoke'))!.width
    expect(size(true, 'medium')).toBe(320)
    expect(size(false, 'low')).toBe(160)
  })

  it('reads the depth of a multisampled picture directly', () => {
    expect(run({ samples: 4, quality: 'high', artPixels: false })).toEqual([{ into: 'scene', width: 320, drawn: ['spark', 'smoke'], depth: true, soft: true }])
    expect(run({ samples: 4, quality: 'medium', artPixels: false }).map((d) => [d.into, d.drawn[0], d.depth])).toEqual([['own', 'smoke', true], ['scene', 'mix', true], ['scene', 'spark', true]])
  })
})
