/**
 * The engine's third-person camera starts behind the character it follows,
 * whichever way the character faces, and finds the character by itself when
 * "Follow" is empty.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createTestGame, type TestGame } from './testing'

function scene(facingDegrees: number, follow: string | null) {
  return {
    format: 'foliage.scene',
    version: 1,
    name: 'Test',
    mode: '3d',
    entities: [
      // Placed off to the side (+X): the camera must still start behind the character.
      { id: 'cam', name: 'Camera', transform: { position: [8, 3, 0] }, components: { camera: {}, behaviors: { ThirdPersonCamera: follow ? { target: follow } : {} } } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [100, 1, 100] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
      {
        id: 'player',
        name: 'Player',
        transform: { position: [0, 1, 0], rotation: [0, facingDegrees, 0] },
        components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } },
      },
    ],
  }
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

/** Unit vector from the player to the camera, on the ground plane. */
async function cameraSide(facingDegrees: number, follow: string | null): Promise<Vector3> {
  t = await createTestGame(scene(facingDegrees, follow))
  t.step(30)
  const cam = t.world.getEntity('cam')!.getWorldPosition(new Vector3())
  const player = t.world.getEntity('player')!.getWorldPosition(new Vector3())
  const d = cam.sub(player)
  d.y = 0
  return d.normalize()
}

describe('ThirdPersonCamera', () => {
  it('starts behind a character facing the default way (-Z)', async () => {
    const side = await cameraSide(0, 'player')
    expect(side.z).toBeGreaterThan(0.95)
  })

  it('starts behind a character turned to face +X, not where the camera was placed', async () => {
    const side = await cameraSide(-90, 'player')
    // Turned -90°, forward is +X, so behind is -X, the opposite side from where the camera was placed.
    expect(side.x).toBeLessThan(-0.95)
  })

  it('follows the player character by itself when Follow is empty', async () => {
    const side = await cameraSide(180, null)
    // Facing +Z, behind is -Z.
    expect(side.z).toBeLessThan(-0.95)
  })
})
