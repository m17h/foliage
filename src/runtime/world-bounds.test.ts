/**
 * 3D world bounds and the third-person camera (blind quality review, 2026-11-17, Q1 and Q2):
 *
 * - a 3D character that walks or jumps off the world (nothing below) comes back at the
 *   checkpoint or its start, and one that drops onto real ground far below does not;
 *   enemies that fall off come back home; "Respawn after a fall of" 0 turns it off;
 * - the camera keeps out of walls and of things that are only drawn (roofs, props, walls
 *   without collision), never ends inside the hero (it rises, and the hero fades), keeps its
 *   pitch within limits, starts where the view is clear, and ignores pointer-lock jolts;
 * - the placement lint says when the player can leave the playable area (over a low wall,
 *   through a corner gap, off an open edge) and names walls without collision.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Box3, Mesh, Vector3, type Material } from 'three'
import { createTestGame, type TestGame } from './testing'
import { setCheckpoint } from './gameplay'
import { placementReport } from './placement'
import { InputState } from './input'
import { validateScene } from '@shared/scene'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

type Ent = { id: string; name: string; transform?: { position?: number[]; rotation?: number[]; scale?: number[] }; components: Record<string, unknown>; parent?: string }

const doc = (entities: Ent[]) => ({ format: 'foliage.scene', version: 1, name: 'Test', mode: '3d', entities })
const camera = (params: Record<string, unknown> = {}, at: number[] = [0, 3, 8]): Ent => ({ id: 'cam', name: 'Camera', transform: { position: at }, components: { camera: {}, behaviors: { ThirdPersonCamera: params } } })
const ground = (size = 20, y = 0, id = 'ground'): Ent => ({ id, name: 'Ground', transform: { position: [0, y - 0.5, 0], scale: [size, 1, size] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } })
const hero = (at: number[] = [0, 0.5, 0], params: Record<string, unknown> = {}, behavior = 'ThirdPersonCharacter', rotation = [0, 0, 0]): Ent => ({
  id: 'player', name: 'Player', transform: { position: at, rotation },
  components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { [behavior]: params }, tags: ['player'] },
})
/** A box: solid (static body and collider) or only drawn. */
const box = (id: string, at: number[], scale: number[], solid: boolean, name = id): Ent => ({
  id, name, transform: { position: at, scale },
  components: solid ? { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } : { mesh: { shape: 'box' } },
})

const pos = (id: string) => t!.world.getEntity(id)!.getWorldPosition(new Vector3())
const hold = (move: [number, number], frames: number, extra: Record<string, boolean> = {}) => {
  for (let i = 0; i < frames; i++) {
    t!.input.applySynthetic([{ kind: 'action', id: 'move', value: move }, ...Object.entries(extra).map(([id, value]) => ({ kind: 'action' as const, id, value }))])
    t!.step(1)
  }
  t!.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 0] }, ...Object.keys(extra).map((id) => ({ kind: 'action' as const, id, value: false }))])
}

