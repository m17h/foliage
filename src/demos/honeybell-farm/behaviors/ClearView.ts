import { defineBehavior, type Entity } from 'engine'

/** These sprites stand at their bottom edge and sort by feet. Only fade the
 * canopy or roof when the farmer is walking behind it, never in front. */
export default defineBehavior({
  name: 'ClearView',
  description: 'Fade the trees and buildings tagged cover while they hide the farmer.',
  params: {
    opacity: { type: 'number', label: 'Opacity behind cover', default: 0.32, min: 0, max: 1, step: 0.05 },
  },
  setup({ game, params }) {
    let player: Entity | null
    let covers: { prop: Entity; opacity: number }[] = []
    return {
      start() {
        player = game.findByTag('player')[0] ?? null
        covers = game.findByTag('cover').map(prop => ({ prop, opacity: prop.sprite?.opacity ?? 1 }))
      },
      update(dt) {
        if (!player) return
        const { x, y } = player.position
        for (const { prop, opacity } of covers) {
          const sprite = prop.sprite
          if (!sprite || !prop.enabled) continue
          const behind = y - prop.position.y
          const hidden = behind > 0 && behind < sprite.height * prop.scale.y * 0.9
            && Math.abs(x - prop.position.x) < sprite.width * prop.scale.x * 0.46
          const goal = hidden ? opacity * params.opacity : opacity
          const delta = goal - sprite.opacity
          if (delta) sprite.opacity += Math.sign(delta) * Math.min(Math.abs(delta), dt * 5)
        }
      },
    }
  },
})
