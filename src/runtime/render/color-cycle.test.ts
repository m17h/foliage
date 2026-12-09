import { MeshBasicMaterial, ShaderLib, ShaderMaterial, UniformsUtils } from 'three'
import { describe, expect, it } from 'vitest'
import { colorCycle } from '@shared/color-cycle'
import { SpriteComponentSchema } from '@shared/scene'
import { bindColorCycles, ColorCycler, withColorCycles } from './color-cycle'
import { SpriteAssets, SpriteView, type SpriteAssetIO } from './sprites'
import { SpriteImpl } from '../sprite'
import { GlowMaterials } from './layers2d/sprite-fx'

const RAMP = ['#102040', '#204080', '#4080c0']

describe('ColorCycler', () => {
  it('packs cycles into the uniform table and steps them with time', () => {
    const c = new ColorCycler()
    expect(c.active).toBe(false)
    expect(c.set([colorCycle({ name: 'water', colors: RAMP, speed: 2 })], [colorCycle({ colors: ['#ff0000', '#00ff00'], speed: 1, tolerance: 10 })])).toBe(true)
    expect(c.set([colorCycle({ name: 'water', colors: RAMP, speed: 2 })], [colorCycle({ colors: ['#ff0000', '#00ff00'], speed: 1, tolerance: 10 })])).toBe(false)
    expect(c.active).toBe(true)
    expect(c.cycleNames).toEqual(['water', 'cycle 1'])
    const u = c.uniforms
    expect(u.uCycleCount.value).toBe(2)
    expect([...u.uCycles.value.slice(0, 2)]).toEqual([0, 3])
    expect([...u.uCycles.value.slice(4, 6)]).toEqual([3, 2])
    expect(u.uCycleColors.value[9]).toBeCloseTo(1)
    expect(u.uCycleMix.value[3]).toBeCloseTo(10.75 / 255)
    expect(c.advance(0.6)).toBe(true)
    expect(u.uCycles.value[2]).toBe(1)
    expect(c.advance(0.01)).toBe(false)
  })

  it('pauses, speeds up and switches cycles off by name (game code)', () => {
    const c = new ColorCycler()
    c.set([colorCycle({ name: 'runes', colors: RAMP, speed: 1 })])
    c.paused = true
    c.advance(5)
    expect(c.time).toBe(0)
    c.paused = false
    c.speed = 2
    c.advance(1)
    expect(c.time).toBe(2)
    expect(c.enable('runes', false)).toBe(true)
    expect(c.active).toBe(false)
    expect(c.enable('nope', false)).toBe(false)
    c.enable('runes', true)
    expect(c.active).toBe(true)
  })
})

describe('cycling shaders', () => {
  it('patches a sprite material after the texture read and keeps earlier patches', () => {
    const material = new MeshBasicMaterial()
    const calls: string[] = []
    material.onBeforeCompile = () => void calls.push('snap')
    material.customProgramCacheKey = () => 'sprite-snap'
    const c = new ColorCycler()
    withColorCycles(material, c.uniforms)
    const shader = { uniforms: UniformsUtils.clone(ShaderLib.basic.uniforms), fragmentShader: ShaderLib.basic.fragmentShader, vertexShader: ShaderLib.basic.vertexShader }
    material.onBeforeCompile(shader as never, null as never)
    expect(calls).toEqual(['snap'])
    expect(shader.fragmentShader).toContain('diffuseColor.rgb = applyColorCycles( diffuseColor.rgb );')
    expect(shader.fragmentShader.indexOf('applyColorCycles( diffuseColor')).toBeGreaterThan(shader.fragmentShader.indexOf('#include <map_fragment>'))
    expect(shader.uniforms).toHaveProperty('uCycleColors', c.uniforms.uCycleColors)
    expect(material.customProgramCacheKey()).toBe('sprite-snap|color-cycles')
  })

  it('binds and unbinds cycles on the compositor’s shader materials', () => {
    const material = new ShaderMaterial({ uniforms: {} })
    const c = new ColorCycler()
    c.set([colorCycle({ colors: RAMP })])
    const version = material.version
    bindColorCycles(material, c)
    expect(material.defines).toHaveProperty('COLOR_CYCLES')
    expect(material.uniforms.uCycleCount).toBe(c.uniforms.uCycleCount)
    expect(material.version).toBeGreaterThan(version)
    bindColorCycles(material, null)
    expect(material.defines).not.toHaveProperty('COLOR_CYCLES')
  })
})

