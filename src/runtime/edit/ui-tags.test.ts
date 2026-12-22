/**
 * The game's UI as the paused game's editor sees it: built-in cards say which settings their words
 * come from, settings changed by hand show at once while paused (the `edited` hook), and code-made
 * UI is placed by hand (`uiPlace`, gameplay/ui-place.ts) without touching the code's own transform.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from '../testing'
import { gameplayUI } from '../gameplay'
import { applyUiPlace, placeCodeUi, tagCodeUi } from '../gameplay/ui-place'
import { FakeElement } from '../gameplay/ui-fake-dom'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const scene = (behaviors: Record<string, unknown>) => ({
  entities: [
    { id: 'cam', name: 'Camera', transform: { position: [0, 0, 10] }, components: { camera: {} } },
    { id: 'rules', name: 'Game', components: { behaviors } },
  ],
})

describe('built-in screens in the paused game', () => {
  it('the title card says which settings its words come from, and shows words changed by hand at once', async () => {
    t = await createTestGame(scene({ GameRules: { title: true, subtitle: 'A short trip' } }))
    t.step(1)
    const ui = gameplayUI(t.game)
    expect(ui.screenSpec).toMatchObject({ kind: 'title', choices: ['Start', 'Settings'], choiceParams: ['startText', 'settingsText'], textParams: { title: 'titleText', subtitle: 'subtitle' } })
    // Paused in the editor: nothing runs, but the card follows the change.
    t.world.editParams('rules', 'GameRules', { title: true, subtitle: 'A short trip', startText: 'Go!', titleText: 'Lantern platformer' })
    expect(ui.screenSpec).toMatchObject({ title: 'Lantern platformer', choices: ['Go!', 'Settings'] })
  })

  it('ScreenStyle shows a style changed by hand while paused, without a frame running', async () => {
    t = await createTestGame(scene({ GameRules: { title: true }, ScreenStyle: { font: 'rounded' } }))
    t.step(1)
    const ui = gameplayUI(t.game)
    expect(ui.styleShown.font).toBe('rounded')
    t.world.editParams('rules', 'ScreenStyle', { font: 'serif' })
    expect(ui.styleShown.font).toBe('serif')
  })
})

describe('code-made UI placed by hand', () => {
  const view = { width: 1000, height: 500 }

  it('moves and sizes with translate and scale, keeping the code\x27s own transform and origin', () => {
    const element = new FakeElement('div') as unknown as HTMLElement
    element.style.transform = 'rotate(5deg)'
    element.style.transformOrigin = 'left top'
    applyUiPlace(element, { at: 'top-right', x: 10, y: 4, size: 1.5 }, view)
    expect(element.style.translate).toBe('100px -20px')
    expect(element.style.scale).toBe('1.5')
    expect(element.style.transformOrigin).toBe('right top')
    expect(element.style.transform).toBe('rotate(5deg)')
    applyUiPlace(element, { at: 'auto', x: 0, y: 0, size: 1 }, view)
    expect(element.style.translate).toBe('')
    expect(element.style.scale).toBe('')
    expect(element.style.transformOrigin).toBe('left top')
    expect(element.style.transform).toBe('rotate(5deg)')
  })

  it('places each element by its behavior and number from the object\x27s `uiPlace`', () => {
    const root = new FakeElement('div')
    const score = new FakeElement('div')
    const lives = new FakeElement('div')
    const other = new FakeElement('div')
    for (const e of [score, lives, other]) root.appendChild(e)
    tagCodeUi(score as unknown as HTMLElement, 'game', 'ScoreDisplay', 0)
    tagCodeUi(lives as unknown as HTMLElement, 'game', 'ScoreDisplay', 1)
    tagCodeUi(other as unknown as HTMLElement, 'enemy', 'ScoreDisplay', 0)
    expect(score.dataset).toEqual({ uiOwner: 'game', uiBehavior: 'ScoreDisplay', uiIndex: '0' })
    placeCodeUi(root as unknown as HTMLElement, { id: 'game', components: { uiPlace: { 'ScoreDisplay#1': { at: 'bottom', x: -5, y: 0, size: 2 } } } }, view)
    expect(lives.style.translate).toBe('-50px 0px')
    expect(lives.style.scale).toBe('2')
    expect(score.style.translate ?? '').toBe('')
    expect(other.style.translate ?? '').toBe('')
    // Not valid: as the code made it.
    placeCodeUi(root as unknown as HTMLElement, { id: 'game', components: { uiPlace: { 'ScoreDisplay#1': { size: 'big' } } } }, view)
    expect(lives.style.scale).toBe('')
  })
})
