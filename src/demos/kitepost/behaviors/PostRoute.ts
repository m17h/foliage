import { defineBehavior, gameplayUI, remember, remembered, setCheckpoint, type Entity } from 'engine'

/** The red boxes set the route from left to right. Gold stamps are a bonus.
 * Move or duplicate either kind of object to change the route in the editor. */
export default defineBehavior({
  name: 'PostRoute',
  description: 'Island mail run. Land beside the floating letter to deliver it and save.',
  params: {
    letter: { type: 'entity', label: 'Next delivery marker' },
    sails: { type: 'entity', label: 'Windmill sails' },
    spin: { type: 'number', label: 'Mill speed', default: 5, min: 0, max: 30, step: 1, unit: 'rpm' },
    reach: { type: 'number', label: 'Delivery distance', default: 1.25, min: 0.5, max: 2, step: 0.05, unit: 'm' },
  },

  setup({ game, entity, params }) {
    let player: Entity | null
    let stops: Entity[] = []
    let stamps: Entity[] = []
    let delivered = 0
    let collected = 0
    let behind = false

    function publish() {
      const stop = stops[0]
      const label = stop ? (behind ? '←  ' + stop.name : stop.name + '  →') : 'Route complete'
      game.screens.data.set('route', delivered + ' / ' + (delivered + stops.length) + '   ' + label)
      game.screens.data.set('stamps', 'Stamps   ' + collected + ' / ' + stamps.length)
    }

    function markNext() {
      const box = stops[0]
      if (!params.letter) return
      params.letter.enabled = !!box
      if (box) params.letter.position.copy(box.position).y += 2.5
    }

    return {
      start() {
        player = game.findByTag('player')[0] ?? null
        stops = game.findByTag('postbox').filter(e => e.enabled).sort((a, b) => a.position.x - b.position.x)
        stamps = game.findByTag('stamp').filter(e => e.enabled)
        // Store progress by object id. A missing or moved box cannot change another one's flag.
        for (const stamp of stamps) {
          if (remembered(game, stamp) !== 'taken') continue
          stamp.enabled = false
          collected++
        }
        stops = stops.filter(box => {
          if (remembered(game, box) !== 'delivered') return true
          box.sprite?.play('delivered')
          delivered++
          return false
        })
        markNext()
        publish()
      },

      update(dt) {
        if (!player || entity.get('GameRules')?.state !== 'playing') return
        if (params.sails) params.sails.rotation.z -= params.spin * Math.PI * dt / 30
        const feet = player.position
        for (const stamp of stamps) {
          if (!stamp.enabled || Math.abs(stamp.position.x - feet.x) > 0.78) continue
          const y = stamp.position.y - feet.y
          if (y < -0.36 || y > 2.12) continue
          stamp.enabled = false
          remember(game, stamp, 'taken')
          game.sound.play('builtin:coin')
          game.effects?.spawn('magic-sparkle', stamp.position, { size: 0.5, light: false })
          collected++
          publish()
          game.events.emit('stamp-collected', { count: collected })
        }

        const box = stops[0]
        if (!box) {
          // A creator may have removed all remaining stops between visits.
          if (delivered) game.events.emit('mail-delivered')
          return
        }
        const dx = feet.x - box.position.x
        if (behind !== (dx > params.reach)) {
          behind = dx > params.reach
          publish()
        }
        if (Math.abs(dx) > params.reach || Math.abs(feet.y - box.position.y) > 0.35 ||
            player.get('PlatformerCharacter')?.state !== 'ground') return
        box.sprite?.play('delivered')
        delivered++
        stops.shift()
        markNext()
        game.effects?.spawn('magic-sparkle', box.position.clone().setY(box.position.y + 1.7), { size: 1, light: false })
        publish()
        game.events.emit('letter-posted', { count: delivered })
        if (!stops.length) {
          // Keep Continue at the last checkpoint with a delivery still to make.
          game.events.emit('mail-delivered')
          return
        }
        remember(game, box, 'delivered')
        setCheckpoint(game, box.position.clone().setY(box.position.y + 0.05))
        game.sound.play('builtin:power-up')
        gameplayUI(game).message(delivered === 1 ? 'Posted! Jump again in the air to cross wide gaps.' : 'Posted! On to ' + stops[0]!.name + '.', 3)
      },
    }
  },
})
