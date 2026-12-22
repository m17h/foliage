import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Afloat',
  description: 'Bobs on the water and drifts round a little loop.',
  params: {
    bob: { type: 'number', default: 0.07, min: 0, max: 0.5, step: 0.01, unit: 'm', label: 'Bob' },
    drift: { type: 'number', default: 1.1, min: 0, max: 5, step: 0.1, unit: 'm', label: 'Drift' },
  },
  setup({ entity, params, game }) {
    const at = entity.position.clone()
    const yaw = entity.rotation.y
    return {
      update() {
        const t = game.time.elapsed
        entity.position.set(
          at.x + Math.sin(t * 0.13) * params.drift,
          at.y + Math.sin(t * 1.5) * params.bob,
          at.z + Math.sin(t * 0.21) * params.drift * 0.6,
        )
        entity.rotation.set(Math.sin(t * 1.1) * 0.05, yaw + Math.sin(t * 0.17) * 0.35, Math.sin(t * 1.4 + 1) * 0.07)
      },
      edited(change: { transform?: unknown }) {
        if (change.transform) at.copy(entity.position)
      },
    }
  },
})
