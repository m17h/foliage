/**
 * Headless playthroughs of the engine's character behaviors with real
 * physics and the real bundled animation pack (Quaternius UAL, CC0) on a
 * character built on the engine's skeleton: walk, run, sprint and stop
 * without sliding feet, slopes, jumping onto a ledge, an attack on the
 * upper body while running, a hit, and an NPC chasing with the same animator.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { buildMotionLibrary, buildStocky } from '../../scripts/test-models.mjs'
import { createTestGame, type TestGame } from './testing'
import type { Entity } from './api'

type Fs = { readFileSync(path: URL): Uint8Array; existsSync(path: URL): boolean }
// Read through a computed specifier: the runtime's own type settings have no Node types.
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as Fs
const UAL = new URL('../../resources/motion-packs/quaternius-ual1/UAL1_Standard.glb', import.meta.url)
const hasPack = fs.existsSync(UAL)

const enc = (text: string) => new TextEncoder().encode(text)

function modelIO(files: Record<string, Uint8Array | string>) {
  return {
    async fetchBinary(url: string): Promise<ArrayBuffer> {
      const path = url.split('?')[0]!
      const data = files[path]
      if (data === undefined) throw new Error('file not found')
      const bytes = typeof data === 'string' ? enc(data) : data
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
  }
}

function files(library: Uint8Array, animator?: unknown): Record<string, Uint8Array | string> {
  return {
    'assets/knight.glb': buildStocky(),
    'assets/knight.motion.json': JSON.stringify({ libraries: ['assets/motion/ual1.glb'] }),
    'assets/motion/ual1.glb': library,
    ...(animator ? { 'assets/knight.animator.json': JSON.stringify(animator) } : {}),
  }
}

const box = (id: string, position: [number, number, number], size: [number, number, number], rotation: [number, number, number] = [0, 0, 0]) => ({
  id,
  name: id,
  transform: { position, rotation, scale: size },
  components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} },
})

function scene(extra: unknown[] = [], playerBehaviors: Record<string, unknown> = { ThirdPersonCharacter: {} }) {
  return {
    format: 'foliage.scene',
    version: 1,
    name: 'Test',
    mode: '3d',
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 3, 8] }, components: { camera: {}, behaviors: { ThirdPersonCamera: {} } } },
      box('ground', [0, -0.5, 0], [200, 1, 200]),
      {
        id: 'player',
        name: 'Knight',
        transform: { position: [0, 0.05, 0] },
        components: {
          model: { file: 'assets/knight.glb', anchor: 'bottom', height: 1.8 },
          body: { kind: 'kinematic' },
          collider: {},
          tags: ['player'],
          behaviors: playerBehaviors,
        },
      },
      ...extra,
    ],
  }
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const hold = (game: TestGame, move: [number, number] | null, extra: Record<string, boolean> = {}) => {
  const actions: { kind: 'action'; id: string; value: boolean | [number, number] }[] = [{ kind: 'action', id: 'move', value: move ?? [0, 0] }]
  for (const [id, v] of Object.entries(extra)) actions.push({ kind: 'action', id, value: v })
  game.input.applySynthetic(actions)
}

/** Horizontal speed of the planted (lower, touching) foot while the character moves: 0 means no sliding. */
function footSlide(game: TestGame, player: Entity, frames: number): { body: number; foot: number } {
  const model = player.model!
  const L = new Vector3()
  const R = new Vector3()
  const prevL = new Vector3()
  const prevR = new Vector3()
  const p0 = new Vector3()
  const samples: number[] = []
  let ground = Infinity
  const lows: { y: number; v: number }[] = []
  player.getWorldPosition(p0)
  model.boneWorldPosition('ball_l', prevL)
  model.boneWorldPosition('ball_r', prevR)
  for (let i = 0; i < frames; i++) {
    game.step()
    model.boneWorldPosition('ball_l', L)
    model.boneWorldPosition('ball_r', R)
    const lower = L.y < R.y ? L : R
    const prev = L.y < R.y ? prevL : prevR
    const v = Math.hypot(lower.x - prev.x, lower.z - prev.z) * 60
    lows.push({ y: lower.y, v })
    ground = Math.min(ground, lower.y)
    prevL.copy(L)
    prevR.copy(R)
  }
  for (const l of lows) if (l.y < ground + 0.025) samples.push(l.v)
  samples.sort((a, b) => a - b)
  const p1 = player.getWorldPosition(new Vector3())
  return { body: Math.hypot(p1.x - p0.x, p1.z - p0.z) / (frames / 60), foot: samples[Math.floor(samples.length / 2)] ?? NaN }
}

