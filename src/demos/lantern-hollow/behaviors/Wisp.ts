import { defineBehavior } from 'engine'

/**
 * A floating light that drifts in a lazy figure eight around where it was
 * placed. Give the entity a glowing sprite and a point light (as a child or
 * on itself); lit sprites nearby pick up its light as it moves.
 */
export default defineBehavior({
  name: 'Wisp',
  description: 'A little light that drifts around in a figure eight, lighting what it passes.',
  params: {
    width: { type: 'number', default: 3, min: 0, max: 20, step: 0.1, unit: 'm', label: 'Width', description: 'How far it drifts left and right.' },
    height: { type: 'number', default: 1, min: 0, max: 10, step: 0.1, unit: 'm', label: 'Height', description: 'How far it drifts up and down.' },
    speed: { type: 'number', default: 0.6, min: 0, max: 5, step: 0.05, unit: 'rad/s', label: 'Speed', description: 'How fast it drifts.' },
    flicker: { type: 'number', default: 0.15, min: 0, max: 1, step: 0.01, unit: '×', label: 'Flicker', description: 'How much its light flickers, like a flame.' },
  },

  setup({ entity, params, game }) {
    const center = entity.position.clone()
    // The light is on this entity or one of its children.
    const light = entity.light ?? entity.children.find((child) => child.light)?.light ?? null
    const baseIntensity = light?.intensity ?? 0
    // Where in its figure eight it is (0 at the center, as when the game starts).
    let shift = 0

    return {
      /** Moved by hand in the paused game: it drifts around the new place, starting there (no jump). */
      edited(change) {
        if (!change.transform) return
        center.copy(entity.position)
        shift = -game.time.elapsed * params.speed
      },

      update() {
        const t = game.time.elapsed * params.speed + shift
        entity.position.x = center.x + Math.sin(t) * params.width * 0.5
        entity.position.y = center.y + Math.sin(t * 2) * params.height * 0.5
        if (light) {
          const wobble = Math.sin(game.time.elapsed * 13.7) * 0.6 + Math.sin(game.time.elapsed * 7.3) * 0.4
          light.intensity = baseIntensity * (1 + wobble * params.flicker)
        }
      },
    }
  },
})
