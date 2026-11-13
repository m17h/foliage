import { defineBehavior } from 'engine'
import Collectible from './Collectible'

/**
 * Shows the score in the corner of the screen. Counts the items in the scene
 * when the game starts, adds up the "collected" events, and shows a message
 * when everything has been found. Put it on any entity (e.g. an empty "Game" entity).
 */
export default defineBehavior({
  name: 'ScoreDisplay',
  description: 'Shows how many items the player has collected, and a message when all are found.',
  params: {
    label: { type: 'string', default: 'Rings', label: 'Label', description: 'Word shown before the count.' },
    winMessage: { type: 'string', default: 'You found them all!', label: 'Win message', description: 'Shown when every item is collected.' },
    textColor: { type: 'color', default: '#ffffff', label: 'Text color' },
  },

  setup({ params, game }) {
    let score = 0
    let found = 0
    let total = 0

    // HUD elements added with game.addUI are removed automatically with this entity.
    const panel = game.addUI(`
      <div style="position:absolute; top:16px; left:16px; padding:8px 14px; border-radius:10px;
                  background:rgba(10,12,18,0.55); font-size:18px; font-weight:600;"></div>`)
    const banner = game.addUI(`
      <div style="position:absolute; inset:0; display:none; align-items:center; justify-content:center;
                  font-size:40px; font-weight:700; text-shadow:0 2px 12px rgba(0,0,0,0.6);"></div>`)

    const render = () => {
      panel.style.color = params.textColor
      panel.textContent = `${params.label}: ${found} / ${total}` + (score !== found ? `  (${score} points)` : '')
    }

    // Events subscribed in setup are cleaned up automatically too.
    game.events.on('collected', (event: { points: number }) => {
      found++
      score += event.points
      render()
      if (found >= total) {
        banner.textContent = params.winMessage
        banner.style.display = 'flex'
        game.after(4, () => (banner.style.display = 'none'))
      }
    })

    return {
      start() {
        // Every behavior has run setup by now, so all collectibles exist.
        total = game.findByBehavior(Collectible).length
        render()
      },
    }
  },
})