describe('3D characters come back after falling off the world', () => {
  it('a third-person hero that runs off the edge comes back where it started, and says so', async () => {
    t = await createTestGame(doc([camera(), ground(10), hero([0, 0.5, 0])]))
    t.step(10)
    let respawned = 0
    t.events.on('player-respawned', () => respawned++)
    let lowest = Infinity
    // North (-Z) for 4 s: off the 10 m ground after about 1 s, then falling.
    for (let i = 0; i < 240; i++) {
      hold([0, 1], 1)
      lowest = Math.min(lowest, pos('player').y)
      if (respawned) break
    }
    expect(respawned).toBe(1)
    // It fell a few meters (8 below its last ground), not thousands.
    expect(lowest).toBeGreaterThan(-12)
    t.step(30)
    const at = pos('player')
    expect(Math.hypot(at.x, at.z)).toBeLessThan(0.5)
    expect(at.y).toBeGreaterThan(0)
    expect(t.errors).toEqual([])
  })

  it('comes back at the checkpoint when one was reached', async () => {
    t = await createTestGame(doc([camera(), ground(10), hero([0, 0.5, 0])]))
    t.step(10)
    setCheckpoint(t.game, new Vector3(3, 0.5, 3))
    let respawned = 0
    t.events.on('player-respawned', () => respawned++)
    for (let i = 0; i < 240 && !respawned; i++) hold([0, 1], 1)
    expect(respawned).toBe(1)
    t.step(30)
    const at = pos('player')
    expect(Math.hypot(at.x - 3, at.z - 3)).toBeLessThan(0.5)
  })

  it('a long drop onto real ground below is not a fall out of the world', async () => {
    // A ledge high above a wide floor: it walks off and lands 30 m down.
    t = await createTestGame(doc([camera(), ground(6, 30, 'ledge'), ground(80, 0, 'floor'), hero([0, 30.5, 0])]))
    t.step(10)
    let respawned = 0
    t.events.on('player-respawned', () => respawned++)
    hold([0, 1], 60)
    t.step(180)
    expect(respawned).toBe(0)
    expect(pos('player').y).toBeLessThan(1)
    expect(pos('player').y).toBeGreaterThan(0)
  })

  it('"Respawn after a fall of" 0 lets it fall', async () => {
    t = await createTestGame(doc([camera(), ground(10), hero([0, 0.5, 0], { fallRespawn: 0 })]))
    t.step(10)
    hold([0, 1], 240)
    expect(pos('player').y).toBeLessThan(-30)
  })

  it('a first-person character comes back too', async () => {
    t = await createTestGame(doc([camera(), ground(10), hero([0, 0.5, 0], {}, 'FirstPersonCharacter')]))
    t.step(10)
    let respawned = 0
    t.events.on('player-respawned', () => respawned++)
    for (let i = 0; i < 240 && !respawned; i++) hold([0, 1], 1)
    expect(respawned).toBe(1)
    expect(t.errors).toEqual([])
  })

  it('an enemy pushed off the edge comes back home', async () => {
    t = await createTestGame(doc([
      camera(), ground(10), hero([0, 0.5, 4]),
      { id: 'enemy', name: 'Enemy', transform: { position: [0, 0.5, -3] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Enemy: { does: 'guard', sight: 0.1, hearing: 0 }, Health: {} } } },
    ]))
    t.step(10)
    // Knocked out over the void.
    t.world.getEntity('enemy')!.body!.teleport(new Vector3(0, 0.5, -9))
    let lowest = Infinity
    for (let i = 0; i < 240; i++) {
      t.step(1)
      lowest = Math.min(lowest, pos('enemy').y)
    }
    expect(lowest).toBeGreaterThan(-12)
    const at = pos('enemy')
    expect(Math.hypot(at.x, at.z + 3)).toBeLessThan(0.6)
    expect(at.y).toBeGreaterThan(0)
  })
})

/** The camera's world position, and whether it is inside a box entity. */
const camAt = () => pos('cam')
const inside = (id: string, point: Vector3, margin = 0.05) => new Box3().setFromObject(t!.world.getEntity(id)!.object3D).expandByScalar(margin).containsPoint(point)
const opacityOf = (id: string): number => {
  const mesh = t!.world.getEntity(id)!.mesh as Mesh
  const m = mesh.material as Material
  return m.visible === false ? 0 : m.opacity
}

