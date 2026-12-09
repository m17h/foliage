/**
 * The player's settings (G6): kept between plays apart from saved progress,
 * the player's own keys (rebinding, conflicts, reset, stale choices), hints
 * that follow them, volumes on the sound groups, the Settings screen's keys
 * (GameRules' pause menu and title card) and projects made before it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONTROLS, type ControlsDoc } from '@shared/controls'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { createTestGame, type TestGame } from './testing'
import { InputState } from './input'
import { controlsHint, fillHint, gameplayUI, newGame, SettingsMenu, shakingAmount, type ScreenSpec } from './gameplay'
import { emptySettings, parseSettings, rebind, SETTINGS_FORMAT, settingsKey, SettingsStore, withPlayerBindings, type FullscreenControl } from './settings'
import { memoryBackend, saveKey } from './save'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }

function topDown(rules: Record<string, unknown> | null, extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: [0, 0, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625 }, behaviors: rules ? { GameRules: rules } : {} } },
      { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: {}, Health: { max: 3 } } } },
      ...extra,
    ],
  }
}

function sideView(rules: Record<string, unknown> | null) {
  return {
    format: 'foliage.scene',
    name: 'Side',
    mode: '2d',
    gravity: [0, -30, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625 }, behaviors: rules ? { GameRules: rules } : {} } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -1, 0] }, components: { body: { kind: 'static' }, collider: { shape: 'box', size: [40, 1, 1] } } },
      { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {}, Health: { max: 3 } } } },
    ],
  }
}

const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])
/** A tap, then a few frames so menus' guards pass. */
const press = (code: string, after = 8) => {
  key(code, true)
  t!.step(1)
  key(code, false)
  t!.step(after)
}
type Rules = { state: string; menuOpen: boolean; howToPlay: { controls: { keys: string; label: string }[] } }
const rules = () => t!.world.getEntity('cam')!.get('GameRules') as unknown as Rules
/** Records every screen the headless UI is asked to show. */
function screens(): ScreenSpec[] {
  const shown: ScreenSpec[] = []
  const ui = gameplayUI(t!.game) as unknown as { showScreen: (s: ScreenSpec) => void }
  ui.showScreen = (s) => shown.push(JSON.parse(JSON.stringify(s)) as ScreenSpec)
  return shown
}
const last = (shown: ScreenSpec[]) => shown[shown.length - 1]!
/** Moves the pick of the screen shown to the choice labelled `label`, then takes it. */
function choose(shown: ScreenSpec[], label: string) {
  const at = last(shown).choices.indexOf(label)
  expect(at, `"${label}" in ${JSON.stringify(last(shown).choices)}`).toBeGreaterThanOrEqual(0)
  let guard = 20
  while (last(shown).selected !== at && guard-- > 0) press('ArrowDown')
  expect(last(shown).selected).toBe(at)
  press('Enter')
}

