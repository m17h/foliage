/**
 * The editor's way-out notice (Q9): the scene read from the editor's views
 * (snapshot.ts) and checked as Play checks it (check.ts, the lint's walk)
 * finds the same ways out; after the user's own hand edit opens one in a
 * play area that was closed, one notice says where and why; Undo takes it
 * away, Dismiss keeps that spot quiet, Claude hears of it with the next
 * message; nothing is said for levels that were open to begin with, for
 * Claude's own edits, or for edits that change nothing that holds the player in.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type Entity, type SceneDoc } from '@shared/scene'

type Modules = {
  hand: typeof import('@/store/hand-edits')
  ai: typeof import('@/store/ai-edits')
  scene: typeof import('@/store/scene')
  ways: typeof import('@/store/way-outs')
  notice: typeof import('./notice')
  snapshot: typeof import('./snapshot')
  check: typeof import('./check')
  sync: typeof import('../engine/sceneSync')
}
let m: Modules

beforeAll(async () => {
  vi.stubGlobal('window', { performance: globalThis.performance, bridge: { invoke: vi.fn(async () => ({ ok: true, value: null })), on: vi.fn(() => () => undefined), send: vi.fn() } })
  m = {
    hand: await import('@/store/hand-edits'),
    ai: await import('@/store/ai-edits'),
    scene: await import('@/store/scene'),
    ways: await import('@/store/way-outs'),
    notice: await import('./notice'),
    snapshot: await import('./snapshot'),
    check: await import('./check'),
    sync: await import('../engine/sceneSync'),
  }
  await m.check.rapierReady()
  const stop = m.hand.startHandEdits()
  return () => stop()
})

const PATH = 'scenes/main.scene.json'
const state = () => m.scene.sceneStore.getState()

const box = (id: string, name: string, min: number[], max: number[]): Entity => ({
  id, name, parent: null, enabled: true,
  transform: { position: [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2], rotation: [0, 0, 0], scale: [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!] },
  components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: { shape: 'auto', size: [1, 1, 1], offset: [0, 0, 0] } },
} as unknown as Entity)

/** A walled arena (walls overlapping at the corners), a third-person hero; `open`: no Wall North at all. */
function arena(open = false): SceneDoc {
  const base = createEmptyScene('Arena', '3d')
  const hero = {
    id: 'player', name: 'Player', parent: null, enabled: true,
    transform: { position: [0, 0.95, 6], rotation: [0, 0, 0], scale: [1, 1, 1] },
    components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.8, 0.6], offset: [0, 0, 0] }, behaviors: { ThirdPersonCharacter: {} } },
  } as unknown as Entity
  const walls = [
    box('floor', 'Arena Floor', [-12, -0.5, -12], [12, 0, 12]),
    ...(open ? [] : [box('wall-n', 'Wall North', [-13, 0, -13], [13, 3, -12])]),
    box('wall-s', 'Wall South', [-13, 0, 12], [13, 3, 13]),
    box('wall-e', 'Wall East', [12, 0, -13], [13, 3, 13]),
    box('wall-w', 'Wall West', [-13, 0, -13], [-12, 3, 13]),
  ]
  return { ...base, entities: [...walls, hero] }
}

/** Moves an entity along x by `dx` (the benchmark's "move it 1.5 m to the right"). */
const nudge = (id: string, dx: number) => (doc: SceneDoc): SceneDoc => ({
  ...doc,
  entities: doc.entities.map((e) => (e.id === id ? { ...e, transform: { ...e.transform, position: [e.transform.position[0] + dx, e.transform.position[1], e.transform.position[2]] } } : e)),
})

let sync: import('../engine/sceneSync').SceneSync
let stopNotices: (() => void) | null = null
const geometry = () => {
  throw new Error('no torus here')
}
const scene = () => {
  const doc = state().doc
  if (!doc) return null
  sync.sync(doc)
  return m.snapshot.wayOutScene(sync, doc, geometry)
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 900))

beforeEach(async () => {
  stopNotices?.()
  m.hand.forgetHandEdits()
  m.ways.forgetOpenedWays()
  state().unload()
  sync = new m.sync.SceneSync({ url: (p) => p })
})

async function open(doc: SceneDoc) {
  state().load(doc, PATH, serializeScene(doc))
  stopNotices = m.notice.startWayOutNotices({
    scene,
    doc: () => state().doc,
    check: async (s) => ({ id: 0, result: m.check.checkWayOut(s), ms: 0 }),
  })
  await settle()
}

