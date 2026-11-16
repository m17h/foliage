import { describe, expect, it } from 'vitest'
import { assignClips } from '../animator/assign'
import { HERO_CLIPS } from './clips'
import { HERO_BONES } from './skeleton'
import { buildHero, builtinModelBytes, heroPath, HERO_BONE_NAMES, HERO_CLIP_NAMES, HERO_DEFAULT_COLORS, isBuiltinModel, parseHeroPath } from './index'

/** The glTF JSON chunk of a .glb. */
function gltfJson(bytes: Uint8Array): Record<string, any> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(dv.getUint32(0, true)).toBe(0x46546c67)
  const length = dv.getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
}

describe('the built-in hero', () => {
  it('stands on the engine humanoid skeleton the animation packs use, plus a cloak chain', () => {
    const humanoid = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_l', 'calf_l', 'foot_l', 'ball_l']
    for (const name of [...humanoid, ...humanoid.filter((n) => n.endsWith('_l')).map((n) => n.replace(/_l$/, '_r')), 'cloak_01', 'cloak_02', 'cloak_03']) expect(HERO_BONE_NAMES, name).toContain(name)
    const parent = Object.fromEntries(HERO_BONES.map((b) => [b.name, b.parent]))
    expect(parent.Head).toBe('neck_01')
    expect(parent.hand_r).toBe('lowerarm_r')
    expect(parent.thigh_l).toBe('pelvis')
    expect(parent.cloak_01).toBe('spine_03')
    // Left is +X, it faces +Z (glTF), feet on the ground, about 1.8 m.
    const head = (n: string) => HERO_BONES.find((b) => b.name === n)!.head
    expect(head('hand_l')[0]).toBeGreaterThan(0.6)
    expect(head('hand_r')[0]).toBeLessThan(-0.6)
    expect(head('ball_l')[2]).toBeGreaterThan(head('foot_l')[2])
    expect(head('Head')[1]).toBeGreaterThan(1.5)
  })

  it('has the animations a character needs, each found by the animator for its situation', () => {
    expect(HERO_CLIP_NAMES).toEqual(['Idle_Loop', 'Walk_Loop', 'Run_Loop', 'Sprint_Loop', 'Jump_Start', 'Jump_Loop', 'Jump_Land', 'Sword_Attack', 'Roll', 'Hit_Chest', 'Death'])
    const a = assignClips(HERO_CLIPS.map((c) => ({ name: c.name, available: true, loops: c.loop, duration: c.duration })))
    const expected: Record<string, string> = { idle: 'Idle_Loop', walk: 'Walk_Loop', run: 'Run_Loop', sprint: 'Sprint_Loop', jump: 'Jump_Start', fall: 'Jump_Loop', land: 'Jump_Land', attack: 'Sword_Attack', roll: 'Roll', hit: 'Hit_Chest', death: 'Death' }
    for (const [situation, clip] of Object.entries(expected)) expect((a.clips as Record<string, string[]>)[situation]?.[0], situation).toBe(clip)
    // Loops end where they start.
    const r = (pose: object) => JSON.stringify(pose, (_k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 + 0 : v))
    for (const c of HERO_CLIPS.filter((x) => x.loop)) expect(r(c.pose(1)), c.name).toBe(r(c.pose(0)))
  })

  it('writes a valid skinned .glb with every clip, deterministic for the same options', () => {
    const bytes = buildHero(parseHeroPath('builtin:hero')!)
    const json = gltfJson(bytes)
    expect(json.skins[0].joints).toHaveLength(HERO_BONES.length)
    expect(json.animations.map((a: { name: string }) => a.name)).toEqual(HERO_CLIP_NAMES)
    expect(json.meshes[0].primitives.length).toBeGreaterThan(8)
    for (const p of json.meshes[0].primitives) expect(Object.keys(p.attributes)).toEqual(['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'])
    const pos = json.accessors[json.meshes[0].primitives[0].attributes.POSITION]
    expect(pos.min[1]).toBeGreaterThan(-0.01)
    expect(Math.max(...json.meshes[0].primitives.map((p: any) => json.accessors[p.attributes.POSITION].max[1]))).toBeLessThan(1.95)
    expect(buildHero(parseHeroPath('builtin:hero')!)).toEqual(bytes)
    expect(bytes.byteLength).toBeLessThan(600_000)
  })

  it('skins every vertex mostly to a bone next to it (legs bend at the knee, not at the foot)', () => {
    const bytes = buildHero(parseHeroPath('builtin:hero?hairstyle=long')!)
    const json = gltfJson(bytes)
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const binStart = 20 + dv.getUint32(12, true) + 8
    const read = (index: number) => {
      const acc = json.accessors[index]
      const view = json.bufferViews[acc.bufferView]
      const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type as 'VEC3']!
      const Type = acc.componentType === 5126 ? Float32Array : Uint8Array
      const start = binStart + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0)
      return new Type(bytes.slice(start, start + acc.count * size * Type.BYTES_PER_ELEMENT).buffer)
    }
    const heads = HERO_BONES.map((b) => b.head)
    for (const prim of json.meshes[0].primitives) {
      const material = json.materials[prim.material].name as string
      if (material === 'Blade') continue
      const pos = read(prim.attributes.POSITION)
      const joints = read(prim.attributes.JOINTS_0)
      const weights = read(prim.attributes.WEIGHTS_0)
      for (let i = 0; i < pos.length / 3; i++) {
        let best = 0
        for (let k = 1; k < 4; k++) if (weights[i * 4 + k]! > weights[i * 4 + best]!) best = k
        const head = heads[joints[i * 4 + best]!]!
        const d = Math.hypot(pos[i * 3]! - head[0], pos[i * 3 + 1]! - head[1], pos[i * 3 + 2]! - head[2])
        expect(d, `${material} vertex ${i} on ${HERO_BONES[joints[i * 4 + best]!]!.name}`).toBeLessThan(0.5)
      }
    }
  })

  it('takes colors and gear from its path, and writes only what differs', () => {
    expect(isBuiltinModel('builtin:hero')).toBe(true)
    expect(parseHeroPath('assets/hero.glb')).toBeNull()
    const o = parseHeroPath('builtin:hero?cloak=2F4F8A&sword=0&hairstyle=long&skin=nothex')!
    expect(o.colors.cloak).toBe('#2f4f8a')
    expect(o.colors.skin).toBe(HERO_DEFAULT_COLORS.skin)
    expect(o.sword).toBe(false)
    expect(o.cape).toBe(true)
    expect(o.hairstyle).toBe('long')
    expect(heroPath(o)).toBe('builtin:hero?cloak=2f4f8a&sword=0&hairstyle=long')
    expect(heroPath(parseHeroPath('builtin:hero')!)).toBe('builtin:hero')
    const noCape = gltfJson(builtinModelBytes('builtin:hero?cape=0')!)
    expect(noCape.materials.map((m: { name: string }) => m.name)).not.toContain('Cloak')
    expect(builtinModelBytes('builtin:dragon')).toBeNull()
  })
})
