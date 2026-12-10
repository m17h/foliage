/**
 * Live edits in the paused game (edit/host.ts, edit/apply.ts, SceneWorld.setTransform / setComponents /
 * addEntities / removeEntities): what the editor changes shows in the running game at once, physics
 * follows, behaviors hear `edited`, and what can only show next time is said.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { PerspectiveCamera } from 'three'
import type { GameMessage, HostMessage } from '@shared/play'
import { validateScene, type SceneDoc } from '@shared/scene'
import { defineBehavior } from '../behaviors'
import type { EditChange } from '../api'
import type { EditContext } from '../edit-link'
import { createTestGame, type TestGame } from '../testing'
import { createEditHost, type EditHost } from './host'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

const ground = { id: 'ground', name: 'Ground', transform: { scale: [40, 1, 40] }, components: { mesh: { shape: 'plane' }, collider: {} } }

/** What edited hooks heard, by object id. */
const heard = new Map<string, EditChange[]>()
const Watcher = defineBehavior({
  name: 'Watcher',
  params: { speed: { type: 'number', default: 1 } },
  setup({ entity }) {
    return {
      edited(change: EditChange) {
        heard.set(entity.id, [...(heard.get(entity.id) ?? []), change])
      },
    }
  },
})

interface Rig {
  t: TestGame
  host: EditHost
  posted: GameMessage[]
  send(message: HostMessage): Promise<void>
}

/** A test game with the edit host attached as the running game attaches it (the scene file as `doc`). */
async function rig(entities: unknown[]): Promise<Rig> {
  heard.clear()
  const raw = { entities }
  const t = (current = await createTestGame(raw, [{ path: 'behaviors/Watcher.ts', exports: { default: Watcher } }]))
  const parsed = validateScene(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  const doc: SceneDoc = parsed.doc
  const posted: GameMessage[] = []
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 0, 10)
  camera.updateMatrixWorld(true)
  const ctx: EditContext = {
    world: t.world,
    physics: t.physics,
    view: { width: 800, height: 800, look: null } as unknown as EditContext['view'],
    ui: {} as HTMLElement,
    objects: { expandScene: async (d: SceneDoc) => d } as unknown as EditContext['objects'],
    post: (message) => posted.push(message),
    gameCamera: () => camera,
    setEditCamera: () => {},
    requestRender: () => {},
    sceneMode: () => doc.mode,
    scenePath: () => 'scenes/main.scene.json',
    sceneDoc: () => doc,
    paused: () => true,
    placeUi: () => {},
    warn: (message) => t.warnings.push(message),
  }
  const host = createEditHost(ctx)
  return {
    t,
    host,
    posted,
    async send(message) {
      host.handle(message)
      await host.settled()
    },
  }
}

