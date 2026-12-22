import { defineBehavior, gameplayUI, remember, remembered, setCheckpoint, type Entity } from 'engine'

const REACH = 2.2

/** Take the crates one by one. Each one is saved, so Continue goes on with those left. */
export default defineBehavior({
  name: 'TakeCrates',
  description: 'Take every object tagged crate, saving after each one.',
  setup({ game }) {
    let player: Entity | null = null
    let crates: Entity[] = []
    const left = () => crates.filter((crate) => crate.enabled)
    const show = () => game.screens.data.set('crates', `Crates ${crates.length - left().length} / ${crates.length}`)
    const nearby = (by: Entity) => left().find((crate) => by.position.distanceTo(crate.position) < REACH) ?? null

    game.events.on('interact', (event) => {
      const crate = player && event.entity === player ? nearby(player) : null
      if (!player || !crate) return
      crate.enabled = false
      remember(game, crate, 'taken')
      game.sound.play('builtin:pickup')
      show()
      setCheckpoint(game, player.position)
      if (!left().length) game.events.emit('all-crates')
    })

    return {
      start() {
        player = game.findByTag('player')[0] ?? null
        crates = game.findByTag('crate')
        for (const crate of crates) if (remembered(game, crate) === 'taken') crate.enabled = false
        show()
      },
      update() {
        if (player && nearby(player)) gameplayUI(game).prompt('Take crate', 'interact')
      },
    }
  },
})
