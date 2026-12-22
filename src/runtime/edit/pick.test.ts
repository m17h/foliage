/**
 * Picking in the paused game (edit/pick.ts, edit/ui-pick.ts): what is under a point, front to back,
 * through the same rules as the editor's viewport.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { BoxGeometry, DataTexture, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry } from 'three'
import { createTestGame, type TestGame } from '../testing'
import { rememberAlphaMask } from '../render/sprites/alpha-mask'
import { backdropWhy, pickHitOf, pickWorld, playerLayerOf } from './pick'
import { defaultLayer, type Layer2D } from '@shared/layers2d/format'
import { findUi, pickUi, refOf, sameRef, uiRectOf, type UiElementLike, type UiPickEnv, type UiStyleLike } from './ui-pick'
import { FakeElement, fakeGame, fakeUI, installFakeDom } from '../gameplay/ui-fake-dom'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

const box = (id: string, z: number, extra: Record<string, unknown> = {}) => ({ id, name: id, transform: { position: [0, 0, z] }, components: { mesh: { shape: 'box' } }, ...extra })

/** A test game with a camera at z = 10 looking down -Z, matrices current (as after a frame). */
async function scene(entities: unknown[]) {
  return sceneWith(entities)
}

async function sceneWith(entities: unknown[], layers?: Layer2D[]) {
  const t = (current = await createTestGame(layers ? { mode: '2d', gravity: [0, -9.81, 0], layers, entities } : { entities }))
  t.world.root.updateMatrixWorld(true)
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 0, 10)
  camera.updateMatrixWorld(true)
  return { t, camera, pick: (x = 0, y = 0, options: { max?: number; locked?: Set<string> } = {}) => pickWorld(t.world, camera, x, y, { max: options.max ?? 8, locked: options.locked }) }
}

describe('picking the paused world', () => {
  it('finds objects front to back, one hit each, at most `max`', async () => {
    const { pick } = await scene([box('back', -3), box('front', 2), box('middle', 0)])
    expect(pick().map((h) => h.entity!.id)).toEqual(['front', 'middle', 'back'])
    expect(pick(0, 0, { max: 2 }).map((h) => h.entity!.id)).toEqual(['front', 'middle'])
    expect(pick(0.9, 0.9)).toEqual([])
    const [hit] = pick()
    expect(hit!.point.z).toBeCloseTo(2.5, 5)
    expect(hit!.normal!.z).toBeCloseTo(1, 5)
  })

  it('a hit on a part without an id belongs to the object it is in; a child object is itself, in a chain', async () => {
    const { t, pick } = await scene([
      box('car', -2, { components: {} }),
      { id: 'wheel', name: 'Wheel', parent: 'car', transform: { position: [0, 0, 3] }, components: { mesh: { shape: 'sphere' } } },
    ])
    const car = t.world.getEntity('car')!
    // A submesh (like a model's parts) carries no id of its own.
    car.object3D.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()))
    t.world.root.updateMatrixWorld(true)
    const hits = pick()
    expect(hits.map((h) => h.entity!.id)).toEqual(['wheel', 'car'])
    const hit = pickHitOf(hits[0]!, t.world, 'car')
    expect(hit).toMatchObject({ id: 'wheel', name: 'Wheel', chain: ['wheel', 'car'], kind: 'Shape', inScene: true })
    expect(hit.pose.parent).toBe('car')
    expect(hit.pose.local.position).toEqual([0, 0, 3])
    expect(hit.pose.world.position).toEqual([0, 0, 1])
    expect(hit.pose.sceneParent).toBeUndefined()
    expect(hit.pose.bounds!.max[2]).toBeCloseTo(1.5, 4)
  })

  it('passes over hidden, faded, destroyed and locked objects (and what hangs from locked ones)', async () => {
    const { t, pick } = await scene([
      box('off', 4, { enabled: false }),
      box('faded', 3),
      box('gone', 2),
      box('locked', 1, { components: { mesh: { shape: 'box' }, locked: true } }),
      box('held', 0),
      { id: 'child', parent: 'held', transform: { position: [0, 0, -0.2] }, components: { mesh: { shape: 'box' } } },
      box('wall', -2),
    ])
    const faded = t.world.getEntity('faded')!.mesh!.material
    faded.transparent = true
    faded.opacity = 0
    t.world.getEntity('gone')!.destroy()
    expect(pick(0, 0, { locked: new Set(['held']) }).map((h) => h.entity!.id)).toEqual(['wall'])
    expect(pick().map((h) => h.entity!.id)).toEqual(['held', 'child', 'wall'])
  })

  it('clicks through the see-through pixels of a sprite to what is behind', async () => {
    const { t, pick } = await scene([{ id: 'tree', components: {} }, box('rock', -2)])
    // A sprite quad: its left half is drawn, its right half is empty.
    const texture = new DataTexture(new Uint8Array(2 * 1 * 4), 2, 1)
    rememberAlphaMask(texture, { width: 2, height: 1, alpha: new Uint8Array([255, 0]), flipY: false })
    const quad = new Mesh(new PlaneGeometry(4, 4), new MeshBasicMaterial({ map: texture, transparent: true }))
    quad.userData.spriteView = {}
    t.world.getEntity('tree')!.object3D.add(quad)
    t.world.root.updateMatrixWorld(true)
    // Just left of the middle lands on the drawn half, just right on the empty half.
    expect(pick(-0.02, 0).map((h) => h.entity!.id)).toEqual(['tree', 'rock'])
    expect(pick(0.02, 0).map((h) => h.entity!.id)).toEqual(['rock'])
  })

  it('keeps the ids of copies\x27 parts and says what made objects the game spawned', async () => {
    const { t, pick } = await scene([
      { id: 'crate-1', name: 'Crate', transform: { position: [0, 0, -1] }, components: { mesh: { shape: 'box' } } },
      { id: 'crate-1/lid', name: 'Lid', parent: 'crate-1', transform: { position: [0, 0, 1.5] }, components: { mesh: { shape: 'box' }, } },
    ])
    expect(pick().map((h) => h.entity!.id)).toEqual(['crate-1/lid', 'crate-1'])
    const arrow = t.game.spawn({ name: 'Arrow', transform: { position: [0, 0, 3] }, components: { mesh: { shape: 'box' } } })
    t.world.root.updateMatrixWorld(true)
    const [first] = pick()
    expect(first!.entity).toBe(arrow)
    const hit = pickHitOf(first!, t.world)
    expect(hit.inScene).toBe(false)
    expect(hit.madeBy).toEqual({ by: null })
  })
})

