/** Plays the Starter 3D template headlessly: real behaviors, real physics, synthetic input. */
import { Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import Collectible from '../templates/starter-3d/behaviors/Collectible'
import FollowCamera from '../templates/starter-3d/behaviors/FollowCamera'
import PlayerController from '../templates/starter-3d/behaviors/PlayerController'
import ScoreDisplay from '../templates/starter-3d/behaviors/ScoreDisplay'
import { buildRegistry } from './behaviors'
import { createTestGame, type TestGame } from './testing'
import scene from '../templates/starter-3d/scenes/main.scene.json'

const modules = [
  { path: 'behaviors/Collectible.ts', exports: { default: Collectible } },
  { path: 'behaviors/FollowCamera.ts', exports: { default: FollowCamera } },
  { path: 'behaviors/PlayerController.ts', exports: { default: PlayerController } },
  { path: 'behaviors/ScoreDisplay.ts', exports: { default: ScoreDisplay } },
]

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

describe('Starter 3D template', () => {
  it('has valid behavior metadata with labels and descriptions on every parameter', () => {
    const registry = buildRegistry(modules)
    expect(registry.problems).toEqual([])
    expect(registry.infos.map((i) => i.name).sort()).toEqual(['Collectible', 'FollowCamera', 'PlayerController', 'ScoreDisplay'])
    for (const info of registry.infos) {
      expect(info.description.length).toBeGreaterThan(10)
      for (const [key, spec] of Object.entries(info.params)) {
        expect(spec.label, `${info.name}.${key} label`).toBeTruthy()
        if (spec.type === 'number') {
          expect(spec.min, `${info.name}.${key} min`).toBeDefined()
          expect(spec.max, `${info.name}.${key} max`).toBeDefined()
        }
      }
    }
  })

  it('runs, lets the player walk into a ring, and counts it on the HUD', async () => {
    t = await createTestGame(scene, modules)
    expect(t.errors).toEqual([])
    const hud = t.ui.find((element) => element.textContent.startsWith('Rings'))!
    expect(hud.textContent).toBe('Rings: 0 / 5')
    const player = t.world.getEntity('player')!
    t.step(30) // settle onto the ground
    expect(player.position.y).toBeCloseTo(0.8, 1)

    // Hold "move" forward: the camera looks down -Z, so the player runs toward ring-1 at z = -3.5.
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }])
    t.step(100)
    t.input.applySynthetic([{ kind: 'release-all' }])
    expect(player.position.z).toBeLessThan(-3)
    expect(t.world.getEntity('ring-1')).toBeNull()
    expect(hud.textContent).toBe('Rings: 1 / 5')

    // Jump.
    t.step(20)
    const ground = player.position.y
    t.input.applySynthetic([{ kind: 'action', id: 'jump', value: true }])
    t.step(15)
    t.input.applySynthetic([{ kind: 'action', id: 'jump', value: false }])
    expect(player.position.y).toBeGreaterThan(ground + 0.8)
    t.step(90)
    expect(player.position.y).toBeCloseTo(ground, 1)

    // The camera follows behind the player.
    const camera = t.world.getEntity('main-camera')!
    expect(camera.position.z).toBeGreaterThan(player.position.z + 2)
    expect(t.errors).toEqual([])
    expect(t.warnings).toEqual([])
  })

  it('runs smoothly on flat ground: the same distance every physics step', async () => {
    t = await createTestGame(scene, modules)
    const player = t.world.getEntity('player')!
    t.step(30)
    // Run sideways (+X) across the open ground, away from rings and props.
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [1, 0] }])
    t.step(2)
    const steps: number[] = []
    for (let i = 0; i < 90; i++) {
      const before = player.position.clone()
      t.step(1)
      steps.push(Math.hypot(player.position.x - before.x, player.position.z - before.z))
    }
    const expected = 5 / 60 // default run speed, 60 steps per second
    for (const [i, step] of steps.entries()) expect(step, `step ${i}`).toBeCloseTo(expected, 3)
    expect(t.errors).toEqual([])
  })

  it('runs up the ramp onto the platform and falls off its far edge', async () => {
    t = await createTestGame(scene, modules)
    const player = t.world.getEntity('player')!
    player.position.set(0.5, 0.9, -6) // at the ramp's low end
    t.step(10)
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [1, 0] }])
    let highest = 0
    let onPlatform = false
    for (let i = 0; i < 150; i++) {
      t.step(1)
      highest = Math.max(highest, player.position.y)
      if (player.position.x > 5 && player.position.x < 7.5 && player.position.y > 1.7) onPlatform = true
    }
    t.input.applySynthetic([{ kind: 'release-all' }])
    expect(onPlatform).toBe(true) // stood on the 1 m platform on the way
    expect(player.position.x).toBeGreaterThan(8.5) // ran off the far side
    t.step(60)
    expect(player.position.y).toBeCloseTo(0.8, 1) // and landed on the ground
    expect(highest).toBeLessThan(2.2) // never launched off the ramp's top
    expect(t.errors).toEqual([])
  })

  it('plays with the default keyboard bindings and shows prompts for the device in use', async () => {
    t = await createTestGame(scene, modules)
    const player = t.world.getEntity('player')!
    t.step(30)
    const help = t.ui.find((element) => element.textContent.includes('to move'))!
    expect(help.textContent).toBe('WASD to move · Space to jump · hold Left Shift to sprint')
    const startZ = player.position.z
    t.input.setReal('KeyW', true)
    t.step(60)
    t.input.setReal('KeyW', false)
    expect(startZ - player.position.z).toBeGreaterThan(3) // about 5 m/s for a second

    // Picking up a PlayStation controller switches the prompts.
    const pad = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }
    pad.buttons[0] = { pressed: true, value: 1 }
    t.input.updateGamepads([pad])
    t.step(1)
    expect(help.textContent).toBe('Left stick to move · Cross to jump · hold L3 to sprint')
    expect(t.errors).toEqual([])
  })

  it('walks up the ramp onto the platform and pushes boxes', async () => {
    // Without behaviors: this test drives the character directly.
    t = await createTestGame(scene, [])
    const player = t.world.getEntity('player')!
    const character = t.physics.addCharacter(player)
    // Teleport next to the ramp's low end and walk up it toward +X.
    player.position.set(0.5, 0.9, -6)
    const v = new Vector3()
    for (let i = 0; i < 100; i++) {
      v.set(4, character.grounded ? -1 : -10, 0)
      character.move(v, 1 / 60)
      t.step(1)
    }
    expect(player.position.x).toBeGreaterThan(4.5)
    expect(player.position.y).toBeGreaterThan(1.7) // standing on the 1 m platform

    // Push the blue cube.
    const cube = t.world.getEntity('cube')!
    const start = cube.position.clone()
    player.position.set(start.x - 1.5, 0.9, start.z)
    for (let i = 0; i < 90; i++) {
      v.set(3, character.grounded ? -1 : -10, 0)
      character.move(v, 1 / 60)
      t.step(1)
    }
    expect(cube.position.x - start.x).toBeGreaterThan(0.5)
  })
})
