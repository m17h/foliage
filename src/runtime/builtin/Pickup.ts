import * as THREE from 'three'
import { defineBehavior, damageOwner, findPlayer, fire, healthOf, inventoryOf, remember, remembered, type Entity } from 'engine'

/**
 * Something the player picks up by touching it: a coin, a gem, a key, a
 * heart, a potion. It adds to a counter or the inventory (shown by the HUD
 * with its icon), or heals. It bobs, plays a sound and an effect, and can
 * come back after a while. One that never comes back stays taken in saved
 * progress (Continue doesn't bring it back).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Pickup',
  description: 'Picked up on touch: adds to a counter (coins, keys) or heals. Bobs, makes a sound.',
  category: 'Things',
  needs: { collider: { trigger: true } },
  events: [{ name: 'collected', label: 'Is picked up' }],
  actions: [{ name: 'respawn', label: 'Come back' }],
  params: {
    gives: { type: 'select', default: 'counter', options: [{ value: 'counter', label: 'Adds to a counter' }, { value: 'health', label: 'Heals' }, { value: 'both', label: 'Both' }], label: 'Gives' },
    name: { type: 'string', default: 'coins', label: 'Counter', description: 'What it adds to: "coins", "keys", "gold key", "arrows"... (the HUD shows it by this name).', when: { gives: ['counter', 'both'] } },
    amount: { type: 'number', default: 1, min: -1000, max: 100000, step: 1, label: 'How many' },
    heals: { type: 'number', default: 1, min: 0, max: 100000, step: 0.5, label: 'Heals', when: { gives: ['health', 'both'] } },
    icon: { type: 'string', default: '', label: 'Icon', description: 'What the HUD shows for the counter: coin, ring, key, gem, heart, star, potion, arrow, bomb, apple, scroll, or an image (empty: from the name).', group: 'More', when: { gives: ['counter', 'both'] } },
    bob: { type: 'boolean', default: true, label: 'Bobs', group: 'More' },
    sound: { type: 'sound', default: 'builtin:coin', label: 'Sound', group: 'More' },
    effect: { type: 'effect', default: 'coin-pickup', label: 'Effect', description: 'Effect when it is picked up (a healing one shows the heal effect instead of the coin one).', group: 'More' },
    comesBack: { type: 'number', default: 0, min: 0, max: 3600, step: 0.5, unit: 's', zero: 'Never', label: 'Comes back after', group: 'More' },
    onlyWhenHurt: { type: 'boolean', default: true, label: 'Only when hurt', description: 'Healing pickups stay put while the player is at full health.', group: 'More', when: { gives: ['health'] } },
  },

  setup({ entity, params, game }) {
    const base = entity.position.clone()
    const phase = Math.random() * Math.PI * 2
    let taken = false
    const at = new THREE.Vector3()

    const collect = (by: Entity) => {
      if (taken) return
      const health = healthOf(by)
      const heals = params.gives === 'health' || params.gives === 'both'
      if (params.gives === 'health' && params.onlyWhenHurt && health && health.amount >= health.max) return
      taken = true
      if (params.gives !== 'health' && params.name) inventoryOf(game).add(params.name, params.amount, params.icon || undefined)
      if (heals) health?.heal(params.heals)
      entity.getWorldPosition(at)
      if (params.sound) game.sound.play(params.gives === 'health' && params.sound === 'builtin:coin' ? 'builtin:heal' : params.sound, { at })
      // Like the sound: a healing pickup with the coin's effect shows healing instead.
      const effect = params.gives === 'health' && params.effect === 'coin-pickup' ? 'heal' : params.effect
      if (effect) game.effects?.spawn(effect, at, { size: game.sceneMode === '2d' ? 0.6 : 1, light: false })
      fire(game, entity, 'collected', { by, name: params.name, amount: params.amount })
      if (params.comesBack <= 0) remember(game, entity, 'taken')
      if (params.comesBack > 0) {
        // Disabled objects get no updates: the game's timer brings it back.
        entity.enabled = false
        game.after(params.comesBack, () => {
          if (entity.destroyed) return
          taken = false
          entity.enabled = true
        })
      } else entity.destroy()
    }

    return {
      /** Moved by hand (the editor's paused game): it bobs where it was put. */
      edited(change) {
        if (change.transform) base.add(entity.position).sub(change.transform.position)
      },
      /** What it still holds for a counter (the HUD's totals: "3 / 10"): null once taken, or when it only heals. `again`: it comes back. */
      get holds(): { name: string; amount: number; again: boolean } | null {
        if (taken || params.gives === 'health' || !params.name) return null
        return { name: params.name, amount: params.amount, again: params.comesBack > 0 }
      },
      /** Picks it up for `by` (the player by default). */
      collect(by?: Entity) {
        const who = by ?? findPlayer(game)
        if (who) collect(who)
      },
      respawn() {
        taken = false
        entity.enabled = true
      },
      start() {
        // Taken before (saved progress, or a scene come back to while the game saves): gone, quietly.
        if (params.comesBack <= 0 && remembered(game, entity) === 'taken') {
          taken = true
          entity.destroy()
        }
      },
      onTriggerEnter(other: Entity) {
        const owner = damageOwner(other) ?? other
        const player = findPlayer(game)
        if (player && (owner === player || other === player)) collect(player)
      },
      update(dt: number) {
        if (params.bob && !taken) {
          const t = game.time.elapsed * 3 + phase
          entity.position.y = base.y + Math.sin(t) * (game.sceneMode === '2d' ? 0.06 : 0.12)
          if (game.sceneMode !== '2d') entity.rotation.y += dt * 1.6
        }
      },
    }
  },
})
