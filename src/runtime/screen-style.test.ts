/**
 * ScreenStyle in a running game (headless, real world): it sets the game's
 * UI style from its settings at once, follows edits made while the game
 * runs (removing it puts the look back: ui-style.test.ts). Games without it keep the
 * plain style. Its card is one of the engine's behaviors (it ships in
 * exported games with the runtime).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from './testing'
import { gameplayUI } from './gameplay'
import { styleIsPlain } from './gameplay/ui-style'
import { BUILTIN_FILES, BUILTIN_MODULES } from './builtin'
import { buildRegistry } from './behaviors'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const scene = (mode: '2d' | '3d', style: Record<string, unknown> | null) => ({
  format: 'foliage.scene',
  name: 'Style',
  mode,
  gravity: mode === '2d' ? [0, 0, 0] : [0, -9.81, 0],
  entities: [
    { id: 'cam', name: 'Camera', transform: { position: [0, 0, 10] }, components: { camera: {} } },
    { id: 'rules', name: 'Game', components: { behaviors: { GameRules: { title: true }, Hud: {}, ...(style ? { ScreenStyle: style } : {}) } } },
  ],
})

describe('ScreenStyle', () => {
  it('is an engine behavior with its card in the HUD group', () => {
    expect(BUILTIN_FILES.ScreenStyle).toBe('builtin/ScreenStyle.ts')
    const info = buildRegistry(BUILTIN_MODULES).infos.find((i) => i.name === 'ScreenStyle')!
    expect(info.category).toBe('HUD')
    expect(Object.keys(info.params)).toEqual(expect.arrayContaining(['font', 'textSize', 'hudAt', 'cardWidth', 'dialogSize']))
  })

  for (const mode of ['2d', '3d'] as const) {
    it(`styles the screens and HUD from its settings in a ${mode} game, and follows edits while it runs`, async () => {
      t = await createTestGame(scene(mode, { font: 'rounded', hudAt: 'top-right', hudSize: 150 }))
      t.step(2)
      expect(t.errors).toEqual([])
      const ui = gameplayUI(t.game)
      expect(ui.styleShown.font).toBe('rounded')
      expect(ui.styleShown.places.hud).toEqual({ at: 'top-right', x: 0, y: 0, size: 1.5 })
      // An edit while the game runs (the card, a drag in the preview) shows at once.
      t.world.setParams('rules', 'ScreenStyle', { font: 'serif', cardAt: 'bottom-left' })
      t.step(1)
      expect(ui.styleShown.font).toBe('serif')
      expect(ui.styleShown.places.card.at).toBe('bottom-left')
    })
  }

  it('leaves games without it exactly as they were', async () => {
    t = await createTestGame(scene('2d', null))
    t.step(2)
    expect(t.errors).toEqual([])
    expect(styleIsPlain(gameplayUI(t.game).styleShown)).toBe(true)
  })
})
