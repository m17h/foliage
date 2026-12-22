import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'AirSupply',
  description: 'The air in the tank: runs down under water, fills at the surface and in pockets of trapped air.',
  params: {
    tank: {
      type: 'number',
      default: 70,
      min: 10,
      max: 300,
      unit: 's',
      label: 'Air in the tank',
      description: 'Seconds she can stay down with a full tank.',
    },
    fill: {
      type: 'number',
      default: 26,
      min: 2,
      max: 200,
      unit: 's/s',
      label: 'Filling',
      description: 'Seconds of air gained per second at the surface.',
    },
    lowAt: { type: 'number', default: 0.27, min: 0.05, max: 0.6, label: 'Low at', description: 'Share of the tank where the warning starts.' },
    warning: { type: 'sound', default: 'sounds/air-low.sound.json', label: 'Low air sound', group: 'Sounds' },
    breath: { type: 'sound', default: 'sounds/air-fill.sound.json', label: 'Filling sound', group: 'Sounds' },
  },
  setup({ entity, params, game }) {
    let tank = params.tank
    let air = tank
    let effort = 1
    let out = false
    let beat = 0
    let filling = false
    let hurt = 0
    return {
      update(dt) {
        if (out) return
        const top = entity.get('Submarine')?.surfaceAt(entity.position.x, entity.position.y) ?? 0
        const breathing = entity.position.y > top - 1.2
        if (breathing) {
          if (!filling && air < tank * 0.93) game.sound.play(params.breath, { volume: 0.8 })
          air = Math.min(tank, air + params.fill * dt)
        } else air -= effort * dt
        filling = breathing
        hurt = Math.max(0, hurt - dt * 1.6)
        const share = air / tank
        if (share < params.lowAt && !breathing) {
          beat -= dt
          if (beat <= 0) {
            beat = 0.45 + share * 4
            game.sound.play(params.warning, { volume: 0.7 })
          }
        } else beat = 0
        if (air <= 0) {
          air = 0
          out = true
          game.events.emit('air-out')
        }
      },
      /** 0 empty .. 1 full */
      share: () => air / tank,
      seconds: () => air,
      filling: () => filling,
      low: () => air / tank < params.lowAt,
      hurt: () => hurt,
      setEffort(x: number) {
        effort = x
      },
      spend(seconds: number) {
        air = Math.max(0.01, air - seconds)
        hurt = 1
        game.events.emit('air-lost', { seconds })
      },
      add(seconds: number) {
        air = Math.min(tank, air + seconds)
      },
      enlarge(seconds: number) {
        tank += seconds
        air = Math.min(tank, air + seconds)
      },
      refill() {
        air = tank
        out = false
      },
    }
  },
})
