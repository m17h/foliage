import * as THREE from 'three'
import { defineBehavior, needsCollision, DialogDriver, fire, parsePages, type Entity } from 'engine'

/**
 * A character (or anything) the player talks to with "interact": a dialog
 * box with its name, pages, an optional portrait and choices at the end
 * ("> Yes" lines). The player is held still while it talks. What it says
 * after the first time can be different. Each choice is an event links can
 * follow ("When choice 1 → open that door").
 *
 * Text: pages are separated by an empty line; lines starting with "> " at
 * the end of a page are its choices.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Talk',
  description: 'Talks when the player uses it: a dialog box with pages, a name, a portrait and choices.',
  category: 'Characters',
  needs: { collider: {} },
  events: [
    { name: 'talked', label: 'Starts talking' },
    { name: 'finished', label: 'Finishes talking' },
    { name: 'choice-1', label: 'Choice 1 is picked' },
    { name: 'choice-2', label: 'Choice 2 is picked' },
    { name: 'choice-3', label: 'Choice 3 is picked' },
  ],
  actions: [{ name: 'talk', label: 'Start talking' }],
  params: {
    name: { type: 'string', default: '', label: 'Name', description: 'Shown over the box (empty: the object’s name).' },
    text: { type: 'string', multiline: true, default: 'Hello there, traveler!\n\nThe road east is dangerous. Take care.', label: 'Says', description: 'Pages are separated by an empty line; "> Yes" lines at the end of a page are choices.' },
    later: { type: 'string', multiline: true, default: '', label: 'Says later', description: 'What it says from the second time on (empty: the same).' },
    portrait: { type: 'string', default: '', label: 'Portrait', description: 'An image shown beside the text (empty: none).', group: 'More' },
    faces: { type: 'boolean', default: true, label: 'Turns to the player', group: 'More' },
    sound: { type: 'sound', default: 'builtin:ui-confirm', label: 'Sound', group: 'More' },
  },

  setup({ entity, params, game }) {
    needsCollision(entity, 'Talk', 'the player can’t talk to it')
    const driver = new DialogDriver(game)
    let times = 0
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()
    const talk = async (by: Entity | null) => {
      if (driver.talking) return
      const text = times > 0 && params.later.trim() ? params.later : params.text
      const pages = parsePages(text, params.name || entity.name, params.portrait || undefined)
      if (!pages.length) return
      times++
      if (params.faces && by) {
        entity.getWorldPosition(here)
        by.getWorldPosition(there)
        if (game.sceneMode === '2d') {
          if (entity.sprite?.directions.length) entity.sprite.face(there.x - here.x, there.y - here.y)
          else if (entity.sprite && Math.abs(there.x - here.x) > 0.05) entity.sprite.flipX = there.x < here.x
        } else entity.lookAt(there.setY(here.y))
      }
      if (params.sound) game.sound.play(params.sound, { volume: 0.5 })
      fire(game, entity, 'talked', { by })
      const choice = await driver.run(pages)
      if (choice >= 0) {
        fire(game, entity, 'chose', { by, choice: choice + 1 })
        fire(game, entity, `choice-${choice + 1}`, { by })
      }
      fire(game, entity, 'finished', { by, choice: choice + 1 })
    }
    return {
      get talking() {
        return driver.talking
      },
      /** Starts talking (to the player by default). */
      talk(by?: Entity) {
        void talk(by ?? null)
      },
      interact(by: Entity) {
        void talk(by)
      },
      prompt() {
        return driver.talking ? null : 'Talk'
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
