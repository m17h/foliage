import { describe, expect, it } from 'vitest'
import { ModelComponentSchema } from '@shared/scene'
import { buildMotionLibrary, buildStocky } from '../../../../../scripts/test-models.mjs'
import { ModelAssets, ModelView } from '../index'
import { CharacterAnimator } from './character'

const enc = (text: string) => new TextEncoder().encode(text)

/** The stocky character with the procedural library (Idle_Loop, Walk_Loop, Run_Loop, Strafe_Left_Loop, Jump, Attack_Heavy_TwoHanded, Punch_Jab, Wave). */
async function setup(animator?: unknown) {
  const files: Record<string, Uint8Array | string> = {
    'assets/stocky.glb': buildStocky(),
    'assets/stocky.motion.json': JSON.stringify({ libraries: ['assets/motion/basic.glb'] }),
    'assets/motion/basic.glb': buildMotionLibrary(),
    ...(animator ? { 'assets/stocky.animator.json': JSON.stringify(animator) } : {}),
  }
  const assets = new ModelAssets({
    url: (p) => p,
    io: {
      async fetchBinary(url: string) {
        const data = files[url.split('?')[0]!]
        if (data === undefined) throw new Error('file not found')
        const bytes = typeof data === 'string' ? enc(data) : data
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      },
    },
  })
  await assets.whenSettled(['assets/stocky.glb'])
  const view = new ModelView(assets)
  view.apply(ModelComponentSchema.parse({ file: 'assets/stocky.glb', anchor: 'bottom', height: 1.8 }))
  const anim = new CharacterAnimator(view)
  const step = (frames = 1, dt = 1 / 60) => {
    for (let i = 0; i < frames; i++) view.update(dt)
  }
  return { view, anim, step }
}

describe('character animator', () => {
  it('assigns clips, measures gait speeds and blends by speed', async () => {
    const { anim, step, view } = await setup()
    const setup_ = anim.setup!
    expect(setup_.clips.walk).toEqual(['Walk_Loop'])
    expect(setup_.clips.run).toEqual(['Run_Loop'])
    expect(setup_.clips.attack).toEqual(['Punch_Jab']) // the heavy two-handed one is a worse default
    expect(anim.speedOf('walk')).toBeGreaterThan(0.3)
    expect(anim.speedOf('run')).toBeGreaterThan(anim.speedOf('walk'))
    step(10)
    expect(anim.state).toBe('idle')
    expect(view.animation).toBe('Idle_Loop')
    anim.move(anim.speedOf('walk'), 0)
    step(60)
    expect(anim.state).toBe('walk')
    // Where walk and run meet: both, normalized (gaitBlend's meeting point, walk at 1.5x and run at 0.6x).
    anim.move(Math.sqrt(anim.speedOf('walk') * 1.5 * anim.speedOf('run') * 0.6), 0)
    step(90)
    const w = anim.weights()
    const walk = w.find((x) => x.clip === 'Walk_Loop')?.weight ?? 0
    const run = w.find((x) => x.clip === 'Run_Loop')?.weight ?? 0
    expect(walk + run).toBeCloseTo(1, 1)
    expect(walk).toBeGreaterThan(0.25)
    expect(run).toBeGreaterThan(0.25)
  })

  it('jumps from the push-off, falls, lands, and goes back to moving', async () => {
    const { anim, step } = await setup({ clips: { fall: 'Jump', land: 'Idle_Loop' } })
    step(5)
    anim.jump()
    anim.grounded = false
    anim.verticalSpeed = 5
    step(2)
    expect(anim.state).toBe('jump')
    anim.verticalSpeed = -2
    step(2)
    expect(anim.state).toBe('fall')
    step(20)
    anim.grounded = true
    anim.verticalSpeed = 0
    step(1)
    expect(anim.state).toBe('land')
    anim.move(anim.speedOf('run'), 0)
    step(15)
    expect(anim.state).toBe('run')
    // Walking off a ledge for a moment does not count as a fall; longer does.
    anim.grounded = false
    step(3)
    expect(anim.state).toBe('run')
    step(10)
    expect(anim.state).toBe('fall')
  })

  it('runs actions by priority, buffers presses and continues combos', async () => {
    const { anim, step, view } = await setup({ clips: { attack: ['Punch_Jab', 'Attack_Heavy_TwoHanded'], roll: 'Wave' } })
    step(5)
    expect(anim.do('attack')).toBe(true)
    expect(anim.currentAction).toBe('attack')
    expect(view.stack.layer('action').clip).toBe('Punch_Jab')
    // A second press early in the first attack waits (buffered), then plays the next in the combo.
    step(2)
    expect(anim.do('attack')).toBe(false)
    step(200)
    expect(anim.weights().some((x) => x.clip === 'Attack_Heavy_TwoHanded')).toBe(false)
    // Pressed late in the first attack: the combo continues.
    expect(anim.do('attack')).toBe(true)
    const d = view.stack.layer('action').duration
    step(Math.ceil(d * 60 * 0.6))
    expect(anim.do('attack')).toBe(true)
    step(10) // crossfading into it
    expect(view.stack.layer('action').clip).toBe('Attack_Heavy_TwoHanded')
    // A roll (priority 3) interrupts an attack (2) and locks steering.
    expect(anim.do('roll')).toBe(true)
    expect(anim.currentAction).toBe('roll')
    expect(anim.locked).toBe(true)
    expect(anim.do('attack')).toBe(false)
    step(300)
    expect(anim.currentAction).toBe('')
    expect(anim.locked).toBe(false)
    // Unknown actions and dead characters do nothing.
    expect(anim.do('juggle')).toBe(false)
    anim.die()
    expect(anim.do('attack')).toBe(false)
    expect(anim.state).toBe('dead')
    anim.revive()
    expect(anim.do('attack')).toBe(true)
  })

  it('plays actions over the whole body standing still and gives the legs back when moving', async () => {
    const { anim, step, view } = await setup()
    step(5)
    anim.do('attack')
    step(30)
    expect(view.stack.layer('action').lowerBody).toBeGreaterThan(0.9)
    anim.do('attack')
    anim.move(anim.speedOf('run'), 0)
    step(30)
    expect(view.stack.layer('action').lowerBody).toBeLessThan(0.1)
  })
})