describe('settings storage', () => {
  it('reads what it wrote, and anything broken, foreign or newer as no settings', () => {
    const backend = memoryBackend()
    const store = new SettingsStore(backend, () => {})
    store.record.volumes.music = 0.4
    store.record.bindings['jump:keyboard'] = { from: ['Space'], to: ['KeyK'] }
    store.record.values.subtitles = true
    expect(store.write()).toBe(true)
    const again = new SettingsStore(backend, () => {})
    expect(again.record.volumes.music).toBe(0.4)
    expect(again.record.bindings['jump:keyboard']).toEqual({ from: ['Space'], to: ['KeyK'] })
    expect(again.record.values.subtitles).toBe(true)

    const warnings: string[] = []
    for (const text of ['not json', '{"format":"other"}', JSON.stringify({ format: SETTINGS_FORMAT, version: 0 })]) {
      const s = new SettingsStore(memoryBackend(text), (m) => warnings.push(m))
      expect(s.problem).toBe('broken')
      expect(s.record).toEqual(emptySettings())
    }
    expect(new SettingsStore(memoryBackend(JSON.stringify({ format: SETTINGS_FORMAT, version: 99 })), () => {}).problem).toBe('newer')
    expect(warnings.length).toBe(3)
    // Values out of range are clamped; bad slots and codes are dropped (an empty choice: the action has none).
    const parsed = parseSettings(JSON.stringify({ format: SETTINGS_FORMAT, version: 1, volumes: { master: 3, music: -1, bogus: 0.5 }, bindings: { 'jump:keyboard': { from: [], to: ['KeyK'] }, 'Bad:x': { from: [], to: ['A'] }, 'dodge:gamepad': { from: [], to: [] } } }))
    expect(parsed.ok && parsed.record.volumes).toEqual({ master: 1, music: 0 })
    expect(parsed.ok && Object.keys(parsed.record.bindings)).toEqual(['jump:keyboard', 'dodge:gamepad'])
  })

  it('lives under its own key, beside the save’s', () => {
    expect(settingsKey('My Game', 'abc')).toBe('foliage.settings:id:abc')
    expect(settingsKey('My Game')).toBe('foliage.settings:My Game')
    expect(settingsKey('My Game', 'abc')).not.toBe(saveKey('My Game', 'abc'))
  })

  it('a new game and clearing the save keep the settings; they are back on the next play', async () => {
    t = await createTestGame(topDown({ goal: 'none', save: 'on' }))
    t.step(3)
    t.game.settings.setVolume('music', 0.3)
    t.game.settings.rebind('jump', 'KeyK')
    t.game.settings.set('subtitles', false)
    t.game.save.write()
    expect(t.saved.text).not.toBeNull()
    newGame(t.game)
    t.game.save.clear()
    expect(t.saved.text).toBeNull()
    const kept = t.settingsSaved.text
    expect(kept).toContain('KeyK')
    // Settings never go into the save.
    t.game.save.write()
    expect(t.saved.text).not.toContain('KeyK')
    t.dispose()
    t = await createTestGame(topDown({ goal: 'none' }), [], { settings: kept })
    t.step(2)
    expect(t.game.settings.volume('music')).toBeCloseTo(0.3)
    expect(t.game.sound.volumes.music).toBeCloseTo(0.3)
    expect(t.game.settings.get('subtitles', true)).toBe(false)
    expect(t.game.input.hint('jump', 'keyboard')).toBe('K')
  })
})