describe('moving objects in the paused game', () => {
  it('puts a moving body where it was dropped and stops it; resting bodies wake when the drag ends', async () => {
    const { t, send } = await rig([
      ground,
      { id: 'box', transform: { position: [0, 5, 0] }, components: { mesh: { shape: 'box' }, body: {}, collider: {} } },
      { id: 'sleeper', transform: { position: [6, 0.5, 0] }, components: { mesh: { shape: 'box' }, body: {}, collider: {} } },
    ])
    t.step(20)
    const box = t.world.getEntity('box')!
    const sleeper = t.world.getEntity('sleeper')!
    expect(box.body!.velocity.y).toBeLessThan(-1)
    sleeper.body!.raw.sleep()
    await send({ type: 'set-transform', entityId: 'box', position: [2, 4, -1], final: false })
    expect(box.position.toArray()).toEqual([2, 4, -1])
    const at = box.body!.raw.translation()
    expect([at.x, at.y, at.z]).toEqual([2, 4, -1])
    expect(box.body!.velocity.length()).toBe(0)
    const v = box.body!.raw.linvel()
    expect(Math.hypot(v.x, v.y, v.z)).toBe(0)
    expect(sleeper.body!.sleeping).toBe(true)
    await send({ type: 'set-transform', entityId: 'box', position: [2, 4, -1], final: true })
    expect(sleeper.body!.sleeping).toBe(false)
    // Continue: it falls from where it was put, not from where it was.
    t.step(1)
    expect(box.position.x).toBeCloseTo(2, 4)
    expect(box.position.y).toBeLessThan(4)
    expect(box.position.y).toBeGreaterThan(3.9)
  })

  it('moves kinematic bodies and what hangs from a moved object at once', async () => {
    const { t, send } = await rig([
      { id: 'lift', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {} } },
      { id: 'cart', components: {} },
      { id: 'crate', parent: 'cart', transform: { position: [1, 0, 0] }, components: { mesh: { shape: 'box' }, body: { gravityScale: 0 }, collider: {} } },
    ])
    t.step(2)
    await send({ type: 'set-transform', entityId: 'lift', position: [3, 2, 0], final: true })
    let p = t.world.getEntity('lift')!.body!.raw.translation()
    expect([p.x, p.y, p.z]).toEqual([3, 2, 0])
    t.step(3)
    expect(t.world.getEntity('lift')!.position.toArray()).toEqual([3, 2, 0])
    await send({ type: 'set-transform', entityId: 'cart', position: [0, 0, 5], rotation: [0, 90, 0], final: true })
    p = t.world.getEntity('crate')!.body!.raw.translation()
    // The crate hangs 1 m along the cart's x, which now points along -Z.
    expect(p.x).toBeCloseTo(0, 5)
    expect(p.z).toBeCloseTo(4, 5)
  })

  it('makes the collider again when an object is sized, and joints again where both sides are now', async () => {
    const { t, send } = await rig([
      { id: 'frame', transform: { position: [0, 3, 0] }, components: { mesh: { shape: 'box' }, collider: {} } },
      { id: 'door', transform: { position: [1, 3, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic' }, collider: {}, joint: { kind: 'hinge', to: 'frame', anchor: [-0.5, 0, 0] } } },
    ])
    const frame = t.world.getEntity('frame')!
    const before = frame.body!.collider!.raw
    expect(before.halfExtents()!.x).toBeCloseTo(0.5, 5)
    await send({ type: 'set-transform', entityId: 'frame', scale: [2, 2, 2], final: true })
    expect(frame.body!.collider!.raw.halfExtents()!.x).toBeCloseTo(1, 5)
    const joint = t.world.joints.of(t.world.getEntity('door')!)!
    const raw = joint.raw
    expect(raw).not.toBeNull()
    await send({ type: 'set-transform', entityId: 'door', position: [3, 3, 0], final: true })
    expect(joint.raw).not.toBeNull()
    expect(joint.raw).not.toBe(raw)
  })

  it('takes the scene file\x27s values relative to the file\x27s parent when the game hung the object elsewhere', async () => {
    const { t, send, posted } = await rig([
      { id: 'hand', transform: { position: [5, 0, 0] }, components: {} },
      { id: 'gem', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'sphere' } } },
    ])
    const gem = t.world.getEntity('gem')!
    gem.setParent(t.world.getEntity('hand'))
    await send({ type: 'set-transform', entityId: 'gem', parent: null, position: [1, 2, 3], final: true })
    const world = gem.getWorldPosition()
    expect(world.toArray().map((n) => Math.round(n * 1e6) / 1e6)).toEqual([1, 2, 3])
    expect(gem.parent?.id).toBe('hand')
    await send({ type: 'edit-poses', requestId: 7, ids: ['gem', 'nope'] })
    const poses = posted.find((m) => m.type === 'poses')
    expect(poses).toMatchObject({ type: 'poses', requestId: 7, poses: [{ id: 'gem', pose: { parent: 'hand', sceneParent: null } }, { id: 'nope', pose: null }] })
    if (poses?.type === 'poses') expect(poses.poses[0]!.pose!.sceneParentWorld).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  })

  it('follows the editor when it hangs an object from another one', async () => {
    const { t, send } = await rig([
      { id: 'shelf', transform: { position: [0, 2, 0] }, components: {} },
      { id: 'cup', transform: { position: [1, 0, 0] }, components: { mesh: { shape: 'box' } } },
    ])
    await send({ type: 'set-transform', entityId: 'cup', parent: 'shelf', position: [0, 0.5, 0], final: true })
    const cup = t.world.getEntity('cup')!
    expect(cup.parent?.id).toBe('shelf')
    expect(cup.getWorldPosition().y).toBeCloseTo(2.5, 6)
  })
})