describe('the third-person camera keeps clear of what is in the way', () => {
  it('stays in front of a wall that is only drawn (no collision), as it does for a solid one', async () => {
    for (const solid of [true, false]) {
      // The hero faces -Z, so the camera sits behind it on +Z; the wall is 2.5 m behind.
      t = await createTestGame(doc([camera(), ground(40), hero([0, 0.5, 0]), box('wall', [0, 2, 2.5], [10, 4, 0.4], solid)]))
      t.step(30)
      const cam = camAt()
      expect(cam.z, `solid ${solid}`).toBeLessThan(2.3)
      expect(inside('wall', cam), `solid ${solid}`).toBe(false)
      t.dispose()
      t = null
    }
  })

  it('keeps out of a roof or an awning above and behind the hero', async () => {
    // A slab (a roof without collision) 3 m up, reaching from just behind the hero to 6 m back.
    t = await createTestGame(doc([camera(), ground(40), hero([0, 0.5, 0]), box('roof', [0, 3, 3.5], [6, 0.3, 6], false)]))
    t.step(30)
    expect(inside('roof', camAt(), 0.15)).toBe(false)
    // Still a view of the hero, not one from inside its head.
    expect(camAt().distanceTo(pos('player'))).toBeGreaterThan(1)
  })

  it('a wall a little behind the hero: it rises to look over the shoulder instead of closing in at head height', async () => {
    // The view starts clear; then the hero backs up to a wall (the wall comes to it: same thing).
    t = await createTestGame(doc([camera(), ground(40), hero([0, 0.5, 0]), box('wall', [0, 2, 30], [10, 4, 0.4], true)]))
    t.step(30)
    t.world.getEntity('wall')!.body!.teleport(new Vector3(0, 2, 1.5))
    t.step(60)
    const cam = camAt()
    const eye = pos('player').add(new Vector3(0, 1.5, 0))
    expect(inside('wall', cam)).toBe(false)
    // Over the shoulder (well above the eyes), still at least a meter back: a real view of the hero.
    expect(cam.y - eye.y).toBeGreaterThan(0.6)
    expect(cam.distanceTo(eye)).toBeGreaterThan(1)
    expect(opacityOf('player')).toBe(1)
  })

  it('right against a wall, the hero fades instead of filling the view, and comes back when there is room', async () => {
    // Without rising or swinging round (those keep the hero in view: third-person-camera.test.ts), so it has to come close.
    t = await createTestGame(doc([camera({ rise: false }), ground(40), hero([0, 0.5, 0]), box('wall', [0, 2, 30], [10, 4, 0.4], true)]))
    t.step(30)
    t.world.getEntity('wall')!.body!.teleport(new Vector3(0, 2, 0.9))
    t.step(60)
    expect(inside('wall', camAt())).toBe(false)
    expect(opacityOf('player')).toBeLessThan(0.5)
    t.world.getEntity('wall')!.body!.teleport(new Vector3(0, 2, 30))
    t.step(120)
    expect(opacityOf('player')).toBe(1)
    expect(camAt().distanceTo(pos('player'))).toBeGreaterThan(4)
  })

  it('a faded model hero hit in the meantime (its flash tints the model) is solid again afterwards', async () => {
    t = await createTestGame(doc([camera(), ground(40), { id: 'player', name: 'Player', transform: { position: [0, 0, 0] }, components: { model: { file: 'builtin:hero', anchor: 'bottom' }, body: { kind: 'kinematic' }, collider: { shape: 'auto' }, behaviors: { ThirdPersonCharacter: {} } } }]))
    t.step(5)
    const model = t.world.getEntity('player')!.model!
    const looks = () => {
      const out: { transparent: boolean; opacity: number; visible: boolean }[] = []
      model.object!.traverse((o) => {
        const m = (o as Mesh).material as Material | undefined
        if ((o as Mesh).isMesh && m && !Array.isArray(m)) out.push({ transparent: m.transparent, opacity: m.opacity, visible: m.visible })
      })
      return out
    }
    const solid = looks()
    expect(solid.length).toBeGreaterThan(0)
    model.opacity = 0.3
    expect(looks().every((m) => m.transparent && m.opacity < 0.5)).toBe(true)
    // Hit while faded: Health flashes the tint, then puts it back.
    model.color = '#ff8080'
    expect(looks().every((m) => m.opacity < 0.5)).toBe(true)
    model.color = '#ffffff'
    model.opacity = 1
    expect(looks()).toEqual(solid)
  })

  it('indoors, walking up to a wall it faces: the camera stays back under the ceiling, not in the hero', async () => {
    // A 6 m room with a ceiling 2.8 m up, a pillar and a table that is only drawn.
    t = await createTestGame(doc([
      camera(), box('floor', [0, -0.25, 0], [14, 0.5, 14], true),
      box('wn', [0, 1.4, -3.2], [7, 2.8, 0.4], true), box('ww', [-3.2, 1.4, 0], [0.4, 2.8, 7], true), box('we', [3.2, 1.4, 0], [0.4, 2.8, 7], true),
      box('ws1', [-2.1, 1.4, 3.2], [2.6, 2.8, 0.4], true), box('ws2', [2.1, 1.4, 3.2], [2.6, 2.8, 0.4], true),
      box('ceiling', [0, 2.95, 0], [7, 0.3, 7], true), box('pillar', [1.2, 1.4, -1], [0.5, 2.8, 0.5], true), box('table', [-1.6, 0.9, -1.8], [1.6, 0.1, 1], false),
      hero([0, 0.5, 1.6]),
    ]))
    t.step(30)
    hold([0, 1], 90)
    t.step(60)
    const cam = camAt()
    const player = pos('player')
    // Against the north wall (its face 3 m north of the middle): the camera a few meters behind, inside the room.
    expect(player.z).toBeLessThan(-2.5)
    expect(cam.z - player.z).toBeGreaterThan(3)
    expect(cam.y).toBeLessThan(2.8)
    for (const id of ['wn', 'ceiling', 'pillar', 'table', 'ws1', 'ws2']) expect(inside(id, cam), id).toBe(false)
    expect(opacityOf('player')).toBe(1)
  })

  it('a mouse jolt never tips it straight down or to ground level', async () => {
    t = await createTestGame(doc([camera(), ground(40), hero([0, 0.5, 0])]))
    t.step(10)
    for (const dy of [5000, -5000, 5000]) {
      t.input.applySynthetic([{ kind: 'look', dx: 0, dy }])
      t.step(20)
      const cam = camAt()
      const player = pos('player')
      const pitch = Math.atan2(cam.y - (player.y + 1.5), Math.hypot(cam.x - player.x, cam.z - player.z)) * (180 / Math.PI)
      expect(pitch).toBeLessThanOrEqual(60.5)
      expect(pitch).toBeGreaterThanOrEqual(-10.5)
      expect(cam.y).toBeGreaterThan(0.3)
    }
  })

  it('starts where the view is clear when a wall stands right behind the hero', async () => {
    // As in the reviewed arenas: the hero starts by the south wall, facing north; behind it is the wall.
    t = await createTestGame(doc([camera({}, [0, 3, 8]), ground(40), hero([0, 0.5, 10.8]), box('wall', [0, 1, 12.5], [26, 2, 1], false)]))
    t.step(5)
    const cam = camAt()
    expect(inside('wall', cam, 0.1)).toBe(false)
    // A real view of the hero, not one pressed into the wall.
    expect(cam.distanceTo(pos('player'))).toBeGreaterThan(2.5)
  })

  it('still starts straight behind the hero when the view there is clear', async () => {
    t = await createTestGame(doc([camera({}, [8, 3, 0]), ground(40), hero([0, 0.5, 0], {}, 'ThirdPersonCharacter', [0, -90, 0])]))
    t.step(30)
    const d = camAt().sub(pos('player'))
    d.y = 0
    // Facing +X: behind is -X.
    expect(d.normalize().x).toBeLessThan(-0.95)
  })
})

