import { defineBehavior, gameplayUI, type HudCorner, type HudLook } from 'engine'

/**
 * What the player sees on screen, without code: hearts or a health bar,
 * counters with icons (coins, keys...), the prompt for what "interact" does,
 * messages, the dialog box and a boss bar, in a look that suits the game
 * (pixel art, clean 3D, storybook). It is drawn in the game's own layer, so
 * it scales with the window and follows the player's device (key or button
 * names). Put it on any object (Add > HUD makes one).
 *
 * Game code can still draw its own with `game.addUI`. With a layout (a UI
 * document, "Make the HUD my own" writes one), the document draws the hearts
 * and counters instead, placed and styled by hand; prompts, messages, dialogs
 * and the boss bar stay as they are.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Hud',
  description: 'Shows hearts or a health bar, counters with icons, prompts, messages, dialogs and a boss bar.',
  category: 'HUD',
  actions: [
    { name: 'show', label: 'Show' },
    { name: 'hide', label: 'Hide' },
  ],
  params: {
    look: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Automatic' }, { value: 'pixel', label: 'Pixel' }, { value: 'clean', label: 'Clean' }, { value: 'storybook', label: 'Storybook' }], label: 'Look', description: 'Automatic: Pixel in 2D scenes, Clean in 3D.' },
    health: { type: 'select', default: 'hearts', options: [{ value: 'hearts', label: 'Hearts' }, { value: 'bar', label: 'A bar' }, { value: 'none', label: 'Nothing' }], label: 'Health', when: { layout: [''] } },
    counters: { type: 'string', default: 'coins, keys', label: 'Counters', description: 'Which counters show, by name, with commas ("coins, keys, gems"); "*" shows every counter the player has.', when: { layout: [''] } },
    showNames: { type: 'boolean', default: false, label: 'Show names', description: 'Label each counter beside its picture. Useful when held items and completed tasks both appear.', when: { layout: [''] } },
    totals: { type: 'boolean', default: true, label: 'Show totals', description: 'Counters show how many there are in all ("3 / 10") when the scene’s pickups and chests tell (not for ones that come back).', when: { layout: [''] } },
    corner: { type: 'select', default: 'top-left', options: [{ value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' }], label: 'Where', group: 'More', when: { layout: [''] } },
    perHeart: { type: 'number', default: 1, min: 0.1, max: 1000, step: 0.5, label: 'Health per heart', description: 'How much health one heart stands for.', group: 'More', when: { health: ['hearts'], layout: [''] } },
    prompt: { type: 'select', default: 'object', options: [{ value: 'object', label: 'By the thing' }, { value: 'screen', label: 'Bottom of the screen' }], label: 'Prompts', description: 'Where "E  Open" and the like show: above the door, chest or person it is about, or at the bottom of the screen.', group: 'More' },
    boss: { type: 'boolean', default: true, label: 'Boss bar', description: 'A bar with a boss’s name and health while it fights (enemies marked Boss).', group: 'More' },
    layout: { type: 'string', default: '', label: 'Layout file', description: 'A UI document that draws the hearts and counters instead ("ui/hud.ui.json"; Make the HUD my own writes one); empty: the built-in HUD. Prompts, messages, dialogs and the boss bar stay.', group: 'More' },
    target: { type: 'entity', label: 'Health of', description: 'Whose health it shows (empty: the player).', group: 'More', auto: { behaviors: ['TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'], tag: 'player' }, when: { layout: [''] } },
  },

  setup({ params, game }) {
    let shown = true
    let key = ''
    // The layout document showing (its file), when there is one.
    let layoutShown = ''
    const showLayout = (file: string) => {
      if (file === layoutShown) return
      if (layoutShown) game.screens.close(layoutShown)
      layoutShown = file
      if (file) game.screens.open(file, { pauses: false }).catch((error: unknown) => console.warn(`Hud: ${error instanceof Error ? error.message : String(error)}`))
    }
    const configure = () => {
      const look: HudLook = params.look === 'auto' ? (game.sceneMode === '2d' ? 'pixel' : 'clean') : (params.look as HudLook)
      const counters = params.counters.split(',').map((s) => s.trim()).filter(Boolean)
      const k = `${look}|${params.health}|${counters.join(',')}|${params.corner}|${params.boss}|${params.perHeart}|${params.target?.id ?? ''}|${params.totals}|${params.showNames}|${params.prompt}|${shown}|${params.layout}`
      if (k === key) return
      key = k
      const ui = gameplayUI(game)
      const layout = shown ? params.layout.trim() : ''
      showLayout(layout)
      if (!shown) return ui.hideHud()
      // A layout draws the hearts and counters; the kit keeps the look, prompts and the boss bar.
      ui.configure({ look, health: layout ? 'none' : (params.health as 'hearts' | 'bar' | 'none'), counters: layout ? [] : counters, corner: params.corner as HudCorner, boss: params.boss, target: params.target, perHeart: params.perHeart, totals: params.totals, showNames: params.showNames, promptAt: params.prompt === 'screen' ? 'screen' : 'object' })
    }
    return {
      show() {
        shown = true
        configure()
      },
      hide() {
        shown = false
        configure()
      },
      start() {
        configure()
      },
      // Settings changed by hand in the editor's paused game show at once.
      edited: () => configure(),
      update() {
        configure()
        gameplayUI(game).tick()
      },
      destroy() {
        showLayout('')
        gameplayUI(game).hideHud()
      },
    }
  },
})
