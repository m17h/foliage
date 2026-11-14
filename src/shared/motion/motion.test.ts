import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { buildHero, buildLanky, buildMotionLibrary, buildStocky } from '../../../scripts/test-models.mjs'
import {
  chooseProjectLibrary,
  clipFacts,
  compactClip,
  detectScheme,
  GltfMotionSource,
  mapHumanoid,
  packClipRef,
  parseBoneName,
  parsePackClipRef,
  parseSidecar,
  planRetarget,
  posedPositions,
  preferInPlace,
  retargetClip,
  safePackFile,
  searchMotion,
  sidecarPathFor,
  sidecarText,
  withLibrary,
  writeMotionGlb,
  type MotionClip,
  type Rig,
} from './index'

const library = GltfMotionSource.fromBytes(buildMotionLibrary())
const hero = GltfMotionSource.fromBytes(buildHero())
const stocky = GltfMotionSource.fromBytes(buildStocky())
const lanky = GltfMotionSource.fromBytes(buildLanky())
const clipOf = (name: string) => library.clip(library.find(name)!.index)
const indexOf = (rig: Rig, name: string) => rig.nodes.findIndex((n) => n.name === name)

/** A rig with only bone names (parent chain as listed), for naming tests. */
function namedRig(chain: [string, string | null, [number, number, number]][]): Rig {
  const index = new Map<string, number>()
  return {
    nodes: chain.map(([name, parent, t], i) => {
      index.set(name, i)
      return { name, parent: parent === null ? -1 : index.get(parent)!, t, r: [0, 0, 0, 1], s: [1, 1, 1], bone: true }
    }),
  }
}

/** A humanoid rig with bone names produced by `name(slot)`. */
function rigWith(name: (slot: string) => string): Rig {
  return namedRig([
    [name('pelvis'), null, [0, 1, 0]],
    [name('spine_01'), name('pelvis'), [0, 0.1, 0]],
    [name('spine_02'), name('spine_01'), [0, 0.15, 0]],
    [name('spine_03'), name('spine_02'), [0, 0.15, 0]],
    [name('neck_01'), name('spine_03'), [0, 0.15, 0]],
    [name('Head'), name('neck_01'), [0, 0.1, 0]],
    ...(['l', 'r'] as const).flatMap((s) => {
      const x = s === 'l' ? 1 : -1
      return [
        [name(`clavicle_${s}`), name('spine_03'), [0.05 * x, 0.12, 0]],
        [name(`upperarm_${s}`), name(`clavicle_${s}`), [0.15 * x, 0, 0]],
        [name(`lowerarm_${s}`), name(`upperarm_${s}`), [0.28 * x, 0, 0]],
        [name(`hand_${s}`), name(`lowerarm_${s}`), [0.26 * x, 0, 0]],
        [name(`thigh_${s}`), name('pelvis'), [0.1 * x, -0.05, 0]],
        [name(`calf_${s}`), name(`thigh_${s}`), [0, -0.45, 0]],
        [name(`foot_${s}`), name(`calf_${s}`), [0, -0.42, 0]],
        [name(`ball_${s}`), name(`foot_${s}`), [0, -0.06, 0.12]],
      ] as [string, string | null, [number, number, number]][]
    }),
  ])
}

