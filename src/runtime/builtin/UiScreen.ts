import { defineBehavior, fire, menuPressed } from 'engine'

/**
 * Shows a screen, menu or HUD panel made as a UI document
 * (`ui/<name>.ui.json`): a shop, an inventory, a quest log, a custom pause
 * menu, a HUD panel. The document says what it shows and what its buttons
 * do; this says when it shows: always (a HUD panel), at the start, when the
 * pause key is pressed, when a link or code opens it (`open`, `close`,
 * `toggle`), or on a game event.
 *
 * The document is drawn in the look of the game's built-in screens
 * (ScreenStyle), and the user moves, sizes and restyles it by hand.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'UiScreen',
  description: 'Shows a screen, menu or HUD panel made as a UI document (ui/<name>.ui.json): always, at the start, on the pause key, when linked, or on a game event.',
  category: 'HUD',
  events: [
    { name: 'opened', label: 'Opens' },
    { name: 'closed', label: 'Closes' },
  ],
  actions: [
    { name: 'open', label: 'Open' },
    { name: 'close', label: 'Close' },
    { name: 'toggle', label: 'Open or close' },
  ],
  params: {
    file: { type: 'string', default: '', label: 'Screen', description: 'A UI document in the project ("ui/shop.ui.json"). Preview screens shows it; Add › More › Screen makes one.' },
    shows: {
      type: 'select',
      default: 'start',
      options: [
        { value: 'always', label: 'Always (a HUD panel)' },
        { value: 'start', label: 'At the start' },
        { value: 'paused', label: 'On the pause key (Esc, Start)' },
        { value: 'button', label: 'On a button (I for an inventory)' },
        { value: 'links', label: 'When a link or code opens it' },
        { value: 'event', label: 'On a game event' },
      ],
      label: 'Shows',
      description: 'When it opens. Its own buttons (or Esc) close it, unless it always shows.',
    },
    button: { type: 'action', kind: 'button', default: 'inventory', label: 'Button', description: 'The input action that opens it and closes it again (controls.json); a key code like "KeyI" works too.', when: { shows: ['button'] } },
    event: { type: 'string', default: '', label: 'Event', description: 'A game event that opens it (game.events.emit("open-shop")); empty: none.', when: { shows: ['event'] } },
    pauses: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'As the screen says' },
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ],
      label: 'Stops the game',
      description: 'Whether the game stands still while it shows. As the screen says: menus do, HUD panels don’t.',
    },
  },

  setup({ entity, params, game }) {
    let open = false
    // A file that can't be shown is said once, not every frame.
    let failed = false
    const options = () => (params.pauses === 'auto' ? {} : { pauses: params.pauses === 'yes' })
    const show = () => {
      if (!params.file.trim()) return console.warn(`${entity.name}: the Screen has no file (a UI document like "ui/shop.ui.json").`)
      game.screens.open(params.file, options()).catch((error: unknown) => {
        failed = true
        console.warn(`${entity.name}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    const hide = () => game.screens.close(params.file)
    // Says when it opens and closes (links: "when the shop opens, play a sound").
    const follow = () => {
      const now = !!params.file && game.screens.isOpen(params.file)
      if (now === open) return
      open = now
      fire(game, entity, now ? 'opened' : 'closed')
    }
    if (params.event.trim() && params.shows === 'event') game.events.on(params.event.trim(), () => show())
    return {
      /** Opens the screen (a link's "Open"). */
      open() {
        show()
      },
      /** Closes it. */
      close() {
        hide()
      },
      /** Opens it when closed, closes it when open. */
      toggle() {
        if (game.screens.isOpen(params.file)) hide()
        else show()
      },
      get isOpen() {
        return !!params.file && game.screens.isOpen(params.file)
      },
      start() {
        if (params.shows === 'always' || params.shows === 'start') show()
      },
      update() {
        // The pause key opens it (when GameRules' own pause menu is off or the scene has none).
        if (params.shows === 'paused' && !game.paused && !game.screens.isOpen(params.file) && menuPressed(game, 'pause')) show()
        // Its button opens it (and closes it again, also while it stops the game: pausedUpdate).
        if (params.shows === 'button' && params.button && menuPressed(game, params.button)) {
          if (game.screens.isOpen(params.file)) hide()
          else show()
        }
        // Always: it comes back if something closed it.
        if (params.shows === 'always' && params.file && !failed && !game.screens.isOpen(params.file)) show()
        follow()
      },
      pausedUpdate() {
        if (params.shows === 'button' && params.button && game.screens.isOpen(params.file) && menuPressed(game, params.button)) hide()
        follow()
      },
      destroy() {
        hide()
      },
    }
  },
})
