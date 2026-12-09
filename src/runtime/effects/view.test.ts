import { describe, expect, it } from 'vitest'
import { Group, OrthographicCamera, type InstancedBufferGeometry, type Mesh, type ShaderMaterial } from 'three'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { createPixelDoc, serializePixelDoc } from '@shared/pixel/format'
import { EffectView } from './view'
import { EffectPictures } from './pictures'

const effect = (raw: object): EffectDoc => {
  const r = validateEffect({ format: 'foliage.effect', ...raw })
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

function setup(doc: EffectDoc, options: ConstructorParameters<typeof EffectView>[1] = {}) {
  const root = new Group()
  const view = new EffectView(doc, { seed: 3, pixelsPerUnit: 16, ...options })
  root.add(view.object)
  root.updateMatrixWorld(true)
  const camera = new OrthographicCamera(-4, 4, 4, -4, 0.1, 100)
  camera.position.set(0, 0, 20)
  camera.updateMatrixWorld()
  const env = { windX: 0, windZ: 0, ground: null }
  return { view, camera, env }
}

const meshes = (view: EffectView) => view.meshes() as Mesh<InstancedBufferGeometry, ShaderMaterial>[]

describe('pixel art effects', () => {
  it('pixel.fps: particles keep where they were drawn until the next step', () => {
    const { view, camera, env } = setup(effect({ pixel: { fps: 12 }, emitters: [{ rate: 40, speed: 2, lifetime: 2 }] }))
    const array = () => [...(meshes(view)[0]!.geometry.getAttribute('iPos').array as Float32Array).slice(0, 64)]
    let changes = 0
    let last = ''
    const steps = new Set<number>()
    for (let i = 0; i < 60; i++) {
      view.step(1 / 60, env)
      view.prepare(camera)
      const now = JSON.stringify(array())
      if (now !== last) changes++
      last = now
      steps.add(Math.floor(view.sim.time * 12 + 1e-9))
    }
    // One second at 60 frames: drawn 12 times (each step once), not 60.
    expect(changes).toBeLessThanOrEqual(steps.size)
    expect(changes).toBeGreaterThanOrEqual(10)
    // Without steps every frame moves.
    const smooth = setup(effect({ emitters: [{ rate: 40, speed: 2, lifetime: 2 }] }))
    let moved = 0
    last = ''
    for (let i = 0; i < 30; i++) {
      smooth.view.step(1 / 60, smooth.env)
      smooth.view.prepare(smooth.camera)
      const now = JSON.stringify([...(meshes(smooth.view)[0]!.geometry.getAttribute('iPos').array as Float32Array).slice(0, 64)])
      if (now !== last) moved++
      last = now
    }
    expect(moved).toBe(30)
  })

  it('a project picture: hidden while it loads, then drawn with its own texture and frames', async () => {
    const doc = createPixelDoc({ width: 12, height: 10, palette: [{ name: 'gold', color: '#f2bd3a' }], frames: 6, base: 'coin' })
    doc.cels[doc.layers[0]!.id] = Array.from({ length: 6 }, () => new Uint8Array(120).fill(1))
    const pictures = new EffectPictures({ url: (p) => p, readBytes: async () => new TextEncoder().encode(serializePixelDoc(doc)) })
    const fx = effect({ emitters: [{ rate: 20, size: 0.5, render: { shape: 'star', picture: { file: 'art/coin.pixel.json', play: 'fps', fps: 10 } } }] })
    const { view, camera, env } = setup(fx, { pictures })
    view.step(0.2, env)
    view.prepare(camera)
    const mesh = meshes(view)[0]!
    expect(mesh.visible).toBe(false)
    await pictures.load(fx)
    view.prepare(camera)
    expect(mesh.visible).toBe(true)
    const u = mesh.material.uniforms
    expect(mesh.material.defines.PICTURE).toBe(1)
    expect(u.uPicture!.value.image.width).toBe(36)
    expect(u.uPicGrid!.value.toArray()).toEqual([3, 2, 6, 2])
    expect(u.uPicAnim!.value.x).toBe(10)
    expect(u.uPicSize!.value.toArray().slice(0, 3)).toEqual([12, 10, 0.5])
    // Pixel art: one picture pixel per art pixel, exact colors.
    expect(u.uPicture!.value.magFilter).toBe(1003) // NearestFilter
    expect(mesh.material.toneMapped).toBe(false)
  })

  it('a missing picture falls back to the part\'s engine shape', async () => {
    const pictures = new EffectPictures({ url: (p) => p, readBytes: async () => null })
    const fx = effect({ emitters: [{ rate: 20, render: { shape: 'star', picture: { file: 'art/none.png' } } }] })
    const { view, camera, env } = setup(fx, { pictures })
    await pictures.load(fx)
    view.step(0.2, env)
    view.prepare(camera)
    const mesh = meshes(view)[0]!
    expect(mesh.material.defines.PICTURE).toBeUndefined()
    expect(mesh.visible).toBe(true)
  })

  it('pixel trails are whole art pixels, each drawn once', () => {
    const fx = effect({ emitters: [{ rate: 10, speed: 3, lifetime: 1, size: 0.1, render: { trail: { length: 0.3, width: 0.15, points: 8 } } }] })
    const { view, camera, env } = setup(fx)
    for (let i = 0; i < 30; i++) view.step(1 / 60, env)
    view.prepare(camera)
    const trail = meshes(view)[1]!
    const n = trail.geometry.instanceCount
    expect(n).toBeGreaterThan(10)
    const data = trail.geometry.getAttribute('iPos').array as Float32Array
    const cells = new Set<string>()
    for (let i = 0; i < n; i++) {
      const x = data[i * 16]! * 16 - 0.5
      const y = data[i * 16 + 1]! * 16 - 0.5
      expect(Math.abs(x - Math.round(x))).toBeLessThan(1e-3)
      expect(Math.abs(y - Math.round(y))).toBeLessThan(1e-3)
      expect(data[i * 16 + 3]).toBeCloseTo(1 / 16)
      cells.add(`${Math.round(x)},${Math.round(y)}`)
    }
    expect(cells.size).toBe(n)
  })

  it('a palette locks pixel-art colors (shader), drawn exactly', () => {
    const { view } = setup(effect({ pixel: { palette: ['#000000', '#ff0000', '#ffffff'] }, emitters: [{ rate: 5 }] }))
    const m = meshes(view)[0]!.material
    expect(m.defines.PALETTE).toBe(1)
    expect(m.uniforms.uPaletteCount!.value).toBe(3)
    expect(m.toneMapped).toBe(false)
    // In 3D the palette changes nothing at draw time.
    const smooth = setup(effect({ pixel: { palette: 'meadow' }, emitters: [{ rate: 5 }] }), { pixelsPerUnit: 0 })
    expect(meshes(smooth.view)[0]!.material.defines.PALETTE).toBeUndefined()
  })
})
