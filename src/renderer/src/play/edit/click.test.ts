import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc } from '@shared/scene'
import type { PickHit, UiHit } from '@shared/play'
import { partUnderHandles } from '@/world/structure'
import { clickTarget } from './click'

const entity = (id: string, patch: Partial<Entity> = {}): Entity => ({
  id,
  name: id,
  parent: null,
  enabled: true,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  components: {},
  ...patch,
})
const hit = (id: string, extra: Partial<PickHit> = {}): PickHit => ({
  id,
  name: id,
  chain: [id],
  behaviors: [],
  kind: 'Shape',
  inScene: true,
  point: [0, 0, 0],
  normal: null,
  pose: { local: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, world: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, parent: null, parentWorld: [], bounds: null },
  ...extra,
})

// A copy of a reusable object (expanded: the root and a part), a crate and a wall.
const doc: SceneDoc = {
  ...createEmptyScene(),
  entities: [
    entity('house', { components: { copyOf: { file: 'assets/objects/House.object.json' } } as never }),
    entity('house/door', { parent: 'house' }),
    entity('crate'),
    entity('wall'),
  ],
}

describe('what a click on the paused game selects', () => {
  it('the frontmost object', () => {
    expect(clickTarget({ ui: null, hits: [hit('crate'), hit('wall')] }, { doc, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'scene', id: 'crate' })
  })

  it('a part of a copy selects the whole copy first, then the part on the next click', () => {
    const door = hit('house/door', { chain: ['house/door', 'house'] })
    expect(clickTarget({ ui: null, hits: [door] }, { doc, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'scene', id: 'house' })
    expect(clickTarget({ ui: null, hits: [door] }, { doc, selection: ['house'], spawned: null, behind: false })).toMatchObject({ kind: 'scene', id: 'house/door' })
  })

  it('a part of a thing game code or physics moves as one selects that thing first, then the part', () => {
    const sub: SceneDoc = {
      ...createEmptyScene(),
      entities: [
        entity('harbour', { components: { behaviors: { Tide: {} } } }),
        entity('sub', { parent: 'harbour', components: { body: { kind: 'dynamic' }, behaviors: { Drive: {} } } as never }),
        entity('look', { parent: 'sub' }),
        entity('hull', { parent: 'look' }),
        entity('arm', { parent: 'sub', components: { behaviors: { Arm: {} } } }),
        entity('finger', { parent: 'arm' }),
        entity('quay', { parent: 'harbour' }),
      ],
    }
    const click = (id: string, selection: string[]) => clickTarget({ ui: null, hits: [hit(id)] }, { doc: sub, selection, spawned: null, behind: false })
    expect(click('hull', [])).toMatchObject({ id: 'sub' })
    expect(click('hull', ['quay'])).toMatchObject({ id: 'sub' })
    expect(click('hull', ['sub'])).toMatchObject({ id: 'hull' })
    expect(click('hull', ['finger'])).toMatchObject({ id: 'hull' })
    // The nearest thing with a life of its own; a group that holds such things is not one.
    expect(click('finger', [])).toMatchObject({ id: 'arm' })
    expect(click('quay', [])).toMatchObject({ id: 'quay' })
    // A click on the handles in the middle of the thing goes inside too, never to something else under an arrow.
    expect(partUnderHandles(sub, ['sub'], 'hull')).toBe('hull')
    expect(partUnderHandles(sub, ['sub'], 'quay')).toBeNull()
    expect(partUnderHandles(sub, ['quay'], 'quay')).toBeNull()
  })

  it('Alt goes to what is behind the current pick, and around', () => {
    const hits = [hit('crate'), hit('wall')]
    expect(clickTarget({ ui: null, hits }, { doc, selection: ['crate'], spawned: null, behind: true })).toMatchObject({ id: 'wall' })
    expect(clickTarget({ ui: null, hits }, { doc, selection: ['wall'], spawned: null, behind: true })).toMatchObject({ id: 'crate' })
    expect(clickTarget({ ui: null, hits }, { doc, selection: [], spawned: null, behind: true })).toMatchObject({ id: 'wall' })
  })

  it("the game's UI on top comes first; Alt looks past it", () => {
    const ui: UiHit = { kind: 'part', part: 'card', screen: 'title', label: 'the title screen', rect: { x: 0, y: 0, width: 10, height: 10 } }
    expect(clickTarget({ ui, hits: [hit('crate')] }, { doc, selection: [], spawned: null, behind: false })).toEqual({ kind: 'ui', ui })
    expect(clickTarget({ ui, hits: [hit('crate')] }, { doc, selection: [], spawned: null, behind: true })).toMatchObject({ kind: 'scene', id: 'crate' })
  })

  it('a shade over the world is looked through when an object is behind it, never a piece that shows something', () => {
    const ui: UiHit = { kind: 'node', doc: 'ui/hud.ui.json', node: 'weapon', label: 'Weapon', rect: { x: 0, y: 0, width: 10, height: 10 }, veil: true }
    const click = (ui: UiHit, hits: PickHit[]) => clickTarget({ ui, hits }, { doc, selection: [], spawned: null, behind: false })
    expect(click(ui, [hit('crate')])).toMatchObject({ kind: 'scene', id: 'crate' })
    expect(click(ui, [hit('wall', { backdrop: true })])).toMatchObject({ kind: 'ui' })
    expect(click({ ...ui, veil: undefined }, [hit('crate')])).toMatchObject({ kind: 'ui' })
  })

  it('objects the game made, and objects of another scene, are shown, not selected in the scene', () => {
    const arrow = hit('arrow-17', { inScene: false, madeBy: { by: { entityId: 'player', entityName: 'Player', behavior: 'Bow' } } })
    expect(clickTarget({ ui: null, hits: [arrow] }, { doc, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'game' })
    expect(clickTarget({ ui: null, hits: [hit('crate')] }, { doc: null, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'game' })
  })

  it('locked objects are passed over; nothing hit is nothing', () => {
    expect(clickTarget({ ui: null, hits: [hit('crate'), hit('wall')] }, { doc, selection: [], spawned: null, behind: false, locked: (id) => id === 'crate' })).toMatchObject({ id: 'wall' })
    expect(clickTarget({ ui: null, hits: [] }, { doc, selection: [], spawned: null, behind: false })).toEqual({ kind: 'none' })
  })

  it('a plain click goes through backdrops (the ground, the sky); Alt+click selects them', () => {
    const ground = hit('ground', { backdrop: true })
    // Over the crate standing on the ground: the crate.
    expect(clickTarget({ ui: null, hits: [hit('crate'), ground] }, { doc, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'scene', id: 'crate' })
    // Over the bare ground: nothing (the selection is let go), and which backdrop it went through.
    expect(clickTarget({ ui: null, hits: [ground] }, { doc, selection: ['crate'], spawned: null, behind: false })).toEqual({ kind: 'none', backdrop: ground })
    // Alt+click: the ground.
    const withGround = { ...doc, entities: [...doc.entities, entity('ground')] }
    expect(clickTarget({ ui: null, hits: [ground] }, { doc: withGround, selection: [], spawned: null, behind: true })).toMatchObject({ kind: 'scene', id: 'ground' })
    // Selected already: it stays in reach (a 2D drag moves it).
    expect(clickTarget({ ui: null, hits: [ground] }, { doc: withGround, selection: ['ground'], spawned: null, behind: false })).toMatchObject({ kind: 'scene', id: 'ground' })
  })

  it("the scene file's backdrop setting wins over the game's guess", () => {
    const marked = { ...doc, entities: [...doc.entities, entity('sky', { components: { backdrop: true } as never }), entity('hall', { components: { backdrop: false } as never })] }
    expect(clickTarget({ ui: null, hits: [hit('sky')] }, { doc: marked, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'none' })
    // A big hall the camera stands in covers the view, but its file says it is no backdrop.
    expect(clickTarget({ ui: null, hits: [hit('hall', { backdrop: true })] }, { doc: marked, selection: [], spawned: null, behind: false })).toMatchObject({ kind: 'scene', id: 'hall' })
  })
})
