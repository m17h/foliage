/**
 * Splat worlds in Play: collision built from synthetic captures, loaded into
 * real physics, walked on by the engine's characters.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createTestGame, type TestGame } from '../testing'
import { room, stairs } from '@shared/splat/collision/synthetic'
import { makeCollisionFiles } from '@shared/splat/collision/make'
import { CollisionSettingsSchema, serializeCollisionFile } from '@shared/splat/collision/format'
import { splatFixMatrix } from '@shared/splat/component'
import { splatRaycast, splatWorldsOf } from './world'

const enc = (text: string) => new TextEncoder().encode(text)

function collisionFiles(name: string, cloud: Parameters<typeof makeCollisionFiles>[0], fix = splatFixMatrix({})): Map<string, Uint8Array> {
  const made = makeCollisionFiles(cloud, { fix, settings: CollisionSettingsSchema.parse({}), editsKey: 'none', binName: `${name}.collision.bin` })
  return new Map([
    [`assets/${name}.collision.json`, enc(serializeCollisionFile(made.json))],
    [`assets/${name}.collision.bin`, made.bin],
  ])
}

const roomFiles = collisionFiles('room', room({ spacing: 0.05 }).cloud)
const stairFiles = collisionFiles('stairs', stairs().cloud)
const hallFiles = collisionFiles('hall', room({ spacing: 0.06, partition: true, table: false }).cloud)

function scene(file: string, player: [number, number, number], extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    version: 1,
    name: 'Splat',
    mode: '3d',
    entities: [
      { id: 'splat', name: 'Room', transform: { position: [0, 0, 0] }, components: { splat: { file } } },
      { id: 'cam', name: 'Camera', transform: { position: [player[0], 2, player[2] + 4] }, components: { camera: {}, behaviors: { ThirdPersonCamera: {} } } },
      {
        id: 'player',
        name: 'Hero',
        transform: { position: player },
        components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.8, 0.6] }, tags: ['player'], behaviors: { ThirdPersonCharacter: {} } },
      },
      ...extra,
    ],
  }
}

const games: TestGame[] = []
afterAll(() => {
  for (const g of games) g.dispose()
})

async function start(file: string, files: Map<string, Uint8Array>, player: [number, number, number], extra: unknown[] = []): Promise<TestGame> {
  const t = await createTestGame(scene(file, player, extra), [], { files })
  games.push(t)
  // The collision loads asynchronously (already cached by preload): let it attach.
  await new Promise((r) => setTimeout(r, 0))
  return t
}

const hold = (t: TestGame, move: [number, number]) => (t.game.input as unknown as { applySynthetic(a: unknown[]): void }).applySynthetic([{ kind: 'action', id: 'move', value: move }])

describe('splat worlds in Play', () => {
  it('stands on the floor of a captured room and is stopped by its walls', async () => {
    const t = await start('assets/room.ply', roomFiles, [-2, 1.2, 1])
    expect([...splatWorldsOf(t.physics)][0]!.counts().colliders).toBeGreaterThan(0)
    t.step(60)
    const p = t.game.findByName('Hero')!
    const at = p.getWorldPosition(new Vector3())
    // A 1.8 m capsule's centre: standing on the floor at y = 0.
    expect(at.y).toBeGreaterThan(0.85)
    expect(at.y).toBeLessThan(1.0)
    // Walk toward the far wall (forward is away from the camera: -Z) for 4 s.
    hold(t, [0, 1])
    t.step(240)
    p.getWorldPosition(at)
    expect(at.z).toBeGreaterThan(-2.5)
    expect(at.z).toBeLessThan(-1.8)
    expect(at.y).toBeLessThan(1.0)
    // The camera stayed in the room.
    const cam = t.game.findByName('Camera')!.getWorldPosition(new Vector3())
    expect(Math.abs(cam.x)).toBeLessThan(3)
    expect(Math.abs(cam.z)).toBeLessThan(2.5)
    expect(cam.y).toBeLessThan(2.6)
  })

  it('climbs stairs to the landing', async () => {
    const t = await start('assets/stairs.ply', stairFiles, [-2, 1.2, 0])
    t.step(30)
    // Walk right (+X), up the flight.
    hold(t, [1, 0])
    t.step(70)
    const at = t.game.findByName('Hero')!.getWorldPosition(new Vector3())
    expect(at.x).toBeGreaterThan(-0.5 + 8 * 0.3)
    expect(at.x).toBeLessThan(4.6)
    expect(Math.abs(at.y - 0.92 - 8 * 0.17)).toBeLessThan(0.12)
  })

  it('an enemy finds its way around the table to the player', async () => {
    const enemy = {
      id: 'enemy',
      name: 'Enemy',
      transform: { position: [0, 1.2, -1.5] },
      components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.8, 0.6] }, behaviors: { Enemy: { sight: 20, attack: 'none' } } },
    }
    const t = await start('assets/room.ply', roomFiles, [0, 1.2, 1.5], [enemy])
    t.step(360)
    const e = t.game.findByName('Enemy')!.getWorldPosition(new Vector3())
    const p = t.game.findByName('Hero')!.getWorldPosition(new Vector3())
    expect(Math.hypot(e.x - p.x, e.z - p.z)).toBeLessThan(1.6)
    expect(e.y).toBeLessThan(1.0)
  })

  it('an enemy walks around a wall through its doorway', async () => {
    const enemy = {
      id: 'enemy',
      name: 'Enemy',
      transform: { position: [2, 1.2, -1.5] },
      components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.8, 0.6] }, behaviors: { Enemy: { sight: 30, hearing: 30, attack: 'none' } } },
    }
    const t = await start('assets/hall.ply', hallFiles, [-2, 1.2, -1.5], [enemy])
    t.step(2)
    // It cannot see through the wall: tell it to go after the player.
    t.game.findByName('Enemy')!.get('Enemy')!.provoke()
    let best = Infinity
    for (let i = 0; i < 12; i++) {
      t.step(60)
      const e = t.game.findByName('Enemy')!.getWorldPosition(new Vector3())
      const p = t.game.findByName('Hero')!.getWorldPosition(new Vector3())
      best = Math.min(best, Math.hypot(e.x - p.x, e.z - p.z))
    }
    expect(best).toBeLessThan(1.6)
  })

  it('a collision rebuilt while playing reaches the running game', async () => {
    const files = new Map(roomFiles)
    const t = await start('assets/room.ply', files, [-2, 1.2, 1])
    t.step(1)
    const down = () => t.physics.raycast(new Vector3(2.5, 2, 0), new Vector3(0, -1, 0), 4)?.point.y ?? null
    expect(Math.abs(down()!)).toBeLessThan(0.05)
    // The stairs' collision written over the room's (as a rebuild does), then the file-changed message.
    for (const [k, v] of stairFiles) files.set(k.replace('stairs', 'room'), v)
    for (const [k, v] of stairFiles) files.set(k, v)
    t.world.splatFileChanged('assets/room.collision.json')
    const w = [...splatWorldsOf(t.physics)][0]!
    let reloaded = false
    w.onChange(() => (reloaded = true))
    for (let i = 0; i < 50 && !reloaded; i++) await new Promise((r) => setTimeout(r, 10))
    expect(reloaded).toBe(true)
    t.step(1)
    // Over the stairs' landing now (1.36 m up).
    expect(Math.abs(down()! - 8 * 0.17)).toBeLessThan(0.05)
  })

  it('rays and ground queries hit the splat (physics after a step)', async () => {
    const t = await start('assets/room.ply', roomFiles, [-2, 1.2, 1])
    t.step(1)
    const hit = splatRaycast(t.physics, new Vector3(1.5, 2, 1.5), new Vector3(0, -1, 0), 5)!
    expect(Math.abs(hit.point.y)).toBeLessThan(0.03)
    const phys = t.physics.raycast(new Vector3(1.5, 2, 1.5), new Vector3(0, -1, 0), 5)!
    expect(phys.entity.name).toBe('Room')
    expect(Math.abs(phys.point.y)).toBeLessThan(0.03)
  })
})