describe('changing components in the paused game', () => {
  it('shows look, name, enabled, tags and custom data at once; skips unknown objects', async () => {
    const { t, send, posted } = await rig([{ id: 'crate', name: 'Crate', components: { mesh: { shape: 'box', color: '#ffffff' } } }])
    const crate = t.world.getEntity('crate')!
    const material = crate.mesh!.material
    await send({ type: 'set-components', entityId: 'crate', components: { mesh: { shape: 'sphere', color: '#ff0000' }, tags: ['loot'], gold: 5 }, name: 'Red crate' })
    expect(crate.mesh!.material.color.getHexString()).toBe('ff0000')
    expect(crate.mesh!.material).toBe(material)
    expect(crate.mesh!.geometry.type).toContain('Sphere')
    expect(crate.name).toBe('Red crate')
    expect(t.world.findByTag('loot')).toEqual([crate])
    expect(crate.data('gold')).toBe(5)
    await send({ type: 'set-components', entityId: 'crate', components: { gold: null }, enabled: false })
    expect(crate.data('gold')).toBeUndefined()
    expect(crate.active).toBe(false)
    expect(crate.object3D.visible).toBe(false)
    await send({ type: 'set-components', entityId: 'nope', components: { mesh: { shape: 'box' } } })
    await send({ type: 'set-transform', entityId: 'nope', position: [1, 1, 1], final: true })
    expect(posted).toEqual([])
  })

  it('changes only what changed of a sprite: what game code set on it meanwhile stays', async () => {
    const { t, send } = await rig([{ id: 'hero', components: { sprite: { image: 'art/hero.png', color: '#ffffff' } } }])
    const hero = t.world.getEntity('hero')!
    // Game code turned it around while playing.
    hero.sprite!.flipX = true
    await send({ type: 'set-components', entityId: 'hero', components: { sprite: { image: 'art/hero.png', color: '#ff0000' } } })
    expect(hero.sprite!.color).toBe('#ff0000')
    expect(hero.sprite!.flipX).toBe(true)
    await send({ type: 'set-components', entityId: 'hero', components: { sprite: { image: 'art/hero.png', color: '#ff0000', flipX: false, opacity: 0.5 } } })
    expect(hero.sprite!.flipX).toBe(true)
    expect(hero.sprite!.opacity).toBe(0.5)
    await send({ type: 'set-components', entityId: 'hero', components: { sprite: null } })
    expect(hero.sprite).toBeNull()
  })

  it('gives an object a body or takes its collider away; a changed body takes its new settings', async () => {
    const { t, send } = await rig([ground, { id: 'rock', transform: { position: [0, 3, 0] }, components: { mesh: { shape: 'box' }, collider: {} } }])
    const rock = t.world.getEntity('rock')!
    expect(rock.body!.kind).toBe('static')
    await send({ type: 'set-components', entityId: 'rock', components: { body: { kind: 'dynamic', mass: 3 } } })
    expect(rock.body!.kind).toBe('dynamic')
    expect(rock.body!.mass).toBe(3)
    t.step(30)
    expect(rock.position.y).toBeLessThan(3)
    await send({ type: 'set-components', entityId: 'rock', components: { body: { kind: 'dynamic', mass: 7, gravityScale: 0 } } })
    expect(rock.body!.mass).toBe(7)
    expect(rock.body!.gravityScale).toBe(0)
    await send({ type: 'set-components', entityId: 'rock', components: { collider: { shape: 'sphere' } } })
    expect(rock.body!.collider!.shape).toBe('sphere')
    await send({ type: 'set-components', entityId: 'rock', components: { body: null, collider: null } })
    expect(rock.body).toBeNull()
  })

  it('says what shows only the next time the game starts', async () => {
    const { send, posted } = await rig([{ id: 'cam', components: { camera: { projection: 'perspective', fov: 60 } } }, { id: 'npc', components: { behaviors: { Watcher: {} } } }])
    await send({ type: 'set-components', entityId: 'cam', components: { camera: { projection: 'perspective', fov: 40 } } })
    expect(posted).toEqual([])
    await send({ type: 'set-components', entityId: 'cam', components: { camera: { projection: 'orthographic' } } })
    await send({ type: 'set-components', entityId: 'npc', components: { behaviors: { Watcher: {}, Patroller: {} } } })
    expect(posted).toEqual([
      { type: 'edit-applied', entityId: 'cam', later: ['camera'] },
      { type: 'edit-applied', entityId: 'npc', later: ['behaviors'] },
    ])
  })

  it('starts Screen style at once when a hand edit of a screen adds it (it only styles what is drawn)', async () => {
    const { t, send, posted } = await rig([{ id: 'game', components: { behaviors: { Watcher: {} } } }])
    await send({ type: 'set-components', entityId: 'game', components: { behaviors: { Watcher: {}, ScreenStyle: { cardX: 10 } } } })
    expect(posted).toEqual([])
    const entity = t.world.getEntity('game')!
    expect(entity.get('ScreenStyle')).toBeTruthy()
    expect(t.world.resolvedParams('game', 'ScreenStyle')?.cardX).toBe(10)
  })
})

