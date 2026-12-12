import { defineBehavior, gameplayUI, remember, remembered, setCheckpoint, type Entity } from 'engine'

type Stage = 'dry' | 'growing' | 'ripe' | 'picked'
type Vine = { plant: Entity; stage: Stage; elapsed: number; size: number }

/** Duplicate any vine in the editor to grow the order. Progress belongs to each plant by id. */
export default defineBehavior({
  name: 'FarmDay',
  description: 'One watering can, a row of pumpkins and a market order for the whole harvest.',
  params: {
    well: { type: 'entity', label: 'Well' },
    stall: { type: 'entity', label: 'Market stall' },
    seconds: { type: 'number', default: 2, min: 0.5, max: 30, step: 0.5, label: 'Time to ripen', unit: 's' },
  },

  setup({ game, entity, params }) {
    let player: Entity | null
    let full = false
    let vines: Vine[] = []
    let picked = 0

    function publish() {
      const dry = vines.filter((v) => v.stage === 'dry').length
      const ripe = vines.some((v) => v.stage === 'ripe')
      const task = !full ? 'Fill the can at the well'
        : dry && ripe ? 'Pick pumpkins or water blossoms'
        : dry ? 'Water the yellow blossoms'
        : picked === vines.length ? 'Take the path east to market'
        : ripe ? 'Pick the orange pumpkins' : 'Watch the pumpkins grow'
      game.screens.data.set('task', task)
      game.screens.data.set('basket', picked + ' / ' + vines.length)
    }

    function show(v: Vine) {
      if (v.stage === 'picked') v.plant.enabled = false
      if (v.stage === 'ripe' && v.plant.sprite) {
        v.plant.sprite.image = 'builtin:kit/rich/top/pumpkin-vine'
        v.plant.scale.set(v.size, v.size, 1)
      }
    }

    // A farmer can work from either side of a bed. Offer only the nearest available action.
    function nearby(by: Entity) {
      const distance = (target: Entity) => by.position.distanceTo(target.position)
      if (!full) return params.well && distance(params.well) < 2.2 ? 'fill' : null
      if (picked === vines.length) return params.stall && distance(params.stall) < 2.3 ? 'sell' : null
      let nearest: Vine | null = null
      let reach = 2.35
      for (const v of vines) {
        if (v.stage !== 'dry' && v.stage !== 'ripe') continue
        const d = distance(v.plant)
        if (d < reach) {
          reach = d
          nearest = v
        }
      }
      return nearest
    }

    game.events.on('interact', (event) => {
      if (!player || event.entity !== player) return
      const target = nearby(player)
      if (!target) return
      if (target === 'sell') {
        game.events.emit('sold')
        return
      }
      if (target === 'fill') {
        full = true
        remember(game, entity, 'filled')
        game.sound.play('builtin:splash')
      } else {
        const water = target.stage === 'dry'
        target.stage = water ? 'growing' : 'picked'
        if (!water) picked++
        remember(game, target.plant, target.stage)
        show(target)
        game.sound.play(water ? 'builtin:footstep-water' : 'builtin:gem')
      }
      publish()
      setCheckpoint(game, player.position)
    })

    return {
      start() {
        player = game.findByTag('player')[0] ?? null
        full = remembered(game, entity) === 'filled'
        vines = game.findByTag('vine').map((plant) => {
          const saved = remembered(game, plant)
          const stage = saved === 'picked' || saved === 'ripe' || saved === 'growing' ? saved : 'dry'
          return { plant, stage, elapsed: 0, size: plant.scale.x }
        })
        vines.forEach(show)
        picked = vines.filter((v) => v.stage === 'picked').length
        publish()
      },
      update(dt) {
        if (!player || entity.get('GameRules')?.state !== 'playing') return
        for (const v of vines) {
          if (v.stage !== 'growing') continue
          v.elapsed += dt
          const growth = Math.min(1, v.elapsed / params.seconds)
          v.plant.scale.y = v.size * (0.65 + growth * 0.6)
          if (growth === 1) {
            v.stage = 'ripe'
            remember(game, v.plant, 'ripe')
            show(v)
            game.sound.play('builtin:power-up', { volume: 0.35 })
            publish()
          }
        }
        const target = nearby(player)
        if (!target) return
        const label = target === 'fill' ? 'Fill watering can' : target === 'sell' ? 'Sell harvest'
          : target.stage === 'dry' ? 'Water blossom' : 'Pick pumpkin'
        gameplayUI(game).prompt(label, 'interact')
      },
    }
  },
})
