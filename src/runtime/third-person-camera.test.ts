/**
 * The third-person camera never looks from inside a wall or a drawn object, and
 * the character is never out of sight for long (blind quality review round 2,
 * 2026-11-18: the camera buried itself in arena walls, sat inside a pine crown
 * for 16 s, stayed half inside a house wall, and lost the hero at a cliff
 * corner after the player turned it). Each scene below is watched frame by
 * frame with CameraWatch (testing-camera.ts).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DoubleSide, MeshStandardMaterial, Vector3 } from 'three'
import { createTestGame, type TestGame } from './testing'
import { CameraWatch } from './testing-camera'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

type Spec = Record<string, unknown>
const box = (id: string, position: number[], scale: number[], solid = true): Spec => ({
  id,
  name: id,
  transform: { position, scale },
  components: { mesh: { shape: 'box' }, ...(solid ? { body: { kind: 'static' }, collider: {} } : {}) },
})
const ball = (id: string, position: number[], scale: number[]): Spec => ({ id, name: id, transform: { position, scale }, components: { mesh: { shape: 'sphere' } } })

async function scene(entities: Spec[], camera: Spec = {}, player: number[] = [0, 0, 0], yaw = 0) {
  t = await createTestGame({
    format: 'foliage.scene',
    version: 1,
    name: 'Camera',
    mode: '3d',
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 3, 8] }, components: { camera: {}, behaviors: { ThirdPersonCamera: camera } } },
      box('ground', [0, -0.5, 0], [200, 1, 200]),
      ...entities,
      {
        id: 'player',
        name: 'Player',
        transform: { position: player, rotation: [0, yaw, 0] },
        components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } },
      },
    ],
  })
  const cam = t.world.getEntity('cam')!
  const hero = t.world.getEntity('player')!
  return { t, cam, hero, watch: new CameraWatch(t, cam, hero) }
}

/** Runs frames with the stick held and the camera turned `look` pixels per frame, sampling each. */
function run(game: TestGame, watch: CameraWatch, frames: number, move: [number, number] = [0, 0], look = 0) {
  game.input.applySynthetic([{ kind: 'action', id: 'move', value: move }])
  for (let i = 0; i < frames; i++) {
    if (look) game.input.applySynthetic([{ kind: 'look', dx: look, dy: 0 }])
    game.step(1)
    watch.sample()
  }
  game.input.applySynthetic([{ kind: 'release-all' }])
}

describe('ThirdPersonCamera keeps out of walls', () => {
  it('a character backed into a corner, the camera turned round into the walls: never inside them, the character in view', async () => {
    const { t, watch } = await scene([box('north', [0, 1.5, -6.5], [14, 3, 1]), box('east', [6.5, 1.5, 0], [1, 3, 14]), box('south', [0, 2.25, 6.75], [14, 4.5, 1.5])])
    t.step(20)
    // Into the south-east corner, then turn the camera all the way round twice against the walls.
    run(t, watch, 150, [0.7, -0.7])
    run(t, watch, 240, [0, 0], 14)
    run(t, watch, 120, [1, 0])
    const report = watch.report()
    expect(report.inSolid).toBe(0)
    expect(report.inDrawn).toBe(0)
    expect(report.longestHidden).toBeLessThanOrEqual(0.4)
  })

  it('a thin wall right behind the character never lets the camera through (the eye leans on it)', async () => {
    const { t, cam, hero, watch } = await scene([box('thin', [0, 1.5, 0.5], [12, 3, 0.08])])
    t.step(20)
    run(t, watch, 90, [0, -1]) // back into the wall
    run(t, watch, 200, [0, 0], 9)
    const report = watch.report()
    expect(report.inSolid).toBe(0)
    expect(report.inDrawn).toBe(0)
    // On the character's side of the wall.
    expect(cam.getWorldPosition(new Vector3()).z).toBeLessThan(0.5)
    expect(hero.getWorldPosition(new Vector3()).z).toBeLessThan(0.5)
    expect(report.longestHidden).toBeLessThanOrEqual(0.4)
  })

  it('a narrow corridor with a low ceiling: never inside, never losing the character for long', async () => {
    const { t, watch } = await scene(
      [box('west', [-0.85, 1.5, -6], [0.5, 3, 20]), box('east', [0.85, 1.5, -6], [0.5, 3, 20]), box('ceiling', [0, 2.35, -6], [2.2, 0.3, 6])],
      {},
      [0, 0, 2],
    )
    t.step(20)
    run(t, watch, 300, [0, 1])
    run(t, watch, 120, [0, 0], 12)
    run(t, watch, 200, [0, -1])
    const report = watch.report()
    expect(report.inSolid).toBe(0)
    expect(report.longestHidden).toBeLessThanOrEqual(0.4)
  })
})