describe('the player’s keys', () => {
  const base: ControlsDoc = DEFAULT_CONTROLS

  it('changes a keyboard key and a controller button apart', () => {
    let b = rebind(base, {}, 'jump', 'KeyK')
    expect(b.ok).toBe(true)
    let doc = withPlayerBindings(base, b.bindings)
    expect(doc.actions.find((a) => a.id === 'jump')!.bindings).toEqual(['KeyK', 'GamepadA'])
    b = rebind(base, b.bindings, 'jump', 'GamepadY')
    doc = withPlayerBindings(base, b.bindings)
    expect(doc.actions.find((a) => a.id === 'jump')!.bindings).toEqual(['KeyK', 'GamepadY'])
    // The controls as the game has them are untouched.
    expect(base.actions.find((a) => a.id === 'jump')!.bindings).toEqual(['Space', 'GamepadA'])
  })

  it('a key another action has swaps, and says so', () => {
    const b = rebind(base, {}, 'jump', 'KeyE')
    expect(b.ok).toBe(true)
    expect(b.swapped).toEqual({ action: 'interact' })
    expect(b.message).toMatch(/Interact/)
    const doc = withPlayerBindings(base, b.bindings)
    expect(doc.actions.find((a) => a.id === 'jump')!.bindings).toEqual(['KeyE', 'GamepadA'])
    expect(doc.actions.find((a) => a.id === 'interact')!.bindings).toEqual(['Space', 'GamepadX'])
    // Controller buttons swap with controller buttons only.
    const p = rebind(base, b.bindings, 'jump', 'GamepadX')
    const pd = withPlayerBindings(base, p.bindings)
    expect(pd.actions.find((a) => a.id === 'interact')!.bindings).toEqual(['Space', 'GamepadA'])
    expect(pd.actions.find((a) => a.id === 'jump')!.bindings).toEqual(['KeyE', 'GamepadX'])
  })

  it('a direction’s way takes a key; it swaps with buttons and other ways', () => {
    let b = rebind(base, {}, 'move', 'KeyI', 'up')
    let move = withPlayerBindings(base, b.bindings).actions.find((a) => a.id === 'move')!
    expect(move.bindings[0]).toEqual({ type: 'keys', up: 'KeyI', down: 'KeyS', left: 'KeyA', right: 'KeyD' })
    // The arrow keys stay as they are.
    expect(move.bindings[1]).toEqual(DEFAULT_CONTROLS.actions[0]!.bindings[1])
    b = rebind(base, b.bindings, 'move', 'KeyS', 'up')
    move = withPlayerBindings(base, b.bindings).actions.find((a) => a.id === 'move')!
    expect(move.bindings[0]).toMatchObject({ up: 'KeyS', down: 'KeyI' })
    // Jump onto the up key: up takes jump's Space.
    const j = rebind(base, {}, 'jump', 'KeyW')
    const doc = withPlayerBindings(base, j.bindings)
    expect(doc.actions.find((a) => a.id === 'move')!.bindings[0]).toMatchObject({ up: 'Space' })
    expect(rebind(base, {}, 'move', 'GamepadY', 'up').ok).toBe(false)
  })

  it('keeps the menu’s keys and the pause action', () => {
    for (const code of ['Escape', 'GamepadStart', 'F11']) expect(rebind(base, {}, 'jump', code).ok).toBe(false)
    expect(rebind(base, {}, 'pause', 'KeyP').ok).toBe(false)
    const own: ControlsDoc = { ...base, actions: base.actions.map((a) => (a.id === 'pause' ? ({ ...a, bindings: ['KeyP', 'Escape', 'GamepadStart'] } as typeof a) : a)) }
    const r = rebind(own, {}, 'jump', 'KeyP')
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/Pause/)
  })

  it('choosing the game’s own key again forgets the choice; a default the game changed drops it', () => {
    const b = rebind(base, {}, 'jump', 'KeyK')
    expect(Object.keys(rebind(base, b.bindings, 'jump', 'Space').bindings)).toEqual([])
    // The game's maker moved jump to J: the player's K (made against Space) no longer applies.
    const changed: ControlsDoc = { ...base, actions: base.actions.map((a) => (a.id === 'jump' ? ({ ...a, bindings: ['KeyJ', 'GamepadA'] } as typeof a) : a)) }
    expect(withPlayerBindings(changed, b.bindings).actions.find((a) => a.id === 'jump')!.bindings).toEqual(['KeyJ', 'GamepadA'])
  })

  it('input reads the new keys; new controls from the editor keep them', () => {
    const input = new InputState()
    const b = rebind(base, {}, 'jump', 'KeyK')
    input.setControlsLayer((doc) => withPlayerBindings(doc, b.bindings))
    input.setReal('KeyK', true)
    input.beginFrame(1 / 60)
    expect(input.pressed('jump')).toBe(true)
    input.endFrame()
    input.setReal('KeyK', false)
    input.setReal('Space', true)
    input.beginFrame(1 / 60)
    expect(input.pressed('jump')).toBe(false)
    input.endFrame()
    // The editor sends its controls (an edit while playing): the player's key stays on top.
    input.setControls({ ...base, actions: [...base.actions] })
    expect(input.controlsDoc.actions.find((a) => a.id === 'jump')!.bindings[0]).toBe('KeyK')
    expect(input.baseControlsDoc.actions.find((a) => a.id === 'jump')!.bindings[0]).toBe('Space')
  })

  it('reset gives back the game’s own keys, and the settings say so', async () => {
    t = await createTestGame(topDown({ goal: 'none' }))
    t.step(2)
    t.game.settings.rebind('jump', 'KeyK')
    t.game.settings.rebind('interact', 'GamepadY')
    expect(t.game.input.hint('jump', 'keyboard')).toBe('K')
    t.game.settings.resetControls()
    expect(t.game.input.hint('jump', 'keyboard')).toBe('Space')
    expect(t.game.input.hint('interact', 'gamepad')).toBe('X')
    expect(JSON.parse(t.settingsSaved.text!).bindings).toEqual({})
  })
})

describe('hints follow the player’s keys', () => {
  it('the controls hint, a hand-written hint and GameRules’ how to play', async () => {
    t = await createTestGame(sideView({ goal: 'none', help: true }))
    t.step(5)
    const before = controlsHint(t.game, 'keyboard')
    expect(before.find((c) => c.label === 'Jump')!.keys).toBe('Space')
    t.game.settings.rebind('jump', 'KeyK')
    t.game.settings.rebind('move', 'KeyJ', 'left')
    const after = controlsHint(t.game, 'keyboard')
    expect(after.find((c) => c.label === 'Jump')!.keys).toBe('K')
    expect(after.find((c) => c.label === 'Move')!.keys).toBe('J D')
    expect(fillHint(t.game, 'Press {jump} to jump', 'keyboard')).toBe('Press K to jump')
    expect(rules().howToPlay.controls.find((c) => c.label === 'Jump')!.keys).toBe('K')
    t.game.settings.rebind('jump', 'GamepadY')
    expect(controlsHint(t.game, 'gamepad').find((c) => c.label === 'Jump')!.keys).toBe('Y')
  })
})