const SCHEMES: Record<string, (slot: string) => string> = {
  Mixamo: (slot) => {
    const parts: Record<string, string> = { pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', neck_01: 'Neck', Head: 'Head' }
    if (parts[slot]) return `mixamorig${parts[slot]}`
    const [part, side] = slot.split('_') as [string, string]
    const m: Record<string, string> = { clavicle: 'Shoulder', upperarm: 'Arm', lowerarm: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', calf: 'Leg', foot: 'Foot', ball: 'ToeBase' }
    return `mixamorig${side === 'l' ? 'Left' : 'Right'}${m[part]}`
  },
  'Blender metarig (three spelling)': (slot) => {
    const parts: Record<string, string> = { pelvis: 'spine', spine_01: 'spine001', spine_02: 'spine002', spine_03: 'spine003', neck_01: 'spine004', Head: 'spine006' }
    if (parts[slot]) return parts[slot]!
    const [part, side] = slot.split('_') as [string, string]
    const m: Record<string, string> = { clavicle: 'shoulder', upperarm: 'upper_arm', lowerarm: 'forearm', hand: 'hand', thigh: 'thigh', calf: 'shin', foot: 'foot', ball: 'toe' }
    return `${m[part]}${side.toUpperCase()}`
  },
  Rigify: (slot) => {
    const parts: Record<string, string> = { pelvis: 'DEF-pelvis', spine_01: 'DEF-spine', spine_02: 'DEF-spine001', spine_03: 'DEF-spine003', neck_01: 'DEF-neck', Head: 'DEF-head' }
    if (parts[slot]) return parts[slot]!
    const [part, side] = slot.split('_') as [string, string]
    const m: Record<string, string> = { clavicle: 'shoulder', upperarm: 'upper_arm', lowerarm: 'forearm', hand: 'hand', thigh: 'thigh', calf: 'shin', foot: 'foot', ball: 'toe' }
    return `DEF-${m[part]}${side.toUpperCase()}`
  },
  'Unreal mannequin': (slot) => (slot === 'Head' ? 'head' : slot),
  VRM: (slot) => {
    const parts: Record<string, string> = { pelvis: 'J_Bip_C_Hips', spine_01: 'J_Bip_C_Spine', spine_02: 'J_Bip_C_Chest', spine_03: 'J_Bip_C_UpperChest', neck_01: 'J_Bip_C_Neck', Head: 'J_Bip_C_Head' }
    if (parts[slot]) return parts[slot]!
    const [part, side] = slot.split('_') as [string, string]
    const m: Record<string, string> = { clavicle: 'Shoulder', upperarm: 'UpperArm', lowerarm: 'LowerArm', hand: 'Hand', thigh: 'UpperLeg', calf: 'LowerLeg', foot: 'Foot', ball: 'ToeBase' }
    return `J_Bip_${side.toUpperCase()}_${m[part]}`
  },
  'VRM / Unity humanoid': (slot) => {
    const parts: Record<string, string> = { pelvis: 'hips', spine_01: 'spine', spine_02: 'chest', spine_03: 'upperChest', neck_01: 'neck', Head: 'head' }
    if (parts[slot]) return parts[slot]!
    const [part, side] = slot.split('_') as [string, string]
    const m: Record<string, string> = { clavicle: 'Shoulder', upperarm: 'UpperArm', lowerarm: 'LowerArm', hand: 'Hand', thigh: 'UpperLeg', calf: 'LowerLeg', foot: 'Foot', ball: 'Toes' }
    return `${side === 'l' ? 'left' : 'right'}${m[part]}`
  },
  'dotted .L / .R (Blender names, sanitized)': (slot) => {
    const parts: Record<string, string> = { pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Chest', spine_03: 'UpperChest', neck_01: 'Neck', Head: 'Head' }
    if (parts[slot]) return parts[slot]!
    const [part, side] = slot.split('_') as [string, string]
    const m: Record<string, string> = { clavicle: 'Shoulder', upperarm: 'UpperArm', lowerarm: 'LowerArm', hand: 'Hand', thigh: 'UpperLeg', calf: 'LowerLeg', foot: 'Foot', ball: 'Toe' }
    return `${m[part]}${side.toUpperCase()}`
  },
}

describe('reading libraries', () => {
  it('lists clips from the JSON and decodes one clip at a time', () => {
    expect(library.clips.map((c) => c.name)).toEqual(['Idle_Loop', 'Walk_Loop', 'Run_Loop', 'Strafe_Left_Loop', 'Jump', 'Attack_Heavy_TwoHanded', 'Punch_Jab', 'Wave'])
    expect(library.find('walk_loop')!.name).toBe('Walk_Loop')
    const walk = clipOf('Walk_Loop')
    expect(walk.duration).toBeCloseTo(1.1, 3)
    expect(walk.tracks.some((t) => t.node === 'thigh_l' && t.path === 'quaternion')).toBe(true)
    expect(walk.tracks.every((t) => t.values.length === t.times.length * (t.path === 'quaternion' ? 4 : 3))).toBe(true)
  })

  it('writes motion-only files that read back the same, leaving out tracks that never move', () => {
    const walk = clipOf('Walk_Loop')
    const idle = clipOf('Idle_Loop')
    const bytes = writeMotionGlb({ rig: library.rig, clips: [compactClip(walk, library.rig), compactClip(idle, library.rig)], extras: { foliagePack: 'test' } })
    const back = GltfMotionSource.fromBytes(bytes)
    expect(back.json.asset?.extras?.foliagePack).toBe('test')
    expect(back.json.meshes).toBeUndefined()
    expect(back.clips.map((c) => c.name)).toEqual(['Walk_Loop', 'Idle_Loop'])
    expect(back.rig.nodes.map((n) => n.name)).toEqual(library.rig.nodes.map((n) => n.name))
    const t = 0.37
    const a = posedPositions(library.rig, walk, t)
    const b = posedPositions(back.rig, back.clip(0), t)
    for (let i = 0; i < a.length; i++) expect(a[i]!.distanceTo(b[i]!)).toBeLessThan(1e-4)
    // A track that holds the rest value is gone.
    const still: MotionClip = { name: 'Still', duration: 1, tracks: [{ node: 'Head', path: 'quaternion', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]) }] }
    expect(compactClip(still, library.rig).tracks).toHaveLength(0)
  })
})

describe('the humanoid convention and name mapping', () => {
  it('reads sides and words from the common spellings', () => {
    expect(parseBoneName('mixamorigLeftForeArm')).toMatchObject({ side: 'l' })
    expect(parseBoneName('UpperArmR')).toMatchObject({ side: 'r', key: 'upperarm' })
    expect(parseBoneName('upperarm_l')).toMatchObject({ side: 'l', key: 'upperarm' })
    expect(parseBoneName('DEF-thighL')).toMatchObject({ side: 'l', key: 'thigh' })
    expect(parseBoneName('J_Bip_R_Hand')).toMatchObject({ side: 'r', key: 'hand' })
    expect(parseBoneName('leftUpperLeg')).toMatchObject({ side: 'l', key: 'upperleg' })
    expect(parseBoneName('Hips')).toMatchObject({ side: null })
  })

  it('maps the engine convention onto itself by name', () => {
    const map = mapHumanoid(library.rig)
    expect(map.humanoid).toBe(true)
    expect(map.scheme).toMatch(/convention/)
    for (const slot of ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'hand_l', 'foot_r', 'ball_l']) expect(map.slots[slot]).toBe(slot)
    expect(map.missing).toEqual([])
  })

  for (const [scheme, name] of Object.entries(SCHEMES)) {
    it(`maps ${scheme} names`, () => {
      const rig = rigWith(name)
      const map = mapHumanoid(rig)
      expect(map.humanoid).toBe(true)
      expect(map.missing).toEqual([])
      for (const slot of ['pelvis', 'Head', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r']) {
        expect(map.slots[slot], `${scheme}: ${slot}`).toBe(name(slot))
      }
      // The spine chain lands bottom to top, whatever it is called.
      expect(map.slots.spine_01).toBe(name('spine_01'))
      expect(map.slots.spine_03).toBe(name('spine_03'))
    })
  }

  it('recognizes the naming styles', () => {
    expect(detectScheme(lanky.rig.nodes.map((n) => n.name))).toBe('Mixamo')
    expect(detectScheme(rigWith(SCHEMES.Rigify!).nodes.map((n) => n.name))).toBe('Blender Rigify')
    expect(detectScheme(rigWith(SCHEMES.VRM!).nodes.map((n) => n.name))).toBe('VRM')
  })

  it('maps by the shape of the skeleton when names say nothing, and reports what is missing', () => {
    const anon = (slot: string) => `b${['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_r', 'calf_r', 'foot_r', 'ball_r'].indexOf(slot)}`
    const named = (slot: string) => (['pelvis', 'Head', 'neck_01'].includes(slot) ? ({ pelvis: 'Hips', Head: 'Head', neck_01: 'Neck' } as Record<string, string>)[slot]! : anon(slot))
    const map = mapHumanoid(rigWith(named))
    expect(map.slots.upperarm_l).toBe(anon('upperarm_l'))
    expect(map.how.upperarm_l).toBe('shape')
    expect(map.slots.thigh_r).toBe(anon('thigh_r'))
    expect(map.slots.foot_r).toBe(anon('foot_r'))
    // Without arms at all: plain words.
    const armless = rigWith(SCHEMES.Mixamo!)
    armless.nodes = armless.nodes.filter((n) => !/Arm|Hand|Shoulder/.test(n.name))
    const rename = new Map(rigWith(SCHEMES.Mixamo!).nodes.map((n, i) => [i, n.name]))
    armless.nodes = armless.nodes.map((n) => ({ ...n, parent: n.parent < 0 ? -1 : armless.nodes.findIndex((m) => m.name === rename.get(n.parent)) }))
    const missing = mapHumanoid(armless)
    expect(missing.missing).toEqual(['left arm', 'right arm'])
  })

  it('applies user corrections from the sidecar', () => {
    const rig = rigWith(SCHEMES.Mixamo!)
    const map = mapHumanoid(rig, { hand_l: 'mixamorigLeftForeArm', ball_l: '' })
    expect(map.slots.hand_l).toBe('mixamorigLeftForeArm')
    expect(map.how.hand_l).toBe('user')
    expect(map.slots.ball_l).toBeUndefined()
  })

  it('maps the test characters: hero (own names, arms down), stocky (convention), lanky (Mixamo, A-pose)', () => {
    expect(mapHumanoid(hero.rig)).toMatchObject({ humanoid: true, missing: [], slots: { pelvis: 'Hips', upperarm_l: 'UpperArmL', thigh_r: 'UpperLegR', spine_01: 'Spine', spine_03: 'Chest' } })
    expect(mapHumanoid(stocky.rig)).toMatchObject({ humanoid: true, missing: [] })
    expect(mapHumanoid(lanky.rig)).toMatchObject({ humanoid: true, missing: [], scheme: 'Mixamo', slots: { pelvis: 'mixamorigHips', lowerarm_r: 'mixamorigRightForeArm' } })
  })
})

describe('retargeting', () => {
  it('uses clips unchanged on the same skeleton', () => {
    const plan = planRetarget(library.rig, library.rig)
    expect(plan.mode).toBe('same')
    const walk = clipOf('Walk_Loop')
    expect(retargetClip(plan, walk)).toBe(walk)
  })

  it('corrects a different rest pose: an A-pose arm follows the library arm', () => {
    const plan = planRetarget(library.rig, lanky.rig)
    expect(plan.mode).toBe('retarget')
    expect(plan.report.corrected.find((c) => c.bone === 'mixamorigLeftArm')!.degrees).toBeCloseTo(45, -1)
    for (const name of ['Idle_Loop', 'Attack_Heavy_TwoHanded', 'Wave']) {
      const clip = clipOf(name)
      const out = retargetClip(plan, clip)
      for (const t of [0, clip.duration * 0.3, clip.duration * 0.6]) {
        const src = posedPositions(library.rig, clip, t)
        const dst = posedPositions(lanky.rig, out, t)
        for (const [a, b, ta, tb] of [
          ['upperarm_l', 'lowerarm_l', 'mixamorigLeftArm', 'mixamorigLeftForeArm'],
          ['lowerarm_r', 'hand_r', 'mixamorigRightForeArm', 'mixamorigRightHand'],
          ['thigh_l', 'calf_l', 'mixamorigLeftUpLeg', 'mixamorigLeftLeg'],
        ] as const) {
          const ds = src[indexOf(library.rig, b)]!.clone().sub(src[indexOf(library.rig, a)]!).normalize()
          const dt = dst[indexOf(lanky.rig, tb)]!.clone().sub(dst[indexOf(lanky.rig, ta)]!).normalize()
          // Legs use foot IK (same plane, slightly different angles); arms copy directions exactly.
          expect((ds.angleTo(dt) * 180) / Math.PI, `${name} ${a} at ${t.toFixed(2)}`).toBeLessThan(a.startsWith('thigh') ? 20 : 3)
        }
      }
    }
  })

  it('scales the hips to the leg length and keeps the feet on the ground', () => {
    for (const [target, label] of [
      [stocky, 'stocky'],
      [lanky, 'lanky'],
      [hero, 'hero'],
    ] as const) {
      const plan = planRetarget(library.rig, target.rig)
      const walk = clipOf('Walk_Loop')
      const out = retargetClip(plan, walk)
      const rest = posedPositions(target.rig, null, 0)
      const map = plan.targetMap
      const hips = indexOf(target.rig, map.slots.pelvis!)
      const feet = [indexOf(target.rig, map.slots.foot_l!), indexOf(target.rig, map.slots.foot_r!)]
      const srcRest = posedPositions(library.rig, null, 0)
      const srcHips = indexOf(library.rig, 'pelvis')
      let lowestFoot = Infinity
      let hipDropT = 0
      let hipDropS = 0
      for (let i = 0; i <= 20; i++) {
        const t = (walk.duration * i) / 20
        const p = posedPositions(target.rig, out, t)
        const s = posedPositions(library.rig, walk, t)
        lowestFoot = Math.min(lowestFoot, ...feet.map((f) => p[f]!.y - rest[f]!.y))
        hipDropT = Math.min(hipDropT, p[hips]!.y - rest[hips]!.y)
        hipDropS = Math.min(hipDropS, s[srcHips]!.y - srcRest[srcHips]!.y)
      }
      // A foot is planted at its rest height (no sinking, no floating) ...
      expect(Math.abs(lowestFoot), `${label} foot`).toBeLessThan(0.02)
      // ... and the hips bob by the library's amount times the leg ratio.
      expect(hipDropT, `${label} hips`).toBeCloseTo(hipDropS * plan.report.scale, 2)
    }
    expect(planRetarget(library.rig, stocky.rig).report.scale).toBeLessThan(0.7)
    expect(planRetarget(library.rig, lanky.rig).report.scale).toBeGreaterThan(1.2)
  })

  it('follows the library foot path with IK, and does not with fk', () => {
    const jump = clipOf('Walk_Loop')
    const ik = planRetarget(library.rig, stocky.rig)
    const fk = planRetarget(library.rig, stocky.rig, { feet: 'fk' })
    const outIk = retargetClip(ik, jump)
    const outFk = retargetClip(fk, jump)
    const footS = indexOf(library.rig, 'foot_l')
    const footT = indexOf(stocky.rig, 'foot_l')
    const errors = (out: MotionClip) => {
      let worst = 0
      for (let i = 0; i <= 10; i++) {
        const t = (jump.duration * i) / 10
        const s = posedPositions(library.rig, jump, t)[footS]!
        const p = posedPositions(stocky.rig, out, t)[footT]!
        const restS = posedPositions(library.rig, null, 0)[footS]!
        const restT = posedPositions(stocky.rig, null, 0)[footT]!
        const want = s.clone().sub(restS).multiplyScalar(ik.report.scale).add(restT)
        worst = Math.max(worst, new Vector3(p.x, p.y, p.z).distanceTo(want))
      }
      return worst
    }
    expect(errors(outIk)).toBeLessThan(0.01)
    expect(errors(outFk)).toBeGreaterThan(errors(outIk))
  })

  it('reports unmapped parts in plain words', () => {
    const rig = rigWith(SCHEMES.Mixamo!)
    const plan = planRetarget(library.rig, rig, { targetMap: mapHumanoid(rig, { upperarm_l: '', lowerarm_l: '', hand_l: '' }) })
    expect(plan.report.warnings).toContain('Left arm not mapped on the model (it will not move).')
    expect(plan.report.summary).toMatch(/Retargeted from .* to Mixamo/)
  })
})

describe('clip facts and search', () => {
  const map = mapHumanoid(library.rig)
  const facts = library.clips.map((c) => clipFacts(library.clip(c.index), library.rig, map))
  const byName = Object.fromEntries(facts.map((f) => [f.name, f]))

  it('derives what a clip is from its name and its motion', () => {
    expect(byName.Walk_Loop).toMatchObject({ category: 'locomotion', direction: 'forward', loops: true, handsFree: 'both' })
    expect(byName.Walk_Loop!.stride).toBeGreaterThan(0.2)
    expect(byName.Run_Loop!.speed).toBeGreaterThan(byName.Walk_Loop!.speed)
    expect(byName.Strafe_Left_Loop).toMatchObject({ category: 'locomotion', direction: 'left' })
    expect(byName.Idle_Loop).toMatchObject({ category: 'idle', loops: true, speed: 0 })
    expect(byName.Jump).toMatchObject({ category: 'jump', loops: false, airborne: true })
    expect(byName.Attack_Heavy_TwoHanded).toMatchObject({ category: 'combat', loops: false, handsFree: 'none' })
    expect(byName.Attack_Heavy_TwoHanded!.tags).toContain('two-handed')
    expect(byName.Punch_Jab!.tags).toContain('unarmed')
    expect(byName.Wave).toMatchObject({ category: 'emote' })
  })

  it('finds clips by description', () => {
    const items = facts.map((f) => ({ facts: f, source: 'lib' }))
    expect(searchMotion(items, 'give the knight a heavy two-handed swing')[0]!.item.facts.name).toBe('Attack_Heavy_TwoHanded')
    expect(searchMotion(items, 'idle loop')[0]!.item.facts.name).toBe('Idle_Loop')
    expect(searchMotion(items, 'sprint')[0]!.item.facts.name).toBe('Run_Loop')
    expect(searchMotion(items, 'move left')[0]!.item.facts.name).toBe('Strafe_Left_Loop')
    expect(searchMotion(items, 'punch')[0]!.item.facts.name).toBe('Punch_Jab')
    expect(searchMotion(items, 'wave hello')[0]!.item.facts.name).toBe('Wave')
    expect(searchMotion(items, 'xylophone')).toEqual([])
    expect(searchMotion(items, '', { category: 'locomotion' }).map((h) => h.item.facts.name).sort()).toEqual(['Run_Loop', 'Strafe_Left_Loop', 'Walk_Loop'])
    expect(searchMotion(items, 'heavy two-handed swing')[0]!.why.join(' ')).toMatch(/heavy|both hands/)
  })

  it('keeps one of each in-place / root-motion pair', () => {
    const walk = byName.Walk_Loop!
    const pair = [
      { facts: walk, source: 'pack:ual/UAL.glb' },
      { facts: { ...walk, tags: [...walk.tags, 'root-motion'] }, source: 'pack:ual/UAL_RM.glb' },
      { facts: byName.Idle_Loop!, source: 'pack:ual/UAL.glb' },
    ]
    expect(preferInPlace(pair).map((i) => i.source)).toEqual(['pack:ual/UAL.glb', 'pack:ual/UAL.glb'])
    expect(preferInPlace(pair, true).map((i) => i.source)).toEqual(['pack:ual/UAL_RM.glb', 'pack:ual/UAL.glb'])
  })
})

describe('files', () => {
  it('names and parses sidecars', () => {
    expect(sidecarPathFor('assets/hero.glb')).toBe('assets/hero.motion.json')
    expect(sidecarPathFor('assets/Knight.GLTF')).toBe('assets/Knight.motion.json')
    const parsed = parseSidecar('{"libraries":["assets/motion/ual.glb"],"map":{"hand_l":"Hand_L"}}')
    expect(parsed).toMatchObject({ ok: true, sidecar: { libraries: ['assets/motion/ual.glb'], map: { hand_l: 'Hand_L' }, retarget: {} } })
    expect(parseSidecar('{"libraries": 3}').ok).toBe(false)
    expect(parseSidecar('nope').ok).toBe(false)
    const s = (parsed as { sidecar: Parameters<typeof withLibrary>[0] }).sidecar
    expect(withLibrary(s, 'assets/motion/ual.glb')).toBe(s)
    expect(withLibrary(s, 'b.glb').libraries).toEqual(['assets/motion/ual.glb', 'b.glb'])
    expect(JSON.parse(sidecarText(withLibrary(s, 'b.glb')))).toEqual({ libraries: ['assets/motion/ual.glb', 'b.glb'], map: { hand_l: 'Hand_L' } })
  })

  it('keeps pack references and project paths safe', () => {
    expect(parsePackClipRef(packClipRef('ual', 'UAL1_Standard.glb', 'Walk_Loop'))).toEqual({ id: 'ual', file: 'UAL1_Standard.glb', clip: 'Walk_Loop' })
    expect(parsePackClipRef('pack:ual/../secret.glb#x')).toBeNull()
    expect(parsePackClipRef('pack:UAL/x.glb#x')).toBeNull()
    expect(parsePackClipRef('pack:ual/x.exe#x')).toBeNull()
    expect(safePackFile('a b.glb')).toBe(true)
    expect(safePackFile('../a.glb')).toBe(false)
    expect(safePackFile('a/b.glb')).toBe(false)
    expect(safePackFile('.hidden.glb')).toBe(false)
    expect(chooseProjectLibrary('ual', () => 'missing')).toBe('assets/motion/ual.glb')
    expect(chooseProjectLibrary('ual', (p) => (p === 'assets/motion/ual.glb' ? 'other' : 'missing'))).toBe('assets/motion/ual 2.glb')
    expect(chooseProjectLibrary('ual', (p) => (p === 'assets/motion/ual.glb' ? 'same-pack' : 'missing'))).toBe('assets/motion/ual.glb')
  })
})
