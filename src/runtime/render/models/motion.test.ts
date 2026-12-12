import { describe, expect, it } from 'vitest'
import { ModelComponentSchema } from '@shared/scene'
import { buildHero, buildLanky, buildMotionLibrary, buildStocky } from '../../../../scripts/test-models.mjs'
import { ModelAssets, ModelView } from './index'

const enc = (text: string) => new TextEncoder().encode(text)

function setup(extra: Record<string, Uint8Array | string> = {}, hasSidecar?: (path: string) => boolean) {
  const files: Record<string, Uint8Array | string> = {
    'assets/motion/basic.glb': buildMotionLibrary(),
    'assets/hero.glb': buildHero(),
    'assets/lanky.glb': buildLanky(),
    'assets/stocky.glb': buildStocky(),
    'assets/hero.motion.json': JSON.stringify({ libraries: ['assets/motion/basic.glb'] }),
    'assets/lanky.motion.json': JSON.stringify({ libraries: ['assets/motion/basic.glb'] }),
    ...extra,
  }
  const reads = new Map<string, number>()
  const io = {
    async fetchBinary(url: string): Promise<ArrayBuffer> {
      const path = url.split('?')[0]!
      reads.set(path, (reads.get(path) ?? 0) + 1)
      const data = files[path]
      if (data === undefined) throw new Error('file not found')
      const bytes = typeof data === 'string' ? enc(data) : data
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
  }
  const assets = new ModelAssets({ url: (p) => p, io, hasSidecar })
  return { assets, files, reads }
}

describe('animation libraries on models', () => {
  it('fetches only exported sidecars while still loading the referenced motion library', async () => {
    const { assets, reads } = setup({}, path => path === 'assets/hero.motion.json')
    await assets.whenSettled(['assets/hero.glb', 'assets/stocky.glb'])
    expect([...reads.keys()].sort()).toEqual(['assets/hero.glb', 'assets/hero.motion.json', 'assets/motion/basic.glb', 'assets/stocky.glb'])
    expect(assets.get('assets/hero.glb').data?.motion?.libraries).toHaveLength(1)
    assets.dispose()
  })

  it('attaches libraries from the sidecar, shared by every model that lists them', async () => {
    const { assets, reads } = setup()
    await assets.whenSettled(['assets/hero.glb', 'assets/lanky.glb', 'assets/stocky.glb'])
    const hero = assets.get('assets/hero.glb').data!
    const lanky = assets.get('assets/lanky.glb').data!
    const stocky = assets.get('assets/stocky.glb').data!
    expect(reads.get('assets/motion/basic.glb')).toBe(1)
    expect(hero.clipInfo.map((c) => c.name)).toEqual(['Idle', 'Walk', 'Run', 'Jump', 'Wave', 'Idle_Loop', 'Walk_Loop', 'Run_Loop', 'Strafe_Left_Loop', 'Attack_Heavy_TwoHanded', 'Punch_Jab'])
    expect(hero.clipInfo.find((c) => c.name === 'Walk_Loop')).toMatchObject({ source: 'assets/motion/basic.glb' })
    // The model's own clips win: the library's "Jump" and "Wave" are shadowed by the hero's own.
    expect(hero.motion!.sourceOf('Jump')).toBeNull()
    expect(lanky.clipInfo).toHaveLength(8)
    expect(stocky.motion!.libraries).toHaveLength(0)
    expect(hero.motion!.libraries[0]).toBe(lanky.motion!.libraries[0])
    // Clips are retargeted on first use and cached.
    const walk = lanky.clip('Walk_Loop', true)!
    expect(walk.tracks.map((t) => t.name)).toContain('mixamorigLeftUpLeg.quaternion')
    expect(lanky.clip('Walk_Loop', true)).toBe(walk)
    expect(lanky.hasClip('walk_loop')).toBe(true)
    expect(lanky.motion!.report()).toMatchObject({ mode: 'retarget', targetScheme: 'Mixamo', warnings: [] })
    assets.dispose()
  })

  it('plays library clips through ModelView like the file’s own', async () => {
    const { assets } = setup()
    await assets.whenSettled(['assets/lanky.glb'])
    const view = new ModelView(assets)
    view.apply(ModelComponentSchema.parse({ file: 'assets/lanky.glb', animation: 'Attack_Heavy_TwoHanded', loop: false }))
    expect(view.animation).toBe('Attack_Heavy_TwoHanded')
    const arm = view.bone('mixamorigLeftArm')!
    const before = arm.quaternion.clone()
    view.update(0.5)
    expect(arm.quaternion.angleTo(before)).toBeGreaterThan(0.3)
    expect(view.play('Nope')).toBe(false)
    view.dispose()
    assets.dispose()
  })

  it('reports missing libraries, broken sidecars and pack references plainly, and still shows the model', async () => {
    const { assets } = setup({
      'assets/stocky.motion.json': JSON.stringify({ libraries: ['assets/motion/gone.glb', 'pack:ual/UAL1.glb', '../outside.glb'] }),
      'assets/hero.motion.json': '{ "libraries": 3 }',
    })
    await assets.whenSettled(['assets/stocky.glb', 'assets/hero.glb'])
    const stocky = assets.get('assets/stocky.glb')
    expect(stocky.state).toBe('ready')
    expect(stocky.data!.motion!.problems.join(' | ')).toMatch(/"assets\/motion\/gone.glb" is missing.*installed motion pack.*outside the project/)
    expect(assets.get('assets/hero.glb').data!.motion!.problems[0]).toMatch(/hero.motion.json" can't be used: libraries/)
    assets.dispose()
  })

  it('reloads models when their sidecar or a library changes', async () => {
    const { assets, files, reads } = setup()
    await assets.whenSettled(['assets/stocky.glb', 'assets/hero.glb'])
    const asset = assets.get('assets/stocky.glb')
    expect(asset.data!.clipInfo).toHaveLength(0)
    files['assets/stocky.motion.json'] = JSON.stringify({ libraries: ['assets/motion/basic.glb'], retarget: { feet: 'fk' } })
    assets.invalidate('assets/stocky.motion.json')
    await assets.whenSettled(['assets/stocky.glb'])
    expect(asset.data!.clipInfo).toHaveLength(8)
    expect(asset.data!.motion!.sidecar!.retarget.feet).toBe('fk')
    const hero = assets.get('assets/hero.glb')
    const old = hero.data
    assets.invalidate('assets/motion/basic.glb')
    await assets.whenSettled(['assets/hero.glb'])
    expect(hero.data).not.toBe(old)
    expect(reads.get('assets/motion/basic.glb')).toBe(2)
    assets.dispose()
  })

  it('lets the user map bones in the sidecar', async () => {
    const { assets } = setup({
      'assets/hero.motion.json': JSON.stringify({ libraries: ['assets/motion/basic.glb'], map: { upperarm_l: '', lowerarm_l: '', hand_l: '' } }),
    })
    await assets.whenSettled(['assets/hero.glb'])
    const motion = assets.get('assets/hero.glb').data!.motion!
    expect(motion.report()!.warnings).toContain('Left arm not mapped on the model (it will not move).')
    const clip = motion.clip('Walk_Loop')!
    expect(clip.tracks.some((t) => t.name.startsWith('UpperArmL.'))).toBe(false)
    expect(clip.tracks.some((t) => t.name.startsWith('UpperArmR.'))).toBe(true)
    assets.dispose()
  })
})