describe('sprites that cycle colors', () => {
  const io: SpriteAssetIO = {
    async fetchText(url) {
      if (url.startsWith('water.sprite.json')) return JSON.stringify({ format: 'foliage.sprite', image: 'water.png', filter: 'pixel', cycles: [{ name: 'water', colors: RAMP }] })
      if (url.startsWith('plain.sprite.json')) return JSON.stringify({ format: 'foliage.sprite', image: 'water.png', filter: 'pixel' })
      throw new Error('file not found')
    },
    async loadImage() {
      return { width: 16, height: 16 }
    },
  }

  it('keep the shared material without cycles and get their own with them; game time moves the colors', async () => {
    const assets = new SpriteAssets({ url: (p) => p, io })
    await assets.whenSettled(['water.sprite.json', 'plain.sprite.json'])
    const plain = new SpriteView(assets)
    plain.apply(SpriteComponentSchema.parse({ image: 'plain.sprite.json' }))
    expect(plain.cycling).toBe(false)
    expect(plain.object.material).toBe(assets.get('plain.sprite.json').material(false))

    const sheet = new SpriteView(assets)
    sheet.apply(SpriteComponentSchema.parse({ image: 'water.sprite.json' }))
    expect(sheet.cycling).toBe(true)
    expect(sheet.object.material).not.toBe(assets.get('water.sprite.json').material(false))
    expect(sheet.unlitMaterial()).toBe(sheet.object.material)
    // update() moves the colors with game time even without an animation.
    expect(sheet.update(1)).toBe(true)
    expect(sheet.colorCycles.time).toBe(1)

    // The component's own cycles add to the sheet's; taking them away goes back to the shared material.
    plain.apply(SpriteComponentSchema.parse({ image: 'plain.sprite.json', cycles: [{ colors: ['#ff0000', '#00ff00'] }] }))
    expect(plain.cycling).toBe(true)
    expect(plain.object.material).not.toBe(assets.get('plain.sprite.json').material(false))
    plain.apply(SpriteComponentSchema.parse({ image: 'plain.sprite.json' }))
    expect(plain.cycling).toBe(false)
    expect('cycles' in plain.component).toBe(false)
    expect(plain.object.material).toBe(assets.get('plain.sprite.json').material(false))
    plain.dispose()
    sheet.dispose()
  })

  it('give glowing sprites a halo that cycles with them; others share one halo material', async () => {
    const assets = new SpriteAssets({ url: (p) => p, io })
    await assets.whenSettled(['water.sprite.json', 'plain.sprite.json'])
    const glows = new GlowMaterials()
    const water = new SpriteView(assets)
    water.apply(SpriteComponentSchema.parse({ image: 'water.sprite.json', glow: { halo: 1.5 } }))
    const plain = new SpriteView(assets)
    plain.apply(SpriteComponentSchema.parse({ image: 'plain.sprite.json', glow: { halo: 1.5 } }))
    const own = glows.get(water.sheet!.texture, 1.5, water)
    expect(own.defines).toHaveProperty('COLOR_CYCLES')
    expect(own.uniforms.uCycles).toBe(water.colorCycles.uniforms.uCycles)
    expect(own.fragmentShader).toContain('applyColorCycles( c.rgb )')
    expect(glows.get(water.sheet!.texture, 1.5, water)).toBe(own)
    // Not cycling: the shared one, without cycles.
    const shared = glows.get(plain.sheet!.texture, 1.5, plain)
    expect(shared).not.toBe(own)
    expect(shared.defines ?? {}).not.toHaveProperty('COLOR_CYCLES')
    expect(glows.get(plain.sheet!.texture, 1.5)).toBe(shared)
    // A sprite gone from the scene loses its own halo material.
    let disposed = false
    own.addEventListener('dispose', () => void (disposed = true))
    glows.sweep()
    expect(disposed).toBe(true)
    glows.dispose()
    water.dispose()
    plain.dispose()
  })

  it('report cycles left out past the limits instead of leaving them still without a word', async () => {
    const assets = new SpriteAssets({ url: (p) => p, io })
    await assets.whenSettled(['water.sprite.json'])
    const problems: string[] = []
    const view = new SpriteView(assets, { onProblem: (_v, m) => void problems.push(m) })
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `glint${i}`, colors: ['#ff0000', '#00ff00'] }))
    // The sheet's water cycle + 8 of its own = 9: the last is left out, once.
    view.apply(SpriteComponentSchema.parse({ image: 'water.sprite.json', cycles: many }))
    view.update(0.1)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('"glint7" (2 colors)')
    expect(problems[0]).toContain('"water.sprite.json"')
    view.apply(SpriteComponentSchema.parse({ image: 'water.sprite.json', cycles: many.slice(0, 7) }))
    expect(problems).toHaveLength(1)
    view.dispose()
  })

  it('are paused, sped up and switched off from game code (entity.sprite.cycles)', async () => {
    const assets = new SpriteAssets({ url: (p) => p, io })
    await assets.whenSettled(['water.sprite.json'])
    const data = SpriteComponentSchema.parse({ image: 'water.sprite.json', cycles: [{ name: 'glint', colors: ['#ff0000', '#00ff00'] }] })
    const sprite = new SpriteImpl(assets, data, { name: 'Pond', spriteChanged: () => {}, warn: () => {} })
    const cycles = sprite.cycles
    expect(cycles.names).toEqual(['water', 'glint'])
    expect(cycles.playing).toBe(true)
    cycles.pause()
    sprite.view.update(1)
    expect(cycles.time).toBe(0)
    cycles.resume()
    cycles.speed = 2
    sprite.view.update(1)
    expect(cycles.time).toBe(2)
    expect(cycles.enable('water', false)).toBe(true)
    expect(cycles.enable('glint', false)).toBe(true)
    expect(cycles.playing).toBe(false)
    expect(sprite.view.object.material).toBe(assets.get('water.sprite.json').material(false))
    expect(cycles.enable('nothing')).toBe(false)
    expect(() => (cycles.speed = -1)).toThrow(TypeError)
    sprite.dispose()
  })
})
