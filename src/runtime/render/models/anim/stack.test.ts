import { describe, expect, it } from 'vitest'
import { AnimationClip, Bone, Group, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack, type Object3D } from 'three'
import { BlendSpace2D, gaitBlend, weights1D } from './blendspace'
import { AnimationStack, ease } from './stack'

/** A small skeleton on the engine's humanoid names, standing on the origin, 1.8 m tall. */
function humanoid(): Group {
  const root = new Group()
  const bones = new Map<string, Bone>()
  const add = (name: string, parent: string | null, at: [number, number, number]) => {
    const b = new Bone()
    b.name = name
    b.position.set(...at)
    ;(parent ? bones.get(parent)! : root).add(b)
    bones.set(name, b)
  }
  add('root', null, [0, 0, 0])
  add('pelvis', 'root', [0, 0.92, 0])
  add('spine_01', 'pelvis', [0, 0.1, 0])
  add('spine_02', 'spine_01', [0, 0.15, 0])
  add('spine_03', 'spine_02', [0, 0.15, 0])
  add('neck_01', 'spine_03', [0, 0.15, 0])
  add('Head', 'neck_01', [0, 0.1, 0])
  for (const [s, x] of [['l', 1], ['r', -1]] as const) {
    add(`clavicle_${s}`, 'spine_03', [0.05 * x, 0.12, 0])
    add(`upperarm_${s}`, `clavicle_${s}`, [0.15 * x, 0, 0])
    add(`lowerarm_${s}`, `upperarm_${s}`, [0.28 * x, 0, 0])
    add(`hand_${s}`, `lowerarm_${s}`, [0.25 * x, 0, 0])
    add(`thigh_${s}`, 'pelvis', [0.1 * x, -0.05, 0])
    add(`calf_${s}`, `thigh_${s}`, [0, -0.42, 0])
    add(`foot_${s}`, `calf_${s}`, [0, -0.4, 0])
    add(`ball_${s}`, `foot_${s}`, [0, -0.05, 0.12])
  }
  root.updateMatrixWorld(true)
  return root
}

const X = new Vector3(1, 0, 0)
const q = (angle: number) => new Quaternion().setFromAxisAngle(X, angle).toArray()

/** A clip that holds bones at angles (about X) over `duration`. */
function hold(name: string, angles: Record<string, number>, duration = 1, extra: (QuaternionKeyframeTrack | VectorKeyframeTrack)[] = []): AnimationClip {
  const tracks = Object.entries(angles).map(([bone, a]) => new QuaternionKeyframeTrack(`${bone}.quaternion`, [0, duration], [...q(a), ...q(a)]))
  return new AnimationClip(name, duration, [...tracks, ...extra])
}

/** A clip that turns a bone from `a` to `b` radians over `duration`. */
function sweep(name: string, bone: string, a: number, b: number, duration = 1): AnimationClip {
  return new AnimationClip(name, duration, [new QuaternionKeyframeTrack(`${bone}.quaternion`, [0, duration], [...q(a), ...q(b)])])
}

function setup(clips: AnimationClip[]) {
  const model = humanoid()
  const byName = new Map(clips.map((c) => [c.name, c]))
  const stack = new AnimationStack({ clip: (name) => byName.get(name) ?? null })
  stack.bind(model)
  const bone = (name: string) => model.getObjectByName(name) as Object3D
  const angle = (name: string) => {
    const r = bone(name).quaternion
    return 2 * Math.atan2(r.x, r.w)
  }
  return { model, stack, bone, angle }
}

