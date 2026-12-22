import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Drift',
  description: 'Bobs and sways in place, or travels slowly across and comes back: boats, buoys, the whale.',
  params: {
    bob: { type: 'number', default: 0.1, min: 0, max: 5, unit: 'm', label: 'Bob', description: 'How far it rises and falls.' },
    sway: { type: 'number', default: 1, min: 0, max: 45, unit: '°', label: 'Sway', description: 'How far it tips.' },
    period: { type: 'number', default: 5, min: 0.5, max: 120, unit: 's', label: 'Period' },
    travel: {
      type: 'number',
      default: 0,
      min: 0,
      max: 400,
      unit: 'm',
      label: 'Travels',
      description: 'Distance it swims before turning round. 0 stays.',
    },
    travelTime: { type: 'number', default: 60, min: 5, max: 600, unit: 's', label: 'Travel time', description: 'Seconds one way.' },
    call: { type: 'sound', default: '', label: 'Call', description: 'A sound it makes now and then.' },
    callEvery: { type: 'number', default: 40, min: 5, max: 300, unit: 's', label: 'Calls every' },
  },
  setup({ entity, params, game }) {
    const off = entity.position.clone().set(0, 0, 0)
    const home = entity.position.clone()
    const r0 = entity.rotation.z
    const phase = home.x * 0.7
    const sx = entity.scale.x
    let next = 12
    return {
      update(dt) {
        const t = (game.time.elapsed / params.period) * Math.PI * 2 + phase
        off.y = Math.sin(t) * params.bob
        entity.position.y = home.y + off.y
        entity.rotation.z = r0 + (Math.sin(t * 0.8 + 1) * params.sway * Math.PI) / 180
        if (params.travel > 0) {
          const k = (game.time.elapsed / params.travelTime + 0.12) % 2
          const back = k > 1
          off.x = (back ? 2 - k : k) * params.travel
          entity.position.x = home.x + off.x
          const turn = Math.min(1, (back ? k - 1 : k) * 14)
          entity.scale.x = sx * (back ? 1 - 2 * turn : -1 + 2 * turn) || 0.01
        }
        if (params.call) {
          next -= dt
          if (next <= 0) {
            next = params.callEvery * (0.7 + Math.random() * 0.6)
            game.sound.play(params.call, { volume: 0.5 })
          }
        }
      },
      edited({ transform }) {
        if (transform) home.copy(entity.position).sub(off)
      }, // moved by hand: it stays where it was put and drifts on from there
    }
  },
})
