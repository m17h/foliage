import { defineBehavior } from 'engine'
import Collectible from './Collectible'

/**
 * Keeps the score: counts the items in the scene when the game starts and
 * adds up the "collected" events. It draws nothing itself: the HUD is the UI
 * document ui/hud.ui.json (shown by the Screen behavior on the same object),
 * whose texts read the values set here ("Rings: {data.rings} / {data.ringsTotal}").
 * The user moves, sizes and restyles that HUD by hand; this file stays the
 * game's logic only. Put it on any entity (e.g. an empty "Game" entity).
 */
export default defineBehavior({
  name: 'ScoreKeeper',
  description: 'Counts the items the player collects and their points, for the HUD (ui/hud.ui.json) to show.',
  params: {
    messageSeconds: { type: 'number', default: 4, min: 0, max: 30, step: 0.5, unit: 's', label: 'Message shows for', description: 'How long the HUD shows its message when every item is found (data.allFound is on that long).' },
  },

  setup({ params, game }) {
    let score = 0
    let found = 0
    let total = 0

    // What the HUD reads: data.rings, data.ringsTotal, data.score, data.allFound.
    const publish = () => {
      game.screens.data.set('rings', found)
      game.screens.data.set('ringsTotal', total)
      game.screens.data.set('score', score)
    }
    game.screens.data.set('allFound', false)

    // Events subscribed in setup are cleaned up automatically, and so are timers.
    game.events.on('collected', (event: { points: number }) => {
      found++
      score += event.points
      publish()
      if (found >= total) {
        game.screens.data.set('allFound', true)
        game.after(params.messageSeconds, () => game.screens.data.set('allFound', false))
      }
    })

    return {
      start() {
        // Every behavior has run setup by now, so all collectibles exist.
        total = game.findByBehavior(Collectible).length
        publish()
      },
    }
  },
})
