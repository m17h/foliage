/**
 * The built-in screens and HUD as they are drawn without any style or place
 * set by hand (no ScreenStyle): every part in every look, at a narrow, a
 * usual and a wide window. Kept as a snapshot so old projects are known to
 * look exactly the same after the UI changes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { GameplayUI, HudLook, ScreenSpec } from './ui'
import { dump, fakeGame, fakeUI, installFakeDom, type FakeElement } from './ui-fake-dom'

let remove: () => void
beforeAll(() => {
  remove = installFakeDom()
})
afterAll(() => remove())

type Internals = {
  drawHealth(): void
  drawCounters(): void
  drawStatus(): void
  drawBoss(now: number): void
  placePrompt(): void
}

const SCREENS: ScreenSpec[] = [
  { kind: 'title', title: 'Lantern platformer', text: 'Collect every coin', choices: ['Continue', 'New game', 'Settings'], selected: 0, accent: '#8fd0ff', backdrop: '#0b0814', keys: ['Space', 'Enter'], controls: [{ keys: 'Space', label: 'Jump' }, { keys: 'E', label: 'Use' }] },
  { kind: 'pause', title: 'Paused', choices: ['Resume', 'Restart level', 'How to play', 'Settings'], selected: 1, accent: '#8fd0ff', backdrop: '#0b0814', keys: ['Enter'], back: { key: 'Esc', label: 'Resume' } },
  {
    kind: 'settings',
    title: 'Settings',
    choices: ['Master volume', 'Full screen', 'Controls', 'Back'],
    selected: 0,
    accent: '#8fd0ff',
    backdrop: '#0b0814',
    rows: [{ bar: 0.8, value: '80%' }, { value: 'On' }, { value: '›' }, null],
    keys: ['Enter'],
    back: { key: 'Esc', label: 'Back' },
  },
  { kind: 'controls', title: 'Controls', choices: ['Jump', 'Back'], selected: 0, accent: '#8fd0ff', backdrop: '#0b0814', rows: [{ keys: ['Space', 'A'] }, null], columns: ['Keyboard', 'Controller'], note: 'Press a key' },
  { kind: 'win', title: 'Level complete!', text: 'Coins 10 / 10  ·  Time 1:05', choices: ['Next level', 'Play again'], selected: 0, accent: '#ffd34a', backdrop: '#0b0814', keys: ['Space'] },
  { kind: 'lose', title: 'Game over', text: 'Out of lives', choices: ['Try again'], selected: 0, accent: '#ff6b6b', backdrop: '#0b0814', keys: ['Space'] },
]

/** Draws every part once, the way a frame would (without the parts that look into the world). */
export function drawEverything(ui: GameplayUI, look: HudLook, health: 'hearts' | 'bar' = 'hearts', corner: 'top-left' | 'top-right' = 'top-left'): void {
  ui.configure({ look, health, counters: ['coins', 'keys'], corner, promptAt: 'screen' })
  ui.setStatus({ lives: 3, time: '0:45', timeLabel: 'Survive', goal: { icon: 'coin', label: 'Coins', text: '3 / 10' } })
  ui.prompt('Open', 'interact', null)
  ui.message('The gate is open')
  ui.bossBar('Big Slime', 0.6)
  void ui.openDialog([{ text: 'Hello! Pick one.', name: 'Ada', choices: ['Yes', 'No'] }])
  ui.dialogInput(true, false, false)
  ui.showHelp({ goal: 'Collect every coin', controls: [{ keys: 'Space', label: 'Jump' }, { keys: 'E', label: 'Use' }] })
  ui.banner('× 2', 'life')
  const inner = ui as unknown as Internals
  inner.drawHealth()
  inner.drawCounters()
  inner.drawStatus()
  inner.drawBoss(performance.now())
  inner.placePrompt()
}

it('labels held items and completed tasks separately, without unrequested totals or markup', () => {
  const game = fakeGame()
  const ui = fakeUI(game)
  const inner = ui as unknown as Internals
  ui.configure({ look: 'pixel', showNames: true, totals: false })
  ui.setSample({ health: { amount: 3, max: 5 }, counters: [
    { name: 'letters', count: 2, total: 5 },
    { name: 'items_delivered', count: 1, total: null },
    { name: '<b>', count: 0, total: null },
  ] })
  inner.drawCounters()
  const html = JSON.stringify(dump(game.ui))
  expect(html).toContain('Letters</span><span>2')
  expect(html).toContain('Items delivered</span><span>1')
  expect(html).toContain('&lt;b&gt;')
  expect(html).not.toContain(' / 5')
  ui.configure({ showNames: false, totals: true })
  inner.drawCounters()
  expect(JSON.stringify(dump(game.ui))).not.toContain('Letters</span>')
  expect(JSON.stringify(dump(game.ui))).toContain(' / 5')
  ui.dispose()
})

it('updates the lives picture independently of its count and keeps project paths inside the image', () => {
  const game = fakeGame()
  const ui = fakeUI(game)
  const draw = (livesIcon: string) => {
    ui.setStatus({ lives: 3, livesIcon, time: null, goal: null })
    const inner = ui as unknown as Internals
    inner.drawStatus()
    return JSON.stringify(dump(game.ui))
  }
  const original = draw('')
  expect(draw('art/courier.png')).toContain('game://art/courier.png')
  expect(draw("art/player's.png")).toContain('player%27s.png')
  expect(draw('star')).not.toEqual(original)
  expect(draw('unknown')).toEqual(original)
  expect(draw('')).toEqual(original)
  ui.setStatus(null)
  ui.banner('× 2', 'life', 2, 'art/courier.png')
  expect(JSON.stringify(dump(game.ui))).toContain('game://art/courier.png')
  ui.dispose()
})

describe('built-in screens and HUD without a ScreenStyle', () => {
  for (const look of ['pixel', 'clean', 'storybook'] as const) {
    for (const [w, h] of [
      [420, 760],
      [960, 540],
      [2560, 1080],
    ] as const) {
      it(`draws the same in the ${look} look at ${w}×${h}`, () => {
        const game = fakeGame(w, h)
        const ui = fakeUI(game)
        drawEverything(ui, look, w === 960 ? 'bar' : 'hearts', w === 2560 ? 'top-right' : 'top-left')
        const screens = SCREENS.map((spec) => {
          ui.showScreen(spec)
          const box = (ui.root as unknown as FakeElement).children.find((c) => c.style.zIndex === '3')!
          return box.innerHTML
        })
        expect({ root: dump(ui.root as unknown as FakeElement), screens }).toMatchSnapshot()
        ui.dispose()
      })
    }
  }
})
