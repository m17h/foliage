/**
 * `game.screens` in a running (headless) game: opening, closing and pausing;
 * buttons' actions; events; data; GameRules' cards drawn from documents
 * (made with "make this screen my own"), with the built-in card as before when
 * the file is missing; the UiScreen behavior; Hud's layout.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { serializeUiDoc, type UiDoc } from '@shared/ui-doc/format'
import { ownScreen } from '@shared/ui-doc/own'
import { uiTemplate } from '@shared/ui-doc/templates'
import { createTestGame, type TestGame } from '../testing'
import { inventoryOf } from '../gameplay'
import { screensOf } from './screens'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const files = (docs: Record<string, UiDoc>) => new Map(Object.entries(docs).map(([path, doc]) => [path, new TextEncoder().encode(serializeUiDoc(doc))]))
const scene = (behaviors: Record<string, unknown>, more: unknown[] = []) => ({
  format: 'foliage.scene',
  name: 'Test',
  mode: '2d',
  gravity: [0, 0, 0],
  entities: [{ id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5 }, behaviors } }, ...more],
})
/** Lets loading (promises) and a few frames happen. */
async function settle(steps = 3): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  t!.step(steps)
}

describe('game.screens', () => {
  it('opens a screen (pausing the game), runs its buttons, and closes (resuming)', async () => {
    t = await createTestGame(scene({}), [], { files: files({ 'ui/shop.ui.json': uiTemplate('shop') }) })
    const heard: unknown[] = []
    t.game.screens.on('buy', (e) => heard.push(e))
    inventoryOf(t.game).add('coins', 20)
    await t.game.screens.open('shop')
    expect(t.game.screens.shown).toEqual(['ui/shop.ui.json'])
    expect(t.game.paused).toBe(true)
    t.step(20)
    expect(screensOf(t.game)!.press('ui/shop.ui.json', 'buy-potion')).toBe(true)
    expect(heard).toEqual([{ file: 'ui/shop.ui.json', node: 'buy-potion', payload: 'potion' }])
    expect(t.game.screens.node('ui/shop.ui.json', 'coins')!.text).toBe('20')
    screensOf(t.game)!.press('ui/shop.ui.json', 'close')
    expect(t.game.screens.isOpen('ui/shop.ui.json')).toBe(false)
    expect(t.game.paused).toBe(false)
  })

  it('forgets a file that went without a warning (an undo of “make it my own”), and reads it again when it comes back', async () => {
    const map = files({ 'ui/shop.ui.json': uiTemplate('shop') }) as Map<string, Uint8Array>
    t = await createTestGame(scene({}), [], { files: map })
    await t.game.screens.open('shop')
    screensOf(t.game)!.press('ui/shop.ui.json', 'close')
    const before = t.warnings.length
    map.delete('ui/shop.ui.json')
    screensOf(t.game)!.reload('ui/shop.ui.json')
    await settle()
    expect(t.warnings.slice(before)).toEqual([])
    await expect(t.game.screens.open('ui/shop.ui.json')).rejects.toThrow(/not in the project/)
    map.set('ui/shop.ui.json', new TextEncoder().encode(serializeUiDoc(uiTemplate('shop'))))
    await t.game.screens.open('ui/shop.ui.json')
    expect(t.game.screens.shown).toEqual(['ui/shop.ui.json'])
  })

  it('keeps a document the editor just handed over while its file is on the way (undo, then redo at once)', async () => {
    const map = files({ 'ui/shop.ui.json': uiTemplate('shop') }) as Map<string, Uint8Array>
    t = await createTestGame(scene({}), [], { files: map })
    await t.game.screens.open('shop')
    const screens = screensOf(t.game)!
    screens.press('ui/shop.ui.json', 'close')
    const before = t.warnings.length
    // The undo took the file away; the redo's document comes before the news of that.
    map.delete('ui/shop.ui.json')
    screens.replaceDoc('ui/shop.ui.json', uiTemplate('shop'))
    screens.reload('ui/shop.ui.json')
    await settle()
    await t.game.screens.open('ui/shop.ui.json')
    expect(t.game.screens.shown).toEqual(['ui/shop.ui.json'])
    expect(t.warnings.slice(before)).toEqual([])
  })

  it('a missing or broken file is refused with what is wrong', async () => {
    t = await createTestGame(scene({}), [], { files: new Map([['ui/bad.ui.json', new TextEncoder().encode('{"format":"foliage.ui","version":1,"nodes":[{"id":"x","type":"text","text":"{alert(1)}"}]}')]]) })
    await expect(t.game.screens.open('ui/none.ui.json')).rejects.toThrow(/not in the project/)
    await expect(t.game.screens.open('ui/bad.ui.json')).rejects.toThrow(/never code/)
    expect(t.game.screens.shown).toEqual([])
  })

  it('settings and data: sliders write, data paths read what code set', async () => {
    t = await createTestGame(scene({}), [], { files: files({ 'ui/settings.ui.json': uiTemplate('settings'), 'ui/dialog.ui.json': uiTemplate('dialog') }) })
    await t.game.screens.open('ui/settings.ui.json')
    t.step(20)
    screensOf(t.game)!.press('ui/settings.ui.json', 'music', 0.3)
    expect(t.game.settings.volume('music')).toBeCloseTo(0.3)
    t.game.screens.close()
    await t.game.screens.open('ui/dialog.ui.json', { data: { speaker: 'Ada', line: 'Hello' } })
    expect(t.game.screens.node('ui/dialog.ui.json', 'speaker')!.text).toBe('Ada')
    t.game.screens.node('ui/dialog.ui.json', 'line')!.text = 'Changed by code'
    expect(t.game.screens.node('ui/dialog.ui.json', 'line')!.text).toBe('Changed by code')
  })

  it('the UiScreen behavior shows its screen at the start; links open, close and toggle it', async () => {
    t = await createTestGame(scene({ UiScreen: { file: 'ui/hud-panel.ui.json', shows: 'always' } }, [{ id: 'shop', name: 'Shop', components: { behaviors: { UiScreen: { file: 'ui/shop.ui.json', shows: 'links' } } } }]), [], { files: files({ 'ui/hud-panel.ui.json': uiTemplate('hud-panel'), 'ui/shop.ui.json': uiTemplate('shop') }) })
    await settle()
    expect(t.game.screens.shown).toEqual(['ui/hud-panel.ui.json'])
    expect(t.game.paused).toBe(false)
    const shop = t.world.getEntity('shop')!.get('UiScreen') as { toggle(): void; close(): void }
    shop.toggle()
    await settle()
    expect(t.game.screens.isOpen('ui/shop.ui.json')).toBe(true)
    shop.close()
    expect(t.game.screens.isOpen('ui/shop.ui.json')).toBe(false)
    t.world.getEntity('cam')!.destroy()
    expect(t.game.screens.shown).toEqual([])
  })
})