describe('blend spaces', () => {
  it('places clips along one axis and normalizes', () => {
    const points = [{ at: 0 }, { at: 1 }, { at: 5.5 }, { at: 8.5 }]
    const w = new Float32Array(4)
    weights1D(points, 0, w)
    expect([...w]).toEqual([1, 0, 0, 0])
    weights1D(points, 0.5, w)
    expect([...w]).toEqual([0.5, 0.5, 0, 0])
    weights1D(points, 3.25, w)
    expect(w[1]).toBeCloseTo(0.5)
    expect(w[2]).toBeCloseTo(0.5)
    weights1D(points, 20, w)
    expect([...w]).toEqual([0, 0, 0, 1])
  })

  it('blends directions by angle and speed, sharing idle', () => {
    const space = new BlendSpace2D([
      { forward: 0, right: 0 },
      { forward: 2, right: 0 },
      { forward: 0, right: 2 },
      { forward: -2, right: 0 },
      { forward: 0, right: -2 },
    ])
    const w = new Float32Array(5)
    space.weights(2, 0, w)
    expect([...w].map((x) => +x.toFixed(3))).toEqual([0, 1, 0, 0, 0])
    space.weights(Math.SQRT2, Math.SQRT2, w)
    expect(w[1]).toBeCloseTo(0.5)
    expect(w[2]).toBeCloseTo(0.5)
    space.weights(1, 0, w)
    expect(w[0]).toBeCloseTo(0.5)
    expect(w[1]).toBeCloseTo(0.5)
    space.weights(0, 0, w)
    expect(w[0]).toBe(1)
    const sum = (a: Float32Array) => a.reduce((s, x) => s + x, 0)
    for (const [f, r] of [[0.3, -1.7], [-1, -1], [5, 3]]) {
      space.weights(f!, r!, w)
      expect(sum(w)).toBeCloseTo(1)
    }
  })

  it('plays one gait faster or slower before blending two, and shortens steps toward standing', () => {
    const points = [{ at: 0, duration: 2 }, { at: 1, duration: 1.2 }, { at: 5, duration: 0.8 }]
    const w = new Float32Array(3)
    // Walk alone, at the speed's rate.
    expect(gaitBlend(points, 1.2, w)).toBeCloseTo(1.2)
    expect([...w]).toEqual([0, 1, 0])
    // Below walk's slowest rate (0.6): walk at 0.6, blended with standing.
    expect(gaitBlend(points, 0.3, w)).toBeCloseTo(0.6)
    expect(w[0]).toBeCloseTo(0.5)
    expect(w[1]).toBeCloseTo(0.5)
    // Run alone at a slower rate once walk would be too fast.
    expect(gaitBlend(points, 4, w)).toBeCloseTo(0.8)
    expect([...w]).toEqual([0, 0, 1])
    // At the meeting point (walk 1.5x, run 0.6x): both, and planted feet at the shared cycle's rate.
    const meet = Math.sqrt(1.5 * 3)
    const rate = gaitBlend(points, meet, w)
    expect(w[1]).toBeCloseTo(0.5)
    expect(w[2]).toBeCloseTo(0.5)
    const base = (0.5 / 1.2 + 0.5 / 0.8) / 1
    expect(rate * base * (0.5 * 1 * 1.2 + 0.5 * 5 * 0.8)).toBeCloseTo(meet)
  })

  it('falls back to the nearest direction when only some exist', () => {
    const space = new BlendSpace2D([{ forward: 0, right: 0 }, { forward: 2, right: 0 }, { forward: 0, right: -2 }])
    const w = new Float32Array(3)
    space.weights(0, 2, w) // right: none exists; forward is nearer than left (90° vs 180°)
    expect(w[1]).toBeCloseTo(1)
  })
})