describe('volumes', () => {
  it('apply to the sound groups at once and as the game starts', async () => {
    t = await createTestGame(topDown(null))
    t.game.settings.setVolume('master', 0.5)
    t.game.settings.setVolume('effects', 0.2)
    expect(t.game.sound.volumes.master).toBe(0.5)
    expect(t.game.sound.volumes.effects).toBe(0.2)
    expect(t.game.settings.volume('effects')).toBe(0.2)
    expect(() => t!.game.settings.setVolume('loud' as 'master', 1)).toThrow(/group/)
    t.game.settings.reset()
    expect(t.game.sound.volumes.master).toBe(1)
    expect(t.game.settings.volume('effects')).toBe(1)
  })
})

describe('the Settings screen', () => {
  it('opens from the pause menu: volumes, controls with a key to rebind, conflicts, reset, back', async () => {
    t = await createTestGame(topDown({ goal: 'none' }))
    const shown = screens()
    t.step(10)
    press('Escape')
    expect(rules().menuOpen).toBe(true)
    expect(last(shown).choices).toEqual(['Resume', 'Restart level', 'How to play', 'Settings'])
    choose(shown, 'Settings')
    expect(last(shown).kind).toBe('settings')
    expect(last(shown).choices).toEqual(['Master volume', 'Music', 'Effects', 'Shaking and flashing', 'Controls', 'Back'])
    // Left lowers the master volume a step; right raises it again.
    press('ArrowLeft')
    expect(t.game.settings.volume('master')).toBeCloseTo(0.9)
    expect(last(shown).rows![0]).toMatchObject({ value: '90%' })
    press('ArrowRight')
    expect(t.game.settings.volume('master')).toBe(1)
    // Effects sets every group but the music.
    press('ArrowDown')
    press('ArrowDown')
    press('ArrowLeft')
    press('ArrowLeft')
    for (const g of ['effects', 'ambience', 'voices', 'interface'] as const) expect(t.game.sound.volumes[g]).toBeCloseTo(0.8)
    expect(t.game.sound.volumes.music).toBe(1)
    // Shaking and flashing: full, right to less and off (kept with the settings), left back; the follow camera reads it.
    press('ArrowDown')
    expect(last(shown).rows![3]).toMatchObject({ value: 'Full' })
    press('ArrowRight')
    expect(t.game.settings.get('shaking')).toBe('less')
    expect(shakingAmount(t.game)).toBeCloseTo(0.3)
    press('ArrowRight')
    expect(last(shown).rows![3]).toMatchObject({ value: 'Off' })
    expect(shakingAmount(t.game)).toBe(0)
    press('ArrowRight')
    expect(t.game.settings.get('shaking')).toBe('off')
    press('ArrowLeft')
    press('ArrowLeft')
    expect(last(shown).rows![3]).toMatchObject({ value: 'Full' })
    expect(shakingAmount(t.game)).toBe(1)
    // Controls: the character's actions, with their keys on both devices.
    choose(shown, 'Controls')
    expect(last(shown).kind).toBe('controls')
    const labels = last(shown).choices
    expect(labels).toContain('Move up')
    expect(labels).toContain('Primary action')
    expect(labels).not.toContain('Pause')
    expect(labels).not.toContain('Look')
    expect(labels.slice(-2)).toEqual(['Reset to defaults', 'Back'])
    const sprint = labels.indexOf('Sprint')
    expect(last(shown).rows![sprint]!.keys).toEqual(['Shift', 'LS'])
    // Rebind sprint: wait for a key, then K.
    choose(shown, 'Sprint')
    expect(last(shown).note).toMatch(/Press a key/)
    t.step(15)
    press('KeyK')
    expect(t.game.input.hint('sprint', 'keyboard')).toBe('K')
    expect(last(shown).rows![sprint]!.keys![0]).toBe('K')
    // Esc while waiting cancels; the key stays.
    press('Enter')
    t.step(15)
    press('Escape')
    expect(t.game.input.hint('sprint', 'keyboard')).toBe('K')
    expect(last(shown).kind).toBe('controls')
    // A key another action has: they swap, and the note says so.
    press('Enter')
    t.step(15)
    press('KeyE')
    expect(t.game.input.hint('sprint', 'keyboard')).toBe('E')
    expect(t.game.input.hint('interact', 'keyboard')).toBe('K')
    expect(last(shown).note).toMatch(/Interact/)
    // A controller button for the same row.
    press('Enter')
    t.step(15)
    press('GamepadY')
    expect(t.game.input.hint('sprint', 'gamepad')).toBe('Y')
    choose(shown, 'Reset to defaults')
    expect(t.game.input.hint('sprint', 'keyboard')).toBe('Left Shift')
    expect(t.game.input.hint('interact', 'keyboard')).toBe('E')
    // Back twice: to the settings page (on Controls), then the pause menu (on Settings).
    press('Escape')
    expect(last(shown).kind).toBe('settings')
    expect(last(shown).choices[last(shown).selected]).toBe('Controls')
    press('Backspace')
    expect(last(shown).kind).toBe('pause')
    expect(last(shown).choices[last(shown).selected]).toBe('Settings')
    expect(t.game.paused).toBe(true)
    press('Escape')
    expect(t.game.paused).toBe(false)
  })

  it('is on the title card, and comes back to it', async () => {
    t = await createTestGame(topDown({ goal: 'none', title: true }))
    const shown = screens()
    t.step(20)
    expect(last(shown).kind).toBe('title')
    expect(last(shown).choices).toEqual(['Start', 'Settings'])
    choose(shown, 'Settings')
    expect(last(shown).kind).toBe('settings')
    press('Escape')
    expect(last(shown).kind).toBe('title')
    expect(last(shown).choices[last(shown).selected]).toBe('Settings')
    expect(rules().state).toBe('title')
  })

  it('switches full screen where the game can, and hides it where it can’t', async () => {
    let on = false
    const fullscreen: FullscreenControl = {
      available: true,
      get on() {
        return on
      },
      async set(next) {
        on = next
        return true
      },
    }
    t = await createTestGame(topDown({ goal: 'none' }), [], { fullscreen })
    const shown = screens()
    t.step(10)
    press('Escape')
    choose(shown, 'Settings')
    expect(last(shown).choices).toContain('Full screen')
    choose(shown, 'Full screen')
    await Promise.resolve()
    expect(on).toBe(true)
    press('ArrowLeft')
    expect(on).toBe(false)
    t.dispose()
    // Play in the editor (and tests): no full screen row.
    t = await createTestGame(topDown({ goal: 'none' }))
    const again = screens()
    t.step(10)
    press('Escape')
    choose(again, 'Settings')
    expect(last(again).choices).not.toContain('Full screen')
  })

  it('works with a controller: the d-pad, A, B and the stick', async () => {
    t = await createTestGame(topDown({ goal: 'none' }))
    const shown = screens()
    t.step(10)
    const menu = new SettingsMenu(t.game, { accent: '#fff', backdrop: '#000', close: () => {} })
    menu.show()
    expect(menu.selected).toBe(0)
    t.game.pause()
    const pad = (code: string) => {
      key(code, true)
      t!.step(1)
      menu.frame(1 / 60)
      key(code, false)
      t!.step(1)
      menu.frame(0.2)
    }
    menu.frame(0.2)
    pad('GamepadDown')
    expect(menu.selected).toBe(1)
    pad('GamepadLeft')
    expect(t.game.settings.volume('music')).toBeCloseTo(0.9)
    pad('GamepadB')
    expect(last(shown).kind).toBe('settings')
  })
})