describe('GameRules with its cards as UI documents', () => {
  const rules = () => t!.world.getEntity('cam')!.get('GameRules') as unknown as { state: string }

  it('the title card from "make this screen my own": Start starts the game through the rules', async () => {
    const title = ownScreen('title', { rules: { title: true }, hud: null, style: null, projectName: 'Test' })
    t = await createTestGame(scene({ GameRules: { goal: 'none', title: true, titleScreen: 'ui/title.ui.json' } }), [], { files: files({ 'ui/title.ui.json': title }) })
    await settle()
    expect(rules().state).toBe('title')
    expect(t.game.screens.shown).toEqual(['ui/title.ui.json'])
    expect(t.game.screens.node('ui/title.ui.json', 'start')!.visible).toBe(true)
    t.step(20)
    // Enter goes to the document's buttons, not to the built-in card's (game.screens reads the keys).
    screensOf(t.game)!.press('ui/title.ui.json', 'start')
    expect(rules().state).toBe('playing')
    expect(t.game.time.scale).toBe(1)
    expect(t.game.screens.shown).toEqual([])
  })

  it('the title card as a document starts the game as it appears', async () => {
    const title = ownScreen('title', { rules: { title: true }, hud: null, style: null, projectName: 'Test' })
    t = await createTestGame(scene({ GameRules: { goal: 'none', title: true, titleScreen: 'ui/title.ui.json' } }), [], { files: files({ 'ui/title.ui.json': title }) })
    await settle()
    t.step(1)
    screensOf(t.game)!.press('ui/title.ui.json', 'start')
    expect(rules().state).toBe('playing')
  })

  it('a pause screen file: Esc opens it, its Resume (and its back) resume the game', async () => {
    const pause = ownScreen('pause', { rules: {}, hud: null, style: null, projectName: 'Test' })
    t = await createTestGame(scene({ GameRules: { goal: 'none', pauseMenu: 'on', pauseScreen: 'ui/pause.ui.json' } }), [], { files: files({ 'ui/pause.ui.json': pause }) })
    await settle()
    ;(rules() as unknown as { pause(): void }).pause()
    await settle()
    expect(t.game.paused).toBe(true)
    expect(t.game.screens.shown).toEqual(['ui/pause.ui.json'])
    t.step(20)
    screensOf(t.game)!.press('ui/pause.ui.json', 'resume')
    expect(t.game.paused).toBe(false)
    expect(t.game.screens.shown).toEqual([])
  })

  it('a Quit button on one’s own game-over screen goes back to the title', async () => {
    const over = ownScreen('pause', { rules: { title: true }, hud: null, style: null, projectName: 'Test' })
    t = await createTestGame(scene({ GameRules: { goal: 'none', title: true, loseScreen: 'ui/over.ui.json' } }), [], { files: files({ 'ui/over.ui.json': over }) })
    await settle()
    t.step(20)
    t.input.applySynthetic([{ kind: 'key', code: 'Enter', down: true }])
    t.step(1)
    t.input.applySynthetic([{ kind: 'key', code: 'Enter', down: false }])
    t.step(1)
    expect(rules().state).toBe('playing')
    ;(rules() as unknown as { lose(): void }).lose()
    t.step(120)
    await settle()
    expect(t.game.screens.shown).toEqual(['ui/over.ui.json'])
    screensOf(t.game)!.press('ui/over.ui.json', 'quit')
    await settle()
    expect(rules().state).toBe('title')
  })

  it('made one’s own while the title shows (the editor’s paused game): the card turns into the document at once, and back on undo', async () => {
    const title = ownScreen('title', { rules: { title: true }, hud: null, style: null, projectName: 'Test' })
    t = await createTestGame(scene({ GameRules: { goal: 'none', title: true } }), [], { files: files({ 'ui/title.ui.json': title }) })
    await settle()
    expect(rules().state).toBe('title')
    expect(t.game.screens.shown).toEqual([])
    // The editor sends the document first (set-ui-doc), then the setting that names it.
    expect(screensOf(t.game)!.replaceDoc('ui/title.ui.json', title)).toBe(true)
    t.world.editParams('cam', 'GameRules', { goal: 'none', title: true, titleScreen: 'ui/title.ui.json' })
    await settle()
    expect(t.game.screens.shown).toEqual(['ui/title.ui.json'])
    expect(rules().state).toBe('title')
    // A hand edit of the document reaches what shows.
    const moved = { ...title, nodes: [{ ...title.nodes[0]!, place: { at: 'top' as const, x: 0, y: 0, size: 1.5 } }] }
    expect(screensOf(t.game)!.replaceDoc('ui/title.ui.json', moved)).toBe(true)
    expect(screensOf(t.game)!.replaceDoc('ui/title.ui.json', { format: 'foliage.ui', version: 1, nodes: [{ id: 'x', type: 'text' }] })).toBe(false)
    t.world.editParams('cam', 'GameRules', { goal: 'none', title: true })
    await settle()
    expect(t.game.screens.shown).toEqual([])
    expect(rules().state).toBe('title')
  })

  it('a missing screen file: the built-in card shows as before', async () => {
    t = await createTestGame(scene({ GameRules: { goal: 'none', title: true, titleScreen: 'ui/missing.ui.json' } }))
    await settle()
    expect(rules().state).toBe('title')
    expect(t.game.screens.shown).toEqual([])
    expect(t.warnings.join(' ') + '').toBeDefined()
    t.step(20)
    t.input.applySynthetic([{ kind: 'key', code: 'Enter', down: true }])
    t.step(1)
    t.input.applySynthetic([{ kind: 'key', code: 'Enter', down: false }])
    t.step(1)
    expect(rules().state).toBe('playing')
  })

  it('without screen files nothing changes: no documents open', async () => {
    t = await createTestGame(scene({ GameRules: { goal: 'none', title: true }, Hud: {} }))
    await settle()
    expect(t.game.screens.shown).toEqual([])
  })

  it('Hud with a layout shows the document instead of its hearts and counters', async () => {
    const hud = ownScreen('hud', { rules: null, hud: {}, style: null, projectName: 'Test' })
    t = await createTestGame(scene({ Hud: { layout: 'ui/hud.ui.json' } }), [], { files: files({ 'ui/hud.ui.json': hud }) })
    await settle()
    expect(t.game.screens.shown).toEqual(['ui/hud.ui.json'])
    expect(t.game.paused).toBe(false)
  })

  it('keys: "move" shows the move action (a HUD controls line), "choose" the menu keys for up and down', async () => {
    t = await createTestGame(scene({}))
    const keys = (name: string) => screensOf(t!.game)!.keyNames(name)
    expect([keys('move'), keys('jump'), keys('choose'), keys('pick')]).toEqual([['WASD'], ['Space'], ['↑ ↓'], ['Space', 'Enter']])
    // A controller: its stick moves, the D-pad picks in menus.
    const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })) }
    t.input.updateGamepads([pad])
    t.step(1)
    expect([keys('move'), keys('choose')]).toEqual([['Left stick'], ['D-pad']])
    // Controls without a move action: the menus' arrows, as before.
    t.input.updateGamepads([])
    t.input.setControls({ ...t.input.controlsDoc, actions: t.input.controlsDoc.actions.filter((a) => a.id !== 'move') })
    t.input.setReal('KeyA', true)
    t.step(1)
    expect(keys('move')).toEqual(['↑ ↓'])
  })
})