describe('backdrops: why a plain click goes through', () => {
  const layers: Layer2D[] = [defaultLayer({ id: 'sky', name: 'Sky', parallax: [0, 0] }), defaultLayer({ id: 'trees', name: 'Trees' }), defaultLayer({ id: 'world', name: 'World' }), defaultLayer({ id: 'leaves', name: 'Leaves' })]

  it('strongest first: set by hand (either way), the ground, a scenery layer, another layer than the player’s, most of the view', async () => {
    const { t, camera } = await sceneWith([
      { id: 'player', name: 'Player', layer: 'world', transform: { position: [3, 0, 0] }, components: { mesh: { shape: 'box' } } },
      box('marked', 0, { components: { mesh: { shape: 'box' }, backdrop: true } }),
      { id: 'part', parent: 'marked', transform: { position: [0, 0, 0] }, components: { mesh: { shape: 'box' } } },
      box('sky', 0, { layer: 'sky' }),
      box('tree', 0, { layer: 'trees' }),
      box('bush', 0, { layer: 'leaves' }),
      box('ledge', 0, { layer: 'world' }),
      box('hall', 0, { transform: { position: [0, 0, 0], scale: [60, 60, 1] } }),
      box('kept', 0, { transform: { position: [0, 0, 0], scale: [60, 60, 1] }, components: { mesh: { shape: 'box' }, backdrop: false } }),
    ], layers)
    t.world.root.updateMatrixWorld(true)
    const player = playerLayerOf(t.world)
    expect(player).toBe('world')
    const why = (id: string, withLayers = true) => backdropWhy(t.world.getEntity(id)!, camera, withLayers ? layers : null, withLayers ? player : null)
    expect(why('marked')).toBe('marked')
    expect(why('part')).toBe('marked')
    expect(why('sky')).toBe('layer')
    expect(why('tree')).toBe('behind')
    expect(why('bush')).toBe('behind')
    expect(why('ledge')).toBeNull()
    expect(why('hall', false)).toBe('cover')
    // "Make it clickable" (backdrop: false) wins over everything, also covering the view.
    expect(why('kept', false)).toBeNull()
    // A scene without layers: only what is set and the view.
    expect(why('tree', false)).toBeNull()
  })

  it('pick hits carry the reason to the editor', async () => {
    const { t, camera } = await scene([box('ground', 0, { components: { mesh: { shape: 'box' }, backdrop: true } })])
    const hits = pickWorld(t.world, camera, 0, 0, { max: 8, backdrops: true })
    expect(pickHitOf(hits[0]!, t.world)).toMatchObject({ id: 'ground', backdrop: true, backdropWhy: 'marked' })
  })

  it('what the camera holds counts by what is seen of it: a gun is clicked, a screen across the view is not', async () => {
    const eye = { id: 'eye', name: 'Eye', transform: { position: [0, 0, 10] }, components: { camera: {} } }
    const held = (id: string, transform: object) => ({ id, name: id, parent: 'eye', transform, components: { mesh: { shape: 'box' } } })
    const { t, camera } = await scene([
      eye,
      // Long and slanted: the box around it holds the camera, the thing itself fills a corner.
      held('gun', { position: [0.25, -0.4, -0.75], rotation: [35, 45, 0], scale: [0.08, 0.08, 2.2] }),
      held('visor', { position: [0, 0, -0.5], scale: [4, 4, 0.01] }),
      box('gun-on-floor', 0, { transform: { position: [0.25, -0.4, 9.25], rotation: [35, 45, 0], scale: [0.08, 0.08, 2.2] } }),
    ])
    const why = (id: string) => backdropWhy(t.world.getEntity(id)!, camera)
    expect(why('gun-on-floor')).toBe('cover')
    expect(why('gun')).toBeNull()
    expect(why('visor')).toBe('cover')
  })
})

