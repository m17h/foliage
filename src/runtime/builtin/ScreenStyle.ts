import { defineBehavior, gameplayUI, SCREEN_STYLE_PARAMS, styleFromParams } from 'engine'

/**
 * How the game's built-in screens and HUD look and where their parts sit,
 * set by hand: a font, the text size, colors, rounding, the panels, a
 * border and a shadow over the look (pixel, clean, storybook) the HUD and
 * Game rules cards choose; and for each part (hearts and counters, lives
 * and time, prompts, messages, the dialog box, the boss bar, how to play,
 * the title and menu cards) a place, a shift and a size.
 *
 * The editor's “Preview screens” shows every screen and the HUD over the
 * world without playing: click a part to choose it, drag it to move it,
 * drag its corner to size it. Nothing changes until a setting does: a game
 * without this looks as it always has. One per scene (the first counts).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'ScreenStyle',
  description: 'The look and layout of the menus, screens and HUD: font, text size, colors, corners, and where each part sits and how big it is.',
  category: 'HUD',
  params: SCREEN_STYLE_PARAMS,

  setup({ params, game }) {
    let key = ''
    const apply = () => {
      const style = styleFromParams(params as unknown as Record<string, unknown>)
      const k = JSON.stringify(style)
      if (k === key) return
      key = k
      gameplayUI(game).setStyle(style)
    }
    // Before the first frame, so a title card shows in the style from the start.
    apply()
    return {
      start: apply,
      update: apply,
      // Settings change while paused too (the pause menu shows them), and by hand in the editor's paused game.
      pausedUpdate: apply,
      edited: () => apply(),
      destroy() {
        gameplayUI(game).setStyle(null)
      },
    }
  },
})