describe('behaviors hear what changed by hand', () => {
  it('calls `edited` with the pose before, the components and the parameters that changed', async () => {
    const { t, send } = await rig([{ id: 'npc', transform: { position: [1, 0, 0] }, components: { behaviors: { Watcher: { speed: 1 } } } }])
    await send({ type: 'set-transform', entityId: 'npc', position: [4, 0, 0], final: true })
    await send({ type: 'set-components', entityId: 'npc', components: { mesh: { shape: 'box' } }, name: 'Guard' })
    await send({ type: 'set-components', entityId: 'npc', components: { behaviors: { Watcher: { speed: 3 } } } })
    t.world.editParams('npc', 'Watcher', { speed: 5 })
    const changes = heard.get('npc')!
    expect(changes).toHaveLength(4)
    expect(changes[0]!.transform!.position.toArray()).toEqual([1, 0, 0])
    expect(changes[1]!.components).toEqual(['name', 'mesh'])
    expect(changes[2]!.params).toEqual(['speed'])
    expect(changes[3]!.params).toEqual(['speed'])
    expect(t.world.resolvedParams('npc', 'Watcher')).toMatchObject({ speed: 5 })
  })

  it('a moving platform moved by hand goes back and forth from its new place', async () => {
    const { t, send } = await rig([{ id: 'platform', components: { mesh: { shape: 'box' }, behaviors: { MovingPlatform: { move: [4, 0, 0], speed: 2, wait: 0 } } } }])
    const platform = t.world.getEntity('platform')!
    t.step(40)
    expect(platform.position.x).toBeGreaterThan(0.5)
    await send({ type: 'set-transform', entityId: 'platform', position: [10, 0, 0], final: true })
    t.step(1)
    expect(platform.position.x).toBeGreaterThanOrEqual(10)
    expect(platform.position.x).toBeLessThan(10.1)
    t.step(200)
    expect(platform.position.x).toBeGreaterThan(9.99)
    expect(platform.position.x).toBeLessThan(14.01)
  })
})

