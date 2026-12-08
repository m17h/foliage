import { defineBehavior, remembered } from 'engine'
import Gem from './Gem'

/**
 * Counts the gems: how many the scene holds and how many were found (gems
 * taken before, in saved progress, count as found), adding up "collected"
 * events. It draws nothing itself: the HUD is the UI document
 * ui/hud.ui.json (shown by the Screen behavior on the same object), whose
 * text reads the values set here ("{data.gems} / {data.gemsTotal}"). The user
 * moves, sizes and restyles that HUD by hand; this file stays the game's
 * logic only. Put it on any entity (e.g. an empty "Game" entity).
 */
export default defineBehavior({
  name: 'GemCounter',
  description: 'Counts the gems found and in the level, for the HUD (ui/hud.ui.json) to show.',
  params: {},

  setup({ game }) {
    let found = 0
    let total = 0

    // What the HUD reads: data.gems and data.gemsTotal.
    const publish = () => {
      game.screens.data.set('gems', found)
      game.screens.data.set('gemsTotal', total)
    }

    // Events subscribed in setup are cleaned up automatically.
    game.events.on('collected', () => {
      found++
      publish()
    })

    return {
      start() {
        // Every behavior has run setup by now, so all gems exist. Gems taken before (saved progress) count as found.
        const gems = game.findByBehavior(Gem)
        total = gems.length
        found = gems.filter((g) => (g.get(Gem) as { taken?: boolean } | null)?.taken || remembered(game, g) === 'taken').length
        publish()
      },
    }
  },
})
