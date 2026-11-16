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

  it('looks from the usual angle when the character was moved far from the camera', async () => {
    const doc = scene(0, 'player')
    doc.entities[0]!.transform.position = [0, 40, 30]
    t = await createTestGame(doc)
    t.step(30)
    const cam = t.world.getEntity('cam')!.getWorldPosition(new Vector3())
    const player = t.world.getEntity('player')!.getWorldPosition(new Vector3())
    const d = cam.sub(player)
    // About 17° above the character, not looking straight down from where the camera was left.
    expect(Math.atan2(d.y - 1.5, Math.hypot(d.x, d.z))).toBeLessThan(0.45)
  })

  it('a teleport or respawn puts the camera straight back behind the character, not inside it', async () => {
    t = await createTestGame(scene(0, 'player'))
    // A wall between where the character was and where it goes: a gliding camera would hit it and close in.
    t.world.spawn({ name: 'Wall', components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } }, { position: [0, 2, -20], scale: [30, 4, 1] })
    t.step(30)
    const player = t.world.getEntity('player')!
    player.position.set(0, 1, -40)
    player.rotation.set(0, -Math.PI / 2, 0) // now facing +X: behind is -X
    t.step(2)
    const cam = t.world.getEntity('cam')!.getWorldPosition(new Vector3())
    const at = player.getWorldPosition(new Vector3())
    expect(cam.distanceTo(at)).toBeGreaterThan(4)
    const d = cam.sub(at)
    d.y = 0
    expect(d.normalize().x).toBeLessThan(-0.95)
  })
})

describe('ThirdPersonCamera and terrain trees', () => {
  async function forest(withPine: boolean) {
    const { TerrainData } = await import('@shared/terrain/data')
    const { serializeTerrainDoc, TerrainDocSchema } = await import('@shared/terrain/format')
    const { allTiles } = await import('@shared/terrain/tiles')
    const doc = TerrainDocSchema.parse({ size: 64, resolution: 64, scatter: [{ id: 'pine', name: 'Pine', source: 'pine', collider: true }] })
    const data = TerrainData.forDoc(doc)
    // A pine right where the camera would stand (its trunk is beside that spot, its crown around it).
    if (withPine) data.addObject({ type: 'pine', x: 0.8, z: 4.2, rot: 0, scale: 1 })
    const files = new Map<string, Uint8Array>()
    files.set('terrains/t.terrain.json', new TextEncoder().encode(serializeTerrainDoc(doc)))
    for (const w of allTiles('terrains/t.terrain.json', doc, data)) if (w.bytes) files.set(w.path, w.bytes)
    t = await createTestGame({
      format: 'foliage.scene', version: 1, name: 'Forest', mode: '3d',
      entities: [
        { id: 'land', name: 'Land', components: { terrain: { file: 'terrains/t.terrain.json' } } },
        // Placed level with the feet: it starts at the usual angle, not looking at the feet.
        { id: 'cam', name: 'Camera', transform: { position: [0, 0.2, 6] }, components: { camera: {}, behaviors: { ThirdPersonCamera: { target: 'player' } } } },
        { id: 'player', name: 'Player', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } } },
      ],
    }, [], { files })
    t.step(60)
    const cam = t.world.getEntity('cam')!.getWorldPosition(new Vector3())
    const player = t.world.getEntity('player')!.getWorldPosition(new Vector3())
    return { cam, player }
  }

  it('never ends inside a tree crown, and looks from above the feet', async () => {
    const open = await forest(false)
    expect(open.cam.y - open.player.y).toBeGreaterThan(1.5)
    t!.dispose()
    t = null
    const { cam, player } = await forest(true)
    // Still behind the character, outside the pine's crown (1.5 m to 9 m up, 3.3 m wide at the bottom, 0.5 m at the top).
    expect(cam.z).toBeGreaterThan(player.z)
    const h = cam.y
    const r = h < 1.5 || h > 9 ? 0 : 3.3 + ((0.5 - 3.3) * (h - 1.5)) / (9 - 1.5)
    expect(Math.hypot(cam.x - 0.8, cam.z - 4.2)).toBeGreaterThan(r)
    // It swings around (or over, or under) the crown rather than closing in on the character.
    expect(cam.distanceTo(player)).toBeGreaterThan(open.cam.distanceTo(open.player) - 0.5)
  })
})