describe('ThirdPersonCamera and drawn things in the way', () => {
  it('a crown (drawn only) around the character fades instead of pulling the camera inside it', async () => {
    // A leafy crown with no collision on a solid trunk, the character standing under it, its head inside.
    const { t, cam, hero, watch } = await scene([box('trunk', [0.9, 1.5, 0.4], [0.4, 3, 0.4]), ball('crown', [0.6, 2, 0.6], [4, 3.2, 4])])
    const crown = t.world.getEntity('crown')!
    ;(crown.mesh!.material as MeshStandardMaterial).side = DoubleSide
    t.step(30)
    run(t, watch, 60)
    const report = watch.report()
    // Out at its distance, not stuck in the leaves, and the crown see-through while it is in the way.
    expect(cam.getWorldPosition(new Vector3()).distanceTo(hero.getWorldPosition(new Vector3()))).toBeGreaterThan(3.5)
    expect(crown.mesh!.material.opacity).toBeLessThan(0.5)
    expect(report.inDrawn).toBe(0)
    expect(report.longestHidden).toBeLessThanOrEqual(0.3)
  })

  it('a bush between the camera and the character fades, and comes back solid (its own material) once out of the way', async () => {
    const { t, watch } = await scene([ball('bush', [0, 1.5, 2.8], [1.8, 1.8, 1.8]), ball('other bush', [20, 0.8, 0], [1.6, 1.6, 1.6])])
    const bush = t.world.getEntity('bush')!
    const original = bush.mesh!.material
    t.step(40)
    expect(bush.mesh!.material.opacity).toBeLessThan(0.5)
    expect(watch.sample().hidden).toBeNull()
    // Others with the same look stay solid: the fade works on a copy.
    expect(original.opacity).toBe(1)
    expect(original.transparent).toBe(false)
    run(t, watch, 120, [0, 1])
    expect(bush.mesh!.material).toBe(original)
  })

  it('a solid house stays solid: the camera comes in front of it', async () => {
    const { t, cam, hero } = await scene([box('house', [0, 2, 4.5], [8, 4, 3])])
    const house = t.world.getEntity('house')!
    t.step(40)
    expect(cam.getWorldPosition(new Vector3()).z).toBeLessThan(3)
    expect(house.mesh!.material.opacity).toBe(1)
    expect(hero.getWorldPosition(new Vector3()).distanceTo(cam.getWorldPosition(new Vector3()))).toBeGreaterThan(1.2)
  })

  it('with "Fade what is in the way" off, a bush pulls the camera in front of it as before', async () => {
    const { t, cam, hero } = await scene([ball('bush', [0, 1.6, 3], [2, 2, 2])], { fadeBlockers: false })
    const bush = t.world.getEntity('bush')!
    t.step(40)
    expect(bush.mesh!.material.opacity).toBe(1)
    expect(cam.getWorldPosition(new Vector3()).distanceTo(hero.getWorldPosition(new Vector3()))).toBeLessThan(3.5)
  })
})

describe('ThirdPersonCamera in the open', () => {
  it('runs, turns and circles with no zooming in and out', async () => {
    const { t, watch } = await scene([])
    t.step(20)
    run(t, watch, 180, [0, 1])
    run(t, watch, 300, [0, 1], 4)
    run(t, watch, 120, [1, 1])
    const report = watch.report()
    expect(report.hidden).toBe(0)
    expect(report.zoomReversals).toBeLessThanOrEqual(2)
    expect(report.meanDistanceChange).toBeLessThan(0.01)
  })
})
