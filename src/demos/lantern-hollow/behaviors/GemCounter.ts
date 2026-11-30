import { defineBehavior, remembered } from 'engine'
import Gem from './Gem'

/**
 * The HUD: counts the gems in the scene, adds up "collected" events, shows
 * how to play for a few seconds, and a message when the player reaches the
 * portal ("goal-reached"). Put it on any entity (e.g. an empty "Game" entity).
 */
export default defineBehavior({
  name: 'GemCounter',
  description: 'Shows how many gems were found, how to play, and a message at the exit.',
  params: {
    label: { type: 'string', default: 'Gems', label: 'Label', description: 'Word shown before the count.' },
    winMessage: { type: 'string', default: 'You made it!', label: 'Exit message', description: 'Shown when the player reaches the portal.' },
    helpSeconds: { type: 'number', default: 6, min: 0, max: 30, step: 0.5, unit: 's', label: 'Show controls for', description: 'How long the how-to-play hint stays on screen (0 hides it).' },
    textColor: { type: 'color', default: '#ffffff', label: 'Text color' },
  },

  setup({ params, game }) {
    let found = 0
    let total = 0

    // HUD elements added with game.addUI are removed automatically with this entity.
    const panel = game.addUI(`
      <div style="position:absolute; top:16px; left:16px; padding:8px 14px; border-radius:10px;
                  background:rgba(10,12,28,0.6); font-size:18px; font-weight:600; letter-spacing:0.02em;"></div>`)
    const help = game.addUI(`
      <div style="position:absolute; left:50%; bottom:28px; transform:translateX(-50%); padding:8px 16px; border-radius:10px;
                  background:rgba(10,12,28,0.6); font-size:16px; transition:opacity 0.8s;"></div>`)
    const banner = game.addUI(`
      <div style="position:absolute; inset:0; display:none; align-items:center; justify-content:center; text-align:center; white-space:pre-line;
                  font-size:42px; font-weight:700; text-shadow:0 2px 14px rgba(0,0,0,0.7);"></div>`)

    const render = () => {
      panel.style.color = params.textColor
      panel.textContent = `${params.label}: ${found} / ${total}`
    }

    game.events.on('collected', () => {
      found++
      render()
    })
    game.events.on('goal-reached', () => {
      // With Game rules in the scene, their win card says it (with Play again).
      if (game.findByBehavior('GameRules').length) return
      banner.style.color = params.textColor
      banner.textContent = `${params.winMessage}\n${found} of ${total} ${params.label.toLowerCase()} found`
      banner.style.display = 'flex'
    })

    return {
      start() {
        // Every behavior has run setup by now, so all gems exist. Gems taken before (saved progress) count as found.
        const gems = game.findByBehavior(Gem)
        total = gems.length
        found = gems.filter((g) => (g.get(Gem) as { taken?: boolean } | null)?.taken || remembered(game, g) === 'taken').length
        render()
        if (params.helpSeconds > 0) {
          // Hints follow the player's device: "Space" on the keyboard, "A" on a controller.
          help.style.color = params.textColor
          help.textContent = `${game.input.hint('move')} to run, ${game.input.hint('jump')} to jump`
          game.after(params.helpSeconds, () => (help.style.opacity = '0'))
        } else help.style.display = 'none'
      },
    }
  },
})
