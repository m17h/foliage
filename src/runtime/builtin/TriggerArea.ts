import { defineBehavior, damageOwner, findPlayer, fire, gameplayUI, ignoredEvent, teamOf, type Entity } from 'engine'

/**
 * An invisible area that does things when something comes in, stays or goes
 * out: show a message, play a sound or an effect, open a door, spawn
 * enemies, change the scene, set a slider. Pick what on its card under
 * "When this happens" (links), no code needed.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'TriggerArea',
  description: 'Does things when the player (or anything) comes in, stays or leaves: messages, sounds, doors, spawns, scenes.',
  category: 'Rules',
  needs: { collider: { trigger: true } },
  events: [
    { name: 'entered', label: 'Something comes in' },
    { name: 'left', label: 'Something leaves' },
    { name: 'stayed', label: 'Something stays (every few seconds)' },
  ],
  actions: [
    { name: 'turnOn', label: 'Turn on' },
    { name: 'turnOff', label: 'Turn off' },
  ],
  params: {
    who: { type: 'select', default: 'player', options: [{ value: 'player', label: 'The player' }, { value: 'enemies', label: 'Enemies' }, { value: 'anything', label: 'Anything' }], label: 'Reacts to' },
    message: { type: 'string', default: '', label: 'Message', description: 'Shown when the player comes in (empty: none). More things to do: "When this happens" below.' },
    once: { type: 'boolean', default: false, label: 'Only once' },
    every: { type: 'number', default: 1, min: 0.1, max: 600, step: 0.1, unit: 's', label: 'Stays: every', description: 'How often "something stays" happens.', group: 'More' },
    on: { type: 'boolean', default: true, label: 'On', group: 'More' },
  },

  setup({ entity, params, game }) {
    const inside = new Map<Entity, number>()
    let on = params.on
    let done = false
    const counts = (e: Entity) => {
      const owner = damageOwner(e) ?? e
      if (params.who === 'player') return owner === findPlayer(game) || e === findPlayer(game)
      if (params.who === 'enemies') return teamOf(owner) === 'enemy'
      return true
    }
    return {
      /** What is inside now. */
      get inside(): Entity[] {
        return [...inside.keys()]
      },
      turnOn() {
        on = true
      },
      turnOff() {
        on = false
      },
      onTriggerEnter(other: Entity) {
        if (!counts(other)) return
        if (!on || done) {
          ignoredEvent(game, entity, 'entered', done ? 'it reacts only once (“Only once”)' : 'it is turned off')
          return
        }
        const owner = damageOwner(other) ?? other
        if ([...inside.keys()].some((e) => (damageOwner(e) ?? e) === owner)) {
          inside.set(other, 0)
          return
        }
        inside.set(other, 0)
        if (params.message) gameplayUI(game).message(params.message)
        fire(game, entity, 'entered', { by: owner })
        if (params.once) done = true
      },
      onTriggerExit(other: Entity) {
        if (!inside.has(other)) return
        inside.delete(other)
        const owner = damageOwner(other) ?? other
        if (![...inside.keys()].some((e) => (damageOwner(e) ?? e) === owner) && on) fire(game, entity, 'left', { by: owner })
      },
      fixedUpdate(dt: number) {
        if (!on) return
        for (const [e, t] of inside) {
          if (e.destroyed) {
            inside.delete(e)
            continue
          }
          if (t + dt >= params.every) {
            inside.set(e, 0)
            fire(game, entity, 'stayed', { by: damageOwner(e) ?? e })
          } else inside.set(e, t + dt)
        }
      },
    }
  },
})
