import { defineBehavior, needsCollision, DialogDriver, fire, parsePages, type Entity } from 'engine'

/**
 * A sign, a notice board, a gravestone: the player reads it with
 * "interact" in the dialog box. Pages are separated by an empty line.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Sign',
  description: 'Read by the player with "interact": its text in the dialog box.',
  category: 'Things',
  needs: { collider: {} },
  events: [{ name: 'read', label: 'Is read' }],
  params: {
    text: { type: 'string', multiline: true, default: '← Village\n→ Old forest', label: 'Says', description: 'Pages are separated by an empty line.' },
  },

  setup({ entity, params, game }) {
    needsCollision(entity, 'Sign', 'the player can’t read it')
    const driver = new DialogDriver(game)
    const read = async (by: Entity | null) => {
      const pages = parsePages(params.text)
      if (!pages.length || driver.talking) return
      fire(game, entity, 'read', { by })
      await driver.run(pages)
    }
    return {
      interact(by: Entity) {
        void read(by)
      },
      prompt() {
        return driver.talking ? null : 'Read'
      },
      update() {
        driver.update()
      },
      destroy() {
        driver.close()
      },
    }
  },
})