describe('adding and removing objects in the paused game', () => {
  it('makes added objects (under objects already there) and removes objects with what hangs from them', async () => {
    const { t, send } = await rig([{ id: 'table', transform: { position: [0, 1, 0] }, components: {} }])
    await send({ type: 'add-entities', entities: [{ id: 'lamp', name: 'Lamp', parent: 'table', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'sphere' }, behaviors: { Watcher: {} } } }] as never })
    const lamp = t.world.getEntity('lamp')!
    expect(lamp.parent?.id).toBe('table')
    expect(lamp.getWorldPosition().y).toBeCloseTo(2, 6)
    expect(lamp.behaviors).toEqual(['Watcher'])
    expect(lamp.origin).toBeNull()
    // Already there: left as it is.
    await send({ type: 'add-entities', entities: [{ id: 'lamp', name: 'Other' }] as never })
    expect(t.world.getEntity('lamp')!.name).toBe('Lamp')
    await send({ type: 'remove-entities', ids: ['table', 'nope'] })
    expect(t.world.getEntity('table')).toBeNull()
    expect(t.world.getEntity('lamp')).toBeNull()
    expect(lamp.destroyed).toBe(true)
  })

  it('says where a selected object is once it is made (asked before its art had loaded, the answer was "not in the game")', async () => {
    const { send, posted } = await rig([])
    await send({ type: 'edit', on: true, locked: [] })
    await send({ type: 'edit-highlight', selected: ['copy'], ui: null })
    await send({ type: 'add-entities', entities: [{ id: 'copy', name: 'Copy', parent: null, transform: { position: [3, 0, 0] }, components: {} }, { id: 'other', name: 'Other', components: {} }] as never })
    const poses = posted.filter((m) => m.type === 'poses').at(-1)
    expect(poses).toMatchObject({ requestId: null, poses: [{ id: 'copy', pose: { world: { position: [3, 0, 0] } } }] })
  })

  it('a reloaded scene changes only what differs from before (things moved by play stay where they are)', async () => {
    const { t, send } = await rig([
      ground,
      { id: 'box', transform: { position: [0, 3, 0] }, components: { mesh: { shape: 'box', color: '#ffffff' }, body: {}, collider: {} } },
      { id: 'old', components: {} },
    ])
    t.step(120)
    const box = t.world.getEntity('box')!
    expect(box.position.y).toBeLessThan(1)
    await send({
      type: 'set-entities',
      entities: [
        ground,
        { id: 'box', transform: { position: [0, 3, 0] }, components: { mesh: { shape: 'box', color: '#00ff00' }, body: {}, collider: {} } },
        { id: 'new', transform: { position: [2, 0, 0] }, components: { mesh: { shape: 'box' } } },
      ] as never,
      removed: ['old'],
    })
    expect(box.position.y).toBeLessThan(1)
    expect(box.mesh!.material.color.getHexString()).toBe('00ff00')
    expect(t.world.getEntity('new')!.position.x).toBe(2)
    expect(t.world.getEntity('old')).toBeNull()
  })
})

describe('the edit host', () => {
  it('answers picks, hover and poses; hover only while editing', async () => {
    const { send, posted } = await rig([{ id: 'crate', name: 'Crate', components: { mesh: { shape: 'box' } } }])
    await send({ type: 'pick', requestId: 3, x: 400, y: 400 })
    expect(posted.pop()).toMatchObject({ type: 'pick', requestId: 3, ui: null, hits: [{ id: 'crate', name: 'Crate', kind: 'Shape', inScene: true, pose: { parent: null } }] })
    await send({ type: 'pick', requestId: 4, x: 5, y: 5 })
    expect(posted.pop()).toEqual({ type: 'pick', requestId: 4, ui: null, hits: [] })
    await send({ type: 'edit-hover', at: { x: 400, y: 400 } })
    expect(posted).toEqual([])
    await send({ type: 'edit', on: true })
    await send({ type: 'edit-hover', at: { x: 400, y: 400 } })
    expect(posted.pop()).toEqual({ type: 'edit-hovered', at: { x: 400, y: 400 }, hit: { id: 'crate', name: 'Crate', kind: 'Shape', inScene: true }, ui: null })
    await send({ type: 'edit', on: true, locked: ['crate'] })
    await send({ type: 'edit-hover', at: { x: 400, y: 400 } })
    expect(posted.pop()).toEqual({ type: 'edit-hovered', at: { x: 400, y: 400 }, hit: null, ui: null })
    await send({ type: 'pick', requestId: 5, x: 400, y: 400 })
    expect(posted.pop()).toMatchObject({ type: 'pick', requestId: 5, hits: [] })
  })
})
