import { Bone, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { HERO_CLIP_NAMES, HERO_MOTION_PACKS, HERO_PACK_REPLACES } from '@shared/hero3d'
import { ModelComponentSchema } from '@shared/scene'
import { assignClips } from '@shared/animator'
import { CloakChain } from './cloak'
import { ModelAssets, ModelView } from './index'
import { bundledPackClipNames, readBundledPackFile } from '../../../../scripts/bundled-packs.mjs'

/** Model assets that read the bundled packs from the repository (as the game origin serves them), or none. */
function assets(withPacks: boolean): ModelAssets {
  return new ModelAssets({
    url: (p) => p,
    ...(withPacks ? { packUrl: (id: string, file: string) => `pack/${id}/${file}` } : {}),
    io: {
      async fetchBinary(url: string): Promise<ArrayBuffer> {
        const m = /^pack\/([^/]+)\/(.+)$/.exec(url)
        if (!m) throw new Error('file not found')
        const data = readBundledPackFile(m[1]!, m[2]!)
        if (!data) throw new Error('file not found')
        return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
      },
    },
  })
}

async function hero(withPacks: boolean) {
  const models = assets(withPacks)
  await models.whenSettled(['builtin:hero'])
  const asset = models.get('builtin:hero')
  expect(asset.error).toBeNull()
  return { models, template: asset.data! }
}

describe('the built-in hero with the bundled packs', () => {
  it('names pack clips that exist in the bundled packs', () => {
    const names = new Set<string>()
    for (const ref of HERO_MOTION_PACKS) {
      const [, id, file] = /^pack:([^/]+)\/(.+)$/.exec(ref)!
      for (const name of bundledPackClipNames(id!, file!)) names.add(name)
    }
    expect(Object.keys(HERO_PACK_REPLACES).sort()).toEqual([...HERO_CLIP_NAMES].sort())
    for (const clip of [...Object.values(HERO_PACK_REPLACES), 'Sword_Regular_B', 'Sword_Regular_C', 'Sword_Block', 'Spell_Simple_Shoot', 'Hit_Head']) expect(names, clip).toContain(clip)
  })

  it('moves with the pack clips, keeps its own clips only where a pack has none, and fights with the sword combo', async () => {
    const { template } = await hero(true)
    expect(template.ownClipInfo.map((c) => c.name)).toEqual([])
    const names = template.clipInfo.map((c) => c.name)
    for (const clip of ['Idle_Loop', 'Jog_Fwd_Loop', 'Sword_Regular_A', 'Sword_Block', 'Death01', 'Roll']) expect(names, clip).toContain(clip)
    expect(template.animatorFile?.clips?.attack).toEqual(['Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C'])
    expect(template.animatorFile?.clips?.run).toEqual(['Jog_Fwd_Loop'])
    expect(template.animatorFile?.actions?.block?.clips).toEqual(['Sword_Block'])
    // What the character animator plays (the fighting kit asks for attack, hit, death, roll, cast, block).
    const a = assignClips(template.clipInfo.map((c) => ({ name: c.name, available: true, duration: c.duration })), template.animatorFile)
    expect(a.clips.attack).toEqual(['Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C'])
    expect(a.clips.hit[0]).toBe('Hit_Chest')
    expect(a.clips.death).toEqual(['Death01'])
    expect(a.clips.roll).toEqual(['Roll'])
    expect(a.clips.cast).toEqual(['Spell_Simple_Shoot'])
    expect(a.actions.block?.clips).toEqual(['Sword_Block'])
    expect(a.warnings).toEqual([])
    // The retargeted idle stands with the arms down (not the T-pose of the rest skeleton).
    const view = new ModelView(assets(true))
    view.apply(ModelComponentSchema.parse({ file: 'builtin:hero', animation: 'Idle_Loop' }))
    await new Promise((r) => setTimeout(r, 0))
    const models = (view as unknown as { assets: ModelAssets }).assets
    await models.whenSettled(['builtin:hero'])
    await new Promise((r) => setTimeout(r, 0))
    view.update(0.4)
    view.object.updateMatrixWorld(true)
    const hand = view.bone('hand_l')!.getWorldPosition(new Vector3())
    const shoulder = view.bone('upperarm_l')!.getWorldPosition(new Vector3())
    expect(shoulder.y - hand.y).toBeGreaterThan(0.35)
    view.dispose()
  })

  it('keeps its own clips when the packs are not there', async () => {
    const { template } = await hero(false)
    expect(template.ownClipInfo.map((c) => c.name)).toEqual([...HERO_CLIP_NAMES])
    expect(template.animatorFile).toBeNull()
  })
})

describe('the cloak chain', () => {
  function chain() {
    const back = new Bone()
    back.name = 'spine_03'
    const bones = [1, 2, 3].map((i) => {
      const b = new Bone()
      b.name = `cloak_0${i}`
      b.position.set(0, i === 1 ? 0 : -0.3, 0)
      return b
    })
    back.add(bones[0]!)
    bones[0]!.add(bones[1]!)
    bones[1]!.add(bones[2]!)
    return { back, bones, cloak: CloakChain.attach(back)! }
  }
  const tip = (bones: Bone[]) => {
    bones[0]!.parent!.updateMatrixWorld(true)
    return new Vector3(0, -0.3, 0).applyMatrix4(bones[2]!.matrixWorld)
  }

  it('hangs toward the ground when the back leans', () => {
    const { back, bones, cloak } = chain()
    back.rotation.x = -0.8 // leaning back (the cloak would swing forward into the legs with it)
    cloak.settle()
    const top = bones[0]!.getWorldPosition(new Vector3())
    const end = tip(bones)
    expect(Math.abs(end.z - top.z)).toBeLessThan(0.25)
    expect(end.y).toBeLessThan(top.y - 0.6)
  })

  it('lifts behind when running, swings back down when stopping, and keeps what the animation does', () => {
    const { back, bones, cloak } = chain()
    const still = tip(bones).z
    for (let i = 0; i < 60; i++) {
      back.position.z += 6 / 60
      cloak.update(1 / 60)
    }
    const running = tip(bones)
    expect(running.z - back.position.z).toBeLessThan(still - 0.15)
    for (let i = 0; i < 180; i++) cloak.update(1 / 60)
    expect(Math.abs(tip(bones).z - back.position.z - still)).toBeLessThan(0.05)
    // A clip that turns the cloak itself is kept (the swing goes on top).
    bones[0]!.rotation.set(0.5, 0, 0)
    cloak.update(1 / 60)
    expect(bones[0]!.rotation.x).toBeGreaterThan(0.45)
  })
})