describe('projects made before Settings', () => {
  it('get it in the pause menu with nothing else changed; it can be turned off', async () => {
    t = await createTestGame(topDown({ goal: 'none', title: true, save: 'on' }))
    const shown = screens()
    t.step(20)
    expect(last(shown).choices).toEqual(['Start', 'Settings'])
    press('Enter')
    expect(rules().state).toBe('playing')
    press('Escape')
    expect(last(shown).choices).toEqual(['Resume', 'Restart level', 'How to play', 'Settings', 'Quit to title'])
    // How to play keeps its place (Back lands on it).
    choose(shown, 'How to play')
    press('Escape')
    expect(last(shown).choices[last(shown).selected]).toBe('How to play')
    t.dispose()
    t = await createTestGame(topDown({ goal: 'none', settings: false }))
    const off = screens()
    t.step(10)
    press('Escape')
    expect(last(off).choices).toEqual(['Resume', 'Restart level', 'How to play'])
  })

  it('a game without GameRules still has game.settings', async () => {
    t = await createTestGame(topDown(null))
    t.step(2)
    expect(t.game.settings.controls().map((c) => c.action)).toContain('move')
    t.game.settings.showControls(['jump'])
    expect(t.game.settings.controls().map((c) => c.label)).toEqual(['Jump'])
    expect(t.game.settings.fullscreenAvailable).toBe(false)
    expect(await t.game.settings.setFullscreen(true)).toBe(false)
  })
})