describe('the editor reads the collision as Play does', () => {
  it('a closed arena is closed; Wall North moved 2.5 m (a 1.5 m gap) opens the corner, with both walls named', () => {
    sync.sync(arena())
    const closed = m.snapshot.wayOutScene(sync, arena(), geometry)
    expect(closed && closed !== 'loading' ? m.check.checkWayOut(closed)?.state : null).toBe('closed')
    const moved = nudge('wall-n', 2.5)(arena())
    sync.sync(moved)
    const s = m.snapshot.wayOutScene(sync, moved, geometry)
    const result = s && s !== 'loading' ? m.check.checkWayOut(s) : null
    expect(result?.state).toBe('open')
    const exit = result!.exits[0]!
    expect(exit.edge[0]).toBeLessThan(-10)
    expect(exit.near.map((n) => n.name).sort()).toEqual(['Wall North', 'Wall West'])
  })

  it('2D scenes and scenes without a 3D player have nothing to walk', () => {
    const flat = { ...arena(), mode: '2d' as const }
    sync.sync(flat)
    expect(m.snapshot.wayOutScene(sync, flat, geometry)).toBeNull()
    const nobody = { ...arena(), entities: arena().entities.filter((e) => e.id !== 'player') }
    sync.sync(nobody)
    expect(m.snapshot.wayOutScene(sync, nobody, geometry)).toBeNull()
  })
})

describe('the notice', () => {
  it('a hand edit that opens a closed arena: one notice; Claude is told; Undo takes both away', async () => {
    await open(arena())
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
    m.hand.takeHandEdits('t') // the conversation's first message
    state().commit('Move Wall North', nudge('wall-n', 2.5))
    await settle()
    const notice = m.notice.wayOutStore.getState().notice
    expect(notice?.text).toBe('"Wall North" no longer meets "Wall West": the player can leave here.')
    // It never changes the scene.
    expect(state().past.at(-1)?.label).toBe('Move Wall North')
    const told = m.hand.takeHandEdits('t').lines
    expect(told[0]).toMatch(/^Their hand edit of "Wall North" \(wall-n\) \[scenes\/main\.scene\.json\] opened a way out of the play area at \[-1?\d(\.\d)?, 0, -1\d(\.\d)?\]: "Wall North" no longer meets "Wall West": the player can leave here\.$/)
    state().undo()
    await settle()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
    expect(m.ways.openedWayLines(0)).toEqual([])
  })

  it('Dismiss keeps that spot quiet; Claude hears it was dismissed', async () => {
    await open(arena())
    state().commit('Move Wall North', nudge('wall-n', 2.5))
    await settle()
    expect(m.notice.wayOutStore.getState().notice).not.toBeNull()
    m.notice.dismissWayOut()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
    expect(m.ways.openedWayLines(0)[0]).toMatch(/dismissed it\.$/)
    // Put back and moved again: the same spot stays quiet.
    state().undo()
    await settle()
    state().commit('Move Wall North again', nudge('wall-n', 2.5))
    await settle()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
  })

  it('deleting a wall names it', async () => {
    await open(arena())
    state().deleteEntities(['wall-n'])
    await settle()
    expect(m.notice.wayOutStore.getState().notice?.text).toMatch(/^Without "Wall North"/)
  })

  it('a level that was open before says nothing, whatever the edit', async () => {
    await open(arena(true))
    state().commit('Move Wall East', nudge('wall-e', 3))
    await settle()
    state().deleteEntities(['wall-w'])
    await settle()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
  })

  it('Claude\'s own edit opening it says nothing (Claude reads the lint); an edit of something else says nothing', async () => {
    await open(arena())
    await m.ai.runAsAi(() => state().commit('Agent: move', nudge('wall-n', 2.5)), undefined, { reply: 'r1', action: 'a1' })
    await settle()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
    state().undo()
    await settle()
    state().commit('Rename', (doc) => ({ ...doc, entities: doc.entities.map((e) => (e.id === 'wall-e' ? { ...e, name: 'East' } : e)) }))
    await settle()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
  })

  it('an edit that keeps the arena closed says nothing', async () => {
    await open(arena())
    state().commit('Move Wall North a little', nudge('wall-n', 0.5))
    await settle()
    expect(m.notice.wayOutStore.getState().notice).toBeNull()
  })
})