describe.skipIf(!hasPack)('character behaviors with the bundled animation pack', () => {
  const library = hasPack ? fs.readFileSync(UAL) : new Uint8Array()

  it('assigns the pack clips and blends idle → walk → run → sprint with planted feet that do not slide', async () => {
    t = await createTestGame(scene(), [], { modelIO: modelIO(files(library)) })
    const player = t.world.getEntity('player')!
    t.step(30)
    const anim = player.model!.animator
    expect(anim.clips.idle).toEqual(['Idle_Loop'])
    expect(anim.clips.walk).toEqual(['Walk_Loop'])
    expect(anim.clips.run).toEqual(['Jog_Fwd_Loop'])
    expect(anim.clips.sprint).toEqual(['Sprint_Loop'])
    expect(anim.clips.attack).toEqual(['Punch_Cross', 'Punch_Jab'])
    expect(anim.state).toBe('idle')
    expect(t.errors).toEqual([])
    // Every stick amount, then sprint: the planted foot keeps up with the ground (slide = its speed / the body's).
    const slides: string[] = []
    const stick = [0.08, 0.15, 0.25, 0.35, 0.5, 0.65, 0.8, 1]
    for (const amount of [...stick, -1]) {
      hold(t, [0, amount < 0 ? 1 : amount], amount < 0 ? { sprint: true } : {})
      t.step(60)
      const r = footSlide(t, player, 120)
      const share = r.foot / r.body
      slides.push(`${amount < 0 ? 'sprint' : amount} ${anim.state} ${r.body.toFixed(2)} m/s ${(share * 100).toFixed(1)}%`)
      expect(share).toBeLessThan(0.06)
      if (amount === 0.15) expect(anim.state).toBe('walk')
      if (amount === 1) expect(anim.state).toBe('run')
      if (amount < 0) expect(anim.state).toBe('sprint')
    }
    console.log('foot slide by stick:', slides.join(' | '), '| natural', anim.speedOf('walk').toFixed(2), anim.speedOf('run').toFixed(2), anim.speedOf('sprint').toFixed(2))
    // Stop: the feet stop with the body, it settles to idle.
    hold(t, [0, 0])
    const before = player.getWorldPosition(new Vector3())
    t.step(60)
    const after = player.getWorldPosition(new Vector3())
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(1.2)
    t.step(30)
    expect(anim.state).toBe('idle')
  })

  it('walks up a slope and jumps onto a ledge: jump, fall, land', async () => {
    const extra = [box('ramp', [0, 0, -8], [4, 1, 8], [20, 0, 0]), box('ledge', [6, 0.4, 0], [3, 0.8, 3])]
    t = await createTestGame(scene(extra), [], { modelIO: modelIO(files(library)) })
    const player = t.world.getEntity('player')!
    t.step(30)
    const anim = player.model!.animator
    // Up the ramp (forward is -Z: the camera looks that way).
    hold(t, [0, 1])
    t.step(110)
    expect(player.position.y).toBeGreaterThan(0.6)
    hold(t, [0, 0])
    t.step(120)
    // Back down, then run to the ledge (+X) and jump onto it.
    player.body!.teleport(new Vector3(2.5, 0.1, 0))
    t.step(20)
    const states = new Set<string>()
    hold(t, [1, 0])
    t.step(10)
    hold(t, [1, 0], { jump: true })
    for (let i = 0; i < 90; i++) {
      t.step()
      states.add(anim.state)
      if (i === 3) hold(t, [1, 0])
      if (i === 36) hold(t, null) // landed: stop on the ledge
    }
    expect(states.has('jump')).toBe(true)
    expect(states.has('land') || states.has('fall')).toBe(true)
    expect(player.position.y).toBeGreaterThan(0.7) // on the ledge (0.8 m)
    expect(t.errors).toEqual([])
  })

  it('attacks on the upper body while running, flinches without stopping the legs, dies', async () => {
    t = await createTestGame(scene(), [], { modelIO: modelIO(files(library)) })
    const player = t.world.getEntity('player')!
    t.step(30)
    const model = player.model!
    const anim = model.animator
    const events: string[] = []
    model.on('*', (e) => events.push(e.name))
    hold(t, [0, 1])
    t.step(60)
    hold(t, [0, 1], { primary: true })
    t.step(2)
    hold(t, [0, 1])
    t.step(20)
    expect(anim.action).toBe('attack')
    const weights = anim.weights()
    expect(weights.find((w) => w.layer === 'action' && w.clip === 'Punch_Cross')).toBeTruthy()
    expect(weights.find((w) => w.layer === 'base' && w.clip === 'Jog_Fwd_Loop')).toBeTruthy()
    expect(model.layer('action').lowerBody).toBeLessThan(0.1) // the legs keep running
    expect(anim.state).toBe('run')
    t.step(90)
    expect(anim.action).toBe('')
    expect(events).toContain('footstep')
    expect(events).toContain('hit') // the punch's strike
    expect(anim.hit()).toBe(true)
    t.step(5)
    expect(anim.weights().some((w) => w.layer === 'flinch')).toBe(true)
    expect(anim.state).toBe('run')
    anim.die()
    t.step(60)
    expect(anim.state).toBe('dead')
    expect(model.animation).toBe('Death01')
  })

  it('dodges with the dodge action and sneaks with crouch', async () => {
    t = await createTestGame(scene(), [], { modelIO: modelIO(files(library)) })
    const player = t.world.getEntity('player')!
    t.step(30)
    const anim = player.model!.animator
    const at = () => player.getWorldPosition(new Vector3())
    // Standing still, a dodge carries it forward (-Z) about the dodge distance (4 m).
    const a0 = at()
    hold(t, null, { dodge: true })
    t.step(2)
    hold(t, null)
    expect(anim.action).toBe('roll')
    expect(anim.locked).toBe(true)
    t.step(120)
    const a1 = at()
    console.log('dodge travel', a0.distanceTo(a1).toFixed(2))
    expect(a0.distanceTo(a1)).toBeGreaterThan(3)
    expect(a1.z).toBeLessThan(a0.z)
    t.step(30)
    expect(anim.action).toBe('')
    // Crouch: sneaks at the sneak speed.
    hold(t, [0, 1], { crouch: true })
    t.step(60)
    const b0 = at()
    t.step(60)
    const b1 = at()
    expect(anim.state).toBe('sneak')
    expect(b0.distanceTo(b1)).toBeGreaterThan(1.5) // 2 m/s for 1 s
    expect(b0.distanceTo(b1)).toBeLessThan(2.5)
    hold(t, null)
    t.step(30)
    expect(anim.state).toBe('crouch')
    expect(t.errors).toEqual([])
  })

  it('an NPC wanders, then chases and attacks the player with the same animator', async () => {
    const npc = {
      id: 'npc',
      name: 'Guard',
      transform: { position: [6, 0.05, 0] },
      components: {
        model: { file: 'assets/knight.glb', anchor: 'bottom', height: 1.8 },
        body: { kind: 'kinematic' },
        collider: {},
        behaviors: { Wanderer: { mode: 'chase', sight: 12 } },
      },
    }
    t = await createTestGame(scene([npc]), [], { modelIO: modelIO(files(library)) })
    const guard = t.world.getEntity('npc')!
    t.step(30)
    const states = new Set<string>()
    let attacked = false
    for (let i = 0; i < 300; i++) {
      t.step()
      states.add(guard.model!.animator.state)
      if (guard.model!.animator.action === 'attack') attacked = true
    }
    const d = guard.getWorldPosition(new Vector3()).distanceTo(t.world.getEntity('player')!.getWorldPosition(new Vector3()))
    expect(d).toBeLessThan(2)
    expect(states.has('run') || states.has('walk')).toBe(true)
    expect(attacked).toBe(true)
    expect(t.errors).toEqual([])
  })
})