describe('on other setups', () => {
  const threeD = (player: Record<string, unknown>, rules: Record<string, unknown> = { goal: 'none' }) => ({
    format: 'foliage.scene',
    name: 'Three',
    mode: '3d',
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 3, 8] }, components: { camera: {}, behaviors: { GameRules: rules } } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: { shape: 'box', size: [100, 1, 100] } } },
      { id: 'player', name: 'Hero', transform: { position: [0, 0.05, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, tags: ['player'], behaviors: player } },
    ],
  })
  const actions = () => [...new Set(t!.game.settings.controls().map((c) => c.action))]

  it('third person: what the character does, not the mouse look', async () => {
    t = await createTestGame(threeD({ ThirdPersonCharacter: {} }))
    t.step(10)
    const list = actions()
    for (const id of ['move', 'jump', 'primary', 'dodge', 'sprint']) expect(list, id).toContain(id)
    expect(list).not.toContain('look')
    expect(list).not.toContain('pause')
    // The new jump key jumps.
    t.game.settings.rebind('jump', 'KeyK')
    const y = t.world.getEntity('player')!.position.y
    key('KeyK', true)
    t.step(8)
    key('KeyK', false)
    expect(t.world.getEntity('player')!.position.y).toBeGreaterThan(y + 0.2)
  })

  it('first person: move, jump and sprint', async () => {
    t = await createTestGame(threeD({ FirstPersonCharacter: {} }))
    t.step(10)
    const list = actions()
    for (const id of ['move', 'jump', 'sprint']) expect(list, id).toContain(id)
    expect(list).not.toContain('look')
  })

  it('side view: the platformer jumps on its new key and not the old one', async () => {
    t = await createTestGame(sideView({ goal: 'none' }))
    t.step(30)
    expect(actions()).toEqual(expect.arrayContaining(['move', 'jump']))
    t.game.settings.rebind('jump', 'KeyK')
    const hero = t.world.getEntity('player')!
    const y = hero.position.y
    key('Space', true)
    t.step(6)
    key('Space', false)
    t.step(2)
    expect(hero.position.y).toBeLessThan(y + 0.05)
    t.step(30)
    key('KeyK', true)
    t.step(6)
    key('KeyK', false)
    expect(hero.position.y).toBeGreaterThan(y + 0.2)
  })
})

describe('a key from an action that had none on that device', () => {
  it('leaves the other action without one, and that is kept', () => {
    const doc: ControlsDoc = { ...DEFAULT_CONTROLS, actions: [...DEFAULT_CONTROLS.actions, { kind: 'button', id: 'map', label: 'Map', description: '', bindings: ['KeyM'] }] }
    const r = rebind(doc, {}, 'map', 'GamepadA')
    expect(r.ok).toBe(true)
    expect(r.message).toBe('Map is now A. Jump had it, and now has none.')
    const after = withPlayerBindings(doc, r.bindings)
    expect(after.actions.find((a) => a.id === 'jump')!.bindings).toEqual(['Space'])
    expect(after.actions.find((a) => a.id === 'map')!.bindings).toEqual(['KeyM', 'GamepadA'])
    const text = JSON.stringify({ format: SETTINGS_FORMAT, version: 1, bindings: r.bindings })
    const back = parseSettings(text)
    expect(back.ok && withPlayerBindings(doc, back.record.bindings).actions.find((a) => a.id === 'jump')!.bindings).toEqual(['Space'])
  })
})