// --- the game's UI ---------------------------------------------------------------------------------

/** A stand-in page: `stack` is what the browser would find under the point, front to back. */
function env(root: FakeElement, stack: FakeElement[], styles = new Map<FakeElement, UiStyleLike>(), names: Record<string, string> = {}): UiPickEnv {
  return {
    root: root as unknown as UiElementLike,
    elementsAt: () => stack as unknown as UiElementLike[],
    style: (e) => styles.get(e as unknown as FakeElement) ?? {},
    entityName: (id) => names[id] ?? null,
  }
}
const el = (parent: FakeElement, data: Record<string, string> = {}, rect = { left: 0, top: 0, width: 10, height: 10 }, text = '') => {
  const e = new FakeElement('div', rect)
  Object.assign(e.dataset, data)
  e.textContent = text
  parent.appendChild(e)
  return e
}

describe('picking the game\x27s UI', () => {
  it('finds the built-in parts of the HUD by their tags', () => {
    const restore = installFakeDom()
    try {
      const game = fakeGame()
      fakeUI(game)
      const root = game.ui
      const kit = root.children[0]!
      const hud = kit.children.find((c) => c.dataset.uiPart === 'hud')!
      const hearts = hud.children[0]!
      hud.rect = { left: 20, top: 16, width: 120, height: 40 }
      const hit = pickUi(env(root, [hearts, hud, kit, root], new Map([[hearts, { backgroundColor: '#ff0000' }]])), 30, 20)
      expect(hit).toMatchObject({ kind: 'part', part: 'hud', label: 'Hearts and counters', rect: { x: 20, y: 16, width: 120, height: 40 } })
      expect(hit!.text).toBeUndefined()
      // An empty layout box draws nothing: the point goes on to the world.
      expect(pickUi(env(root, [hearts, hud, kit, root]), 30, 20)).toBeNull()
    } finally {
      restore()
    }
  })

  it('says the words at the point, the thing clicked inside a layer that covers the view, and which shades only veil the world', () => {
    const root = new FakeElement('div', { left: 0, top: 0, width: 800, height: 450 })
    const layer = el(root, { uiOwner: 'cat', uiBehavior: 'DeskCat', uiIndex: '0' }, { left: 0, top: 0, width: 800, height: 450 })
    const bubble = el(layer, {}, { left: 200, top: 100, width: 160, height: 60 })
    const words = el(bubble, {}, { left: 210, top: 110, width: 140, height: 20 }, 'Not my sofa.')
    const shade = el(root, { uiDoc: 'ui/hud.ui.json', uiNode: 'weapon' }, { left: 400, top: 200, width: 400, height: 250 })
    const bar = el(root, { uiDoc: 'ui/hud.ui.json', uiNode: 'streak' }, { left: 10, top: 400, width: 100, height: 10 })
    const fades = 'radial-gradient(at 72% 68%, rgba(8, 9, 10, 0.72), rgba(8, 9, 10, 0) 70%)'
    const styles = new Map<FakeElement, UiStyleLike>([[bubble, { backgroundColor: '#fff' }], [shade, { backgroundImage: fades }], [bar, { backgroundImage: fades }]])

    const said = pickUi(env(root, [words, bubble, layer, root], styles), 220, 120)!
    expect(said).toMatchObject({ kind: 'code', behavior: 'DeskCat', said: ['Not my sofa.'], spot: { x: 200, y: 100, width: 160, height: 60 } })
    expect(said.veil).toBeUndefined()
    expect(pickUi(env(root, [shade, root], styles), 600, 300)).toMatchObject({ node: 'weapon', veil: true })
    // A small bar that fades at its ends is a thing on the screen.
    expect(pickUi(env(root, [bar, root], styles), 50, 405)!.veil).toBeUndefined()
  })

  it('names a card\x27s button by its setting, code-made UI by its maker, a UI document\x27s node, and skips faded or untagged things', () => {
    const root = new FakeElement('div', { left: 100, top: 50, width: 800, height: 450 })
    const backdrop = el(root)
    const card = el(backdrop, { uiPart: 'card', uiScreen: 'title' }, { left: 400, top: 200, width: 200, height: 160 })
    const start = el(card, { screenChoice: '0', uiParam: 'startText' }, { left: 450, top: 300, width: 100, height: 30 }, 'Start')
    const score = el(root, { uiOwner: 'game', uiBehavior: 'ScoreDisplay', uiIndex: '0' }, { left: 110, top: 60, width: 80, height: 20 }, 'Score 10')
    const shop = el(root, { uiDoc: 'ui/shop.ui.json' })
    const buy = el(shop, { uiNode: 'buy' }, { left: 300, top: 300, width: 50, height: 20 }, 'Buy')
    const fade = el(root, {}, { left: 0, top: 0, width: 800, height: 450 })
    const styles = new Map<FakeElement, UiStyleLike>([[backdrop, { backgroundImage: 'radial-gradient(#000, #111)' }], [fade, { backgroundColor: '#000', opacity: '0' }]])
    const names = { game: 'Game' }

    const button = pickUi(env(root, [fade, start, card, backdrop, root], styles, names), 360, 265)!
    expect(button).toMatchObject({ kind: 'part', part: 'card', screen: 'title', choice: 0, param: 'startText', text: 'Start', label: '“Start” button on the title screen' })
    expect(button.rect).toEqual({ x: 350, y: 250, width: 100, height: 30 })
    // The tags of the piece find it again (the editor's selected UI piece; its box is reported).
    expect(findUi(root as unknown as UiElementLike, button)).toBe(start)
    expect(sameRef(refOf(root as unknown as UiElementLike, start as unknown as UiElementLike), { part: 'card', screen: 'title', choice: 0, param: 'startText' })).toBe(true)
    expect(uiRectOf(root as unknown as UiElementLike, card as unknown as UiElementLike)).toEqual({ x: 300, y: 150, width: 200, height: 160 })

    expect(pickUi(env(root, [score, root], styles, names), 20, 15)).toMatchObject({ kind: 'code', owner: 'game', behavior: 'ScoreDisplay', index: 0, label: 'UI made by ScoreDisplay on “Game”' })
    expect(pickUi(env(root, [buy, shop, root], styles, names), 210, 255)).toMatchObject({ kind: 'node', doc: 'ui/shop.ui.json', node: 'buy', text: 'Buy' })
    // The backdrop behind a card draws but is not a piece: what is behind it is the world.
    expect(pickUi(env(root, [backdrop, root], styles, names), 5, 5)).toBeNull()
    // The whole piece each is part of (a first click selects it): the card, and the document's top-level node.
    expect(button.outer).toEqual({ part: 'card', label: 'The title screen', rect: { x: 300, y: 150, width: 200, height: 160 } })
    const panel = el(shop, { uiNode: 'panel' }, { left: 280, top: 280, width: 200, height: 100 })
    const sell = el(panel, { uiNode: 'sell' }, { left: 300, top: 330, width: 50, height: 20 }, 'Sell')
    expect(pickUi(env(root, [sell, panel, shop, root], styles, names), 210, 285)).toMatchObject({ node: 'sell', outer: { node: 'panel', rect: { x: 180, y: 230, width: 200, height: 100 } } })
    expect(pickUi(env(root, [buy, shop, root], styles, names), 210, 255)!.outer).toBeUndefined()
    // A wrapper with no size of its own is as big as what is in it; a piece that is not shown now has no box.
    card.rect = { left: 0, top: 0, width: 800, height: 0 }
    expect(uiRectOf(root as unknown as UiElementLike, card as unknown as UiElementLike)).toEqual({ x: 350, y: 250, width: 100, height: 30 })
    card.rect = start.rect = { left: 0, top: 0, width: 0, height: 0 }
    expect(uiRectOf(root as unknown as UiElementLike, card as unknown as UiElementLike)).toBeNull()
  })
})