describe.skipIf(!hasPack)('first-person character', () => {
  const library = hasPack ? fs.readFileSync(UAL) : new Uint8Array()

  it('walks where it looks, turns with look, jumps, bobs in step and hides its own head', async () => {
    const doc = scene([], { FirstPersonCharacter: {} })
    doc.entities[0] = { id: 'cam', name: 'Camera', transform: { position: [0, 3, 8] }, components: { camera: {} } } as never
    t = await createTestGame(doc, [], { modelIO: modelIO(files(library)) })
    const player = t.world.getEntity('player')!
    const camera = t.game.camera
    t.step(30)
    const eyeY = () => camera.getWorldPosition(new Vector3()).y - player.getWorldPosition(new Vector3()).y
    // At eye height, looking along the player's forward (-Z).
    expect(eyeY()).toBeCloseTo(1.65, 1)
    // The camera entity moves too (snapshots and other behaviors see where the view is).
    expect(t.world.getEntity('cam')!.getWorldPosition(new Vector3()).distanceTo(camera.getWorldPosition(new Vector3()))).toBeLessThan(1e-3)
    const dir = new Vector3()
    camera.getWorldDirection(dir)
    expect(dir.z).toBeLessThan(-0.9)
    // Standing still: no bob.
    const still: number[] = []
    for (let i = 0; i < 30; i++) {
      t.step()
      still.push(eyeY())
    }
    expect(Math.max(...still) - Math.min(...still)).toBeLessThan(0.002)
    // Turn right 90° (0.12°/px: 750 px), then walk forward: it goes +X.
    t.input.applySynthetic([{ kind: 'look', dx: 750, dy: 0 }])
    t.step()
    camera.getWorldDirection(dir)
    expect(dir.x).toBeGreaterThan(0.95)
    const start = player.getWorldPosition(new Vector3())
    hold(t, [0, 1])
    const walking: number[] = []
    for (let i = 0; i < 90; i++) {
      t.step()
      walking.push(eyeY())
    }
    const end = player.getWorldPosition(new Vector3())
    expect(end.x - start.x).toBeGreaterThan(4)
    expect(Math.abs(end.z - start.z)).toBeLessThan(0.3)
    expect(Math.max(...walking) - Math.min(...walking)).toBeGreaterThan(0.02) // the head bobs
    expect(player.model!.animator.state).toMatch(/walk|run/)
    // Looking down tilts the view, not the body.
    t.input.applySynthetic([{ kind: 'look', dx: 0, dy: 200 }])
    t.step()
    camera.getWorldDirection(dir)
    expect(dir.y).toBeLessThan(-0.3)
    // Jump.
    hold(t, null, { jump: true })
    let top = 0
    for (let i = 0; i < 40; i++) {
      t.step()
      if (i === 2) hold(t, null)
      top = Math.max(top, player.position.y)
    }
    expect(top).toBeGreaterThan(0.7)
    // The model's head is hidden even while animations play.
    const s = new Vector3()
    player.model!.bone('Head')!.getWorldScale(s)
    expect(s.x).toBeLessThan(0.01)
    expect(t.errors).toEqual([])
  })
})

describe('character behaviors with the procedural motion library', () => {
  it('works with other clip names and the animator file overrides', async () => {
    const lib = buildMotionLibrary()
    t = await createTestGame(scene(), [], { modelIO: modelIO(files(lib, { clips: { attack: 'Punch_Jab', jump: '' } })) })
    const player = t.world.getEntity('player')!
    t.step(30)
    const anim = player.model!.animator
    expect(anim.clips.walk).toEqual(['Walk_Loop'])
    expect(anim.clips.run).toEqual(['Run_Loop'])
    expect(anim.clips.attack).toEqual(['Punch_Jab'])
    expect(anim.clips.jump).toEqual([])
    expect(anim.clips.strafeLeft).toEqual(['Strafe_Left_Loop'])
    hold(t, [0, 1])
    t.step(60)
    expect(['run', 'walk']).toContain(anim.state)
    expect(t.errors).toEqual([])
  })
})