describe('animation stack', () => {
  it('blends weighted clips and normalizes the weights', () => {
    const { stack, angle } = setup([hold('A', { spine_01: 0.4 }), hold('B', { spine_01: -0.4 })])
    stack.base.blend({ A: 3, B: 1 }, { sync: false })
    stack.update(0.016)
    // 0.75 * 0.4 + 0.25 * -0.4 = 0.2 (normalized quaternion average; small angles are near linear)
    expect(angle('spine_01')).toBeCloseTo(0.2, 2)
    stack.base.blend({ A: 1, B: 1 }, { sync: false })
    stack.update(0.016)
    expect(angle('spine_01')).toBeCloseTo(0, 3)
  })

  it('crossfades over the fade time along the curve', () => {
    const { stack, angle } = setup([hold('A', { spine_01: 0.5 }), hold('B', { spine_01: -0.5 })])
    stack.base.play('A')
    stack.update(0.016)
    expect(angle('spine_01')).toBeCloseTo(0.5, 3)
    stack.base.play('B', { fade: 0.4, curve: 'linear' })
    stack.update(0.1)
    // 25% B
    expect(angle('spine_01')).toBeCloseTo(0.5 * 0.75 - 0.5 * 0.25, 2)
    stack.update(0.1)
    expect(angle('spine_01')).toBeCloseTo(0, 2)
    stack.update(0.2)
    expect(angle('spine_01')).toBeCloseTo(-0.5, 3)
    expect(stack.base.motions).toHaveLength(1)
    expect(ease('smooth', 0.5)).toBeCloseTo(0.5)
    expect(ease('easeIn', 0.5)).toBeCloseTo(0.25)
  })

  it('applies a layer only to the bones of its mask', () => {
    const { stack, angle } = setup([hold('Run', { spine_02: 0.3, thigh_l: 0.6, upperarm_l: 0.2 }), hold('Attack', { spine_02: -0.5, thigh_l: -0.6, upperarm_l: 1.2 })])
    stack.base.play('Run')
    const upper = stack.layer('upper', { mask: 'upperBody' })
    upper.play('Attack', { fade: 0 })
    stack.update(0.016)
    expect(angle('upperarm_l')).toBeCloseTo(1.2, 3) // arms: the attack
    expect(angle('thigh_l')).toBeCloseTo(0.6, 3) // legs: still running
    // spine_02 is 90% upper body
    expect(angle('spine_02')).toBeCloseTo(0.3 + (-0.5 - 0.3) * 0.9, 2)
    // Half the layer: halfway on the arms, legs untouched.
    upper.weight = 0.5
    stack.update(0.016)
    expect(angle('upperarm_l')).toBeCloseTo(0.7, 2)
    expect(angle('thigh_l')).toBeCloseTo(0.6, 3)
    // A full-body layer that gives the legs back while running.
    const full = stack.layer('action')
    full.play('Attack', { fade: 0 })
    full.lowerBody = 0
    stack.update(0.016)
    expect(angle('thigh_l')).toBeCloseTo(0.6, 3)
    expect(angle('upperarm_l')).toBeCloseTo(1.2, 3)
    full.lowerBody = 1
    stack.update(0.016)
    expect(angle('thigh_l')).toBeCloseTo(-0.6, 3)
  })

  it('adds additive clips as their change from the first frame', () => {
    const { stack, angle } = setup([hold('Idle', { spine_03: 0.2 }), sweep('Flinch', 'spine_03', 0.1, 0.4)])
    stack.base.play('Idle')
    const add = stack.layer('flinch', { mode: 'additive' })
    add.play('Flinch', { fade: 0, loop: false })
    stack.update(0.5) // flinch at 0.25 rad, its change from frame 0: +0.15... sampled after advancing 0.5 s
    expect(angle('spine_03')).toBeCloseTo(0.2 + 0.15, 2)
    add.weight = 0.5
    stack.update(0)
    stack.evaluate()
  })

  it('returns to the base motion after a one-shot, and fades out one-shot layers', () => {
    const finished: string[] = []
    const { stack, angle } = setup([hold('Idle', { spine_01: 0.1 }), hold('Roll', { spine_01: 1 }, 0.6), hold('Wave', { upperarm_r: 1 }, 0.5)])
    stack.base.play('Idle')
    stack.update(0.1)
    stack.base.play('Roll', { loop: false, fade: 0.1, then: 'return', onFinish: () => finished.push('roll') })
    for (let i = 0; i < 30; i++) stack.update(1 / 60)
    expect(angle('spine_01')).toBeCloseTo(1, 3) // 0.5 s in: rolling
    for (let i = 0; i < 30; i++) stack.update(1 / 60)
    expect(stack.base.clip).toBe('Idle')
    expect(angle('spine_01')).toBeCloseTo(0.1, 3)
    expect(finished).toEqual(['roll'])
    const arm = stack.layer('arm', { mask: 'rightArm' })
    arm.play('Wave', { loop: false, fade: 0.1, onFinish: () => finished.push('wave') })
    for (let i = 0; i < 15; i++) stack.update(1 / 60)
    expect(angle('upperarm_r')).toBeCloseTo(1, 2)
    for (let i = 0; i < 30; i++) stack.update(1 / 60)
    expect(arm.active).toBe(false)
    expect(angle('upperarm_r')).toBeCloseTo(0, 3)
    expect(finished).toEqual(['roll', 'wave'])
  })

  it('holds a returning one-shot to its end, then its last frame, and a press during the hold continues without a dip', () => {
    const { stack } = setup([hold('Run', { spine_01: 0.1 }), hold('Swing', { upperarm_r: 1 }, 0.4), hold('Swing2', { upperarm_r: 0.8 }, 0.4)])
    stack.base.play('Run')
    const upper = stack.layer('action')
    upper.play('Swing', { loop: false, fade: 0.05, then: 'return', fadeOut: 0.2, hold: 0.15 })
    const weights: number[] = []
    for (let i = 0; i < 30; i++) {
      stack.update(1 / 60)
      weights.push(upper.weight)
    }
    // Full weight from the end of the fade-in to the end of the clip and through the hold (0.4 + 0.15 s).
    expect(Math.min(...weights.slice(5, 30))).toBeCloseTo(1, 5)
    upper.play('Swing2', { loop: false, fade: 0.1, then: 'return', fadeOut: 0.2, hold: 0.15, restart: true })
    for (let i = 0; i < 10; i++) {
      stack.update(1 / 60)
      expect(upper.weight).toBeGreaterThan(0.99)
    }
    for (let i = 0; i < 60; i++) stack.update(1 / 60)
    expect(upper.active).toBe(false)
  })

  it('an interrupted one-shot does not report finishing', () => {
    const finished: string[] = []
    const { stack } = setup([hold('Idle', { spine_01: 0.1 }), hold('Attack', { spine_01: 1 }, 0.6), hold('Hit', { spine_01: -1 }, 0.3)])
    stack.base.play('Idle')
    stack.base.play('Attack', { loop: false, then: 'return', onFinish: () => finished.push('attack') })
    stack.update(0.2)
    stack.base.play('Hit', { loop: false, then: 'return', onFinish: () => finished.push('hit') })
    for (let i = 0; i < 60; i++) stack.update(1 / 60)
    expect(finished).toEqual(['hit'])
    expect(stack.base.clip).toBe('Idle')
  })

  it('keeps synchronized clips on one cycle, aligned on the left foot', () => {
    // Two "walks" of different lengths: thigh_l swings forward then back.
    const walk = new AnimationClip('Walk', 1.2, [new QuaternionKeyframeTrack('thigh_l.quaternion', [0, 0.6, 1.2], [...q(0.4), ...q(-0.4), ...q(0.4)])])
    const run = new AnimationClip('Run', 0.6, [new QuaternionKeyframeTrack('thigh_l.quaternion', [0, 0.3, 0.6], [...q(0.8), ...q(-0.8), ...q(0.8)])])
    const { stack, angle } = setup([walk, run])
    const names = ['Walk', 'Run']
    const w = [0.5, 0.5]
    stack.base.blendClips(names, w)
    // Cycle rate: 0.5/1.2 + 0.5/0.6 = 1.25 cycles per second: after 0.4 s the shared cycle is at 0.5.
    stack.update(0.4)
    const [we, re] = stack.base.motions[0]!.entries
    const pw = stack.analysis('Walk')!.phase
    const pr = stack.analysis('Run')!.phase
    const frac = (x: number) => x - Math.floor(x)
    expect(frac(we!.time / 1.2 - pw)).toBeCloseTo(0.5, 3)
    expect(frac(re!.time / 0.6 - pr)).toBeCloseTo(0.5, 3)
    expect(angle('thigh_l')).not.toBeNaN()
    w[0] = 1
    w[1] = 0
    stack.base.blendClips(names, w) // same clips: weights change, no new crossfade
    expect(stack.base.motions).toHaveLength(1)
  })

  it('fires events from the dominant clip as time crosses them', () => {
    const events: string[] = []
    const { stack } = setup([hold('Swing', { upperarm_r: 1 }, 1), hold('Idle', { spine_01: 0 })])
    stack.addEvent('Swing', 'hit', 0.4)
    stack.on('hit', (e) => events.push(`${e.name}:${e.clip}:${e.layer}`))
    stack.base.play('Idle')
    const upper = stack.layer('upper', { mask: 'upperBody' })
    upper.play('Swing', { loop: false, fade: 0 })
    stack.update(0.3)
    expect(events).toEqual([])
    stack.update(0.2)
    expect(events).toEqual(['hit:Swing:upper'])
    stack.update(0.2)
    expect(events).toHaveLength(1)
  })

  it('extracts root motion and keeps the clip in place', () => {
    const lunge = new AnimationClip('Lunge', 1, [new VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])])
    const byName = new Map([['Lunge', lunge]])
    const model = humanoid()
    const inPlace = new AnimationClip('Lunge', 1, [new VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 0])])
    const stack = new AnimationStack({ clip: (name, place) => (name === 'Lunge' ? (place ? inPlace : lunge) : (byName.get(name) ?? null)) })
    stack.bind(model)
    stack.base.play('Lunge', { rootMotion: true, loop: false, fade: 0 })
    let travel = 0
    for (let i = 0; i < 60; i++) {
      stack.update(1 / 60)
      travel += stack.rootDelta.z
    }
    expect(travel).toBeCloseTo(2, 2)
    expect(model.getObjectByName('root')!.position.z).toBeCloseTo(0, 5)
  })

  it('stays allocation-light: thousands of frames on one stack', () => {
    const { stack } = setup([hold('A', { spine_01: 0.4, thigh_l: 0.2 }), hold('B', { spine_01: -0.4 }), hold('C', { upperarm_l: 1 })])
    const names = ['A', 'B']
    const w = [0.3, 0.7]
    stack.layer('upper', { mask: 'upperBody' }).play('C')
    const start = performance.now()
    for (let i = 0; i < 5000; i++) {
      w[0] = (i % 100) / 100
      w[1] = 1 - w[0]
      stack.base.blendClips(names, w)
      stack.update(1 / 60)
    }
    expect(performance.now() - start).toBeLessThan(2000)
  })
})