describe('pointer-lock jolts', () => {
  it('drops a huge single mouse move and the moves right after the pointer locks', () => {
    const lookAfter = (moves: [number, number][], lockedMsAgo: number) => {
      const input = new InputState()
      input.pointerLocked = true
      input.lockedAt = performance.now() - lockedMsAgo
      for (const [dx, dy] of moves) input.mouseMove(dx, dy)
      input.beginFrame(1 / 60)
      return input.look.clone()
    }
    const normal = lookAfter([[12, -4]], 1000)
    expect(normal.x).not.toBe(0)
    // The jolt adds nothing on top of the real move.
    expect(lookAfter([[12, -4], [900, 600]], 1000)).toEqual(normal)
    // Just locked: Chromium's catch-up move is ignored.
    expect(lookAfter([[40, 40]], 10).length()).toBe(0)
  })
})

describe('placement lint: can the player leave the playable area?', () => {
  const arena = (opts: { height: number; solid?: boolean; shiftNorth?: number }) => {
    const h = opts.height
    const solid = opts.solid ?? true
    const s = opts.shiftNorth ?? 0
    return doc([
      camera(),
      box('floor', [0, -0.25, 0], [26, 0.5, 26], true, 'Arena Floor'),
      hero([0, 0.5, 9]),
      // Walls 1 m thick around a 26 m floor, running past each other at the corners (as Claude built them).
      box('wall-n', [s, h / 2, -13], [28, h, 1], solid, 'Wall North'),
      box('wall-s', [0, h / 2, 13], [28, h, 1], solid, 'Wall South'),
      box('wall-e', [13, h / 2, 0], [1, h, 26], solid, 'Wall East'),
      box('wall-w', [-13, h / 2, 0], [1, h, 26], solid, 'Wall West'),
    ])
  }
  const lint = async (scene: ReturnType<typeof doc>) => {
    const parsed = validateScene(scene)
    if (!parsed.ok) throw new Error(parsed.error)
    t = await createTestGame(parsed.doc)
    t.step(1)
    return placementReport({ doc: parsed.doc, world: t.world, physics: t.physics })
  }

  it('closed: walls taller than the jump that meet at the corners say nothing', async () => {
    expect(await lint(arena({ height: 2.5 }))).toEqual([])
  })

  it('walls the jump clears: names the wall and how high the jump goes', async () => {
    const lines = await lint(arena({ height: 1.5 }))
    expect(lines.join('\n')).toMatch(/"Player" \(player\).*can leave the playable area: jumping over "Wall \w+" \(1\.5 m tall; the jump clears 1\.55 m\)/)
  })

  it('a corner gap (a wall moved by hand) lets it out', async () => {
    const lines = await lint(arena({ height: 2.5, shiftNorth: 3 }))
    expect(lines.join('\n')).toMatch(/can leave the playable area: through the gap between "Wall (North|West)" and "Wall (North|West)"/)
  })

  it('walls with no collision: named, and the player walks out', async () => {
    const lines = await lint(arena({ height: 2.5, solid: false }))
    const text = lines.join('\n')
    expect(text).toMatch(/"Wall North" \(wall-n\).*looks like a wall but has no collision/)
    expect(text).toMatch(/can leave the playable area/)
  })

  it('an open field: off the edge', async () => {
    const lines = await lint(doc([camera(), ground(40), hero([0, 0.5, 0])]))
    expect(lines.join('\n')).toMatch(/can leave the playable area: through a gap or an open edge it reaches \[-?\d/)
  })

  it('2D scenes and scenes without a 3D player are not asked', async () => {
    expect(await lint(doc([camera(), ground(40)]))).toEqual([])
  })
})
