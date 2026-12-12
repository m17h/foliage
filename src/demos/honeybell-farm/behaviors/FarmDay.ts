import { defineBehavior, gameplayUI, remember, remembered, setCheckpoint, type Entity } from 'engine'

type Stage = 'dry' | 'growing' | 'ripe' | 'picked'
type Vine = { plant: Entity; stage: Stage; elapsed: number; size: number }
type Phase = 'empty' | 'filled' | 'wheat' | 'pie'

/** Duplicate any vine in the editor to grow the order. Progress belongs to each plant by id. */
export default defineBehavior({
  name: 'FarmDay',
  description: 'Sell the pumpkins, then gather wheat and bake a pie for the stall.',
  params: {
    well: { type: 'entity', label: 'Well' },
    stall: { type: 'entity', label: 'Market stall' },
    gate: { type: 'entity', label: 'Wheat gate' },
    seconds: { type: 'number', default: 2, min: 0.5, max: 30, step: 0.5, label: 'Time to ripen', unit: 's' },
    bundles: { type: 'number', default: 3, min: 0, max: 12, step: 1, label: 'Wheat for pie' },
    home: { type: 'entity', label: 'Farmhouse' },
    pie: { type: 'entity', label: 'Carried pie' },
  },

  setup({ game, entity, params }) {
    let player: Entity | null
    let phase: Phase = 'empty'
    let vines: Vine[] = []
    let picked = 0
    let wheat: Entity[] = []
    let needed = 0
    let cut = 0
    let direction = ''

    // On narrow views the field can be offscreen at the market, and the
    // farmhouse can be offscreen at the gate. Follow the fork in the path.
    function directions() {
      if (!player || phase !== 'wheat') return
      const { x, y } = player.position
      const gate = params.gate?.position
      const door = params.home?.position
      let task = 'Cut wheat below the gate'
      if (cut >= needed) {
        if (gate && y < gate.y + 0.5) task = '↑  Leave through the gate'
        else if (door && y > door.y) task = 'Go around to the front door'
        else if (door && x > door.x + 1.5) task = '←  Follow the path home'
        else task = 'Bake at the farmhouse door'
      } else if (gate && y > gate.y) {
        if (x > gate.x + 0.8) task = '←  Find the wheat sign'
        else if (x < gate.x - 0.8) task = 'Find the wheat sign  →'
        else task = '↓  Cut wheat below the gate'
      }
      if (direction === task) return
      direction = task
      game.screens.data.set('task', task)
    }

    function publish() {
      if (params.pie) params.pie.enabled = phase === 'pie'
      if (phase === 'wheat' || phase === 'pie') {
        if (phase === 'pie') game.screens.data.set('task', 'Take the pie east to market')
        else directions()
        game.screens.data.set('basket', phase === 'pie' ? 'Pumpkin pie' : 'Wheat   ' + cut + ' / ' + needed)
        return
      }
      const dry = vines.filter((v) => v.stage === 'dry').length
      const ripe = vines.some((v) => v.stage === 'ripe')
      const task = phase === 'empty' ? 'Fill the can at the well'
        : dry && ripe ? 'Pick pumpkins or water blossoms'
        : dry ? 'Water the yellow blossoms'
        : picked === vines.length ? 'Take the path east to market'
        : ripe ? 'Pick the orange pumpkins' : 'Watch the pumpkins grow'
      game.screens.data.set('task', task)
      game.screens.data.set('basket', 'Pumpkins   ' + picked + ' / ' + vines.length)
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
      if (phase === 'empty') return params.well && distance(params.well) < 2.2 ? 'fill' : null
      if (phase === 'pie') return params.stall && distance(params.stall) < 2.3 ? 'deliver' : null
      if (phase === 'wheat') {
        if (cut >= needed) {
          // The farmhouse pivot marks the front step. The path below it is three tiles wide.
          const door = params.home?.position
          return door && by.position.y < door.y && door.y - by.position.y < 2.2 && Math.abs(by.position.x - door.x) < 1.5 ? 'bake' : null
        }
        let closest: Entity | null = null
        let reach = 1.65
        for (const plant of wheat) {
          if (!plant.enabled) continue
          const d = distance(plant)
          if (d < reach) {
            reach = d
            closest = plant
          }
        }
        return closest ? { wheat: closest } : null
      }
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
      if (target === 'deliver' || (target === 'sell' && !needed)) {
        if (params.pie) params.pie.enabled = false
        game.events.emit('sold')
        return
      }
      if (target === 'fill') {
        phase = 'filled'
        game.sound.play('builtin:splash')
      } else if (target === 'sell') {
        phase = 'wheat'
        game.sound.play('builtin:coin')
        gameplayUI(game).message('Sold! “Could you bake a pumpkin pie?”', 3)
      } else if (target === 'bake') {
        phase = 'pie'
        game.sound.play('builtin:power-up')
      } else if ('wheat' in target) {
        target.wheat.enabled = false
        remember(game, target.wheat, 'cut')
        cut++
        game.sound.play('builtin:pickup')
      } else {
        const water = target.stage === 'dry'
        target.stage = water ? 'growing' : 'picked'
        if (!water) picked++
        remember(game, target.plant, target.stage)
        show(target)
        game.sound.play(water ? 'builtin:footstep-water' : 'builtin:gem')
      }
      remember(game, entity, phase)
      publish()
      setCheckpoint(game, player.position)
    })

    return {
      start() {
        player = game.findByTag('player')[0] ?? null
        wheat = game.findByTag('wheat').filter((plant) => plant.enabled)
        needed = params.home ? Math.min(wheat.length, Math.round(params.bundles)) : 0
        for (const plant of wheat) {
          if (remembered(game, plant) !== 'cut') continue
          plant.enabled = false
          cut++
        }
        const saved = remembered(game, entity)
        phase = saved === 'pie' || saved === 'wheat' || saved === 'filled' ? saved : 'empty'
        if (phase === 'wheat' && !params.home) phase = 'filled'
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
        directions()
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
          : target === 'bake' ? 'Bake pumpkin pie' : target === 'deliver' ? 'Sell pumpkin pie'
          : 'wheat' in target ? 'Cut wheat'
          : target.stage === 'dry' ? 'Water blossom' : 'Pick pumpkin'
        gameplayUI(game).prompt(label, 'interact')
      },
    }
  },
})
