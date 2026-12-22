import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Current',
  description: 'Moving water: carries the submarine and loose things along inside its area.',
  params: {
    width: { type: 'number', default: 6, min: 1, max: 80, unit: 'm', label: 'Width' },
    height: { type: 'number', default: 10, min: 1, max: 80, unit: 'm', label: 'Height' },
    flow: { type: 'vec3', default: [0, -2, 0], label: 'Flow', description: 'Direction and strength.' },
  },
  setup({ entity, params, game }) {
    return {
      fixedUpdate(dt) {
        const inside = (e: any) =>
          Math.abs(e.position.x - entity.position.x) < params.width / 2 && Math.abs(e.position.y - entity.position.y) < params.height / 2
        const sub = game.getEntity('dunnock')
        if (sub && inside(sub)) sub.get('Submarine')?.carry(params.flow.x, params.flow.y)
        for (const t of game.findByBehavior('Grabbable')) {
          const g = t.get('Grabbable')!
          if (inside(t) && g.free() && !g.stuck()) {
            t.body!.velocity.x += params.flow.x * dt * 0.6
            t.body!.velocity.y += params.flow.y * dt * 0.3
          }
        }
      },
    }
  },
})
