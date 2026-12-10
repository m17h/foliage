import * as THREE from 'three'
import { defineBehavior, needsCollision, fire, gameplayUI, inventoryOf, remember, remembered, variantArt, type Entity } from 'engine'

/**
 * A chest the player opens: it gives what is inside (coins, a key, an item:
 * added to the inventory) or spawns a reusable object, and can need a key.
 * The art plays its "open" animation (or frame) when it has one; a message
 * says what was found.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Chest',
  description: 'Opened by the player: gives what is inside (coins, a key, an item) or spawns something. Can need a key.',
  category: 'Things',
  needs: { collider: {} },
  events: [
    { name: 'opened', label: 'Is opened' },
    { name: 'locked', label: 'Is tried while locked' },
  ],
  actions: [
    { name: 'open', label: 'Open' },
    { name: 'unlock', label: 'Unlock' },
  ],
  params: {
    gives: { type: 'string', default: 'coins', label: 'Holds', description: 'The counter it adds to ("coins", "key", "potion"); empty: nothing.' },
    amount: { type: 'number', default: 10, min: 0, max: 100000, step: 1, label: 'How many' },
    item: { type: 'data', of: 'row', default: '', label: 'Item', description: 'An item of game data it gives too (into the inventory that takes it).' },
    needsKey: { type: 'string', default: '', label: 'Needs a key', description: 'A counter it needs to open ("key"); empty: opens freely.' },
    spawns: { type: 'object', default: '', label: 'Spawns', description: 'A reusable object that pops out (a heart, a weapon).', group: 'More' },
    icon: { type: 'string', default: '', label: 'Icon', description: 'The HUD icon for what it holds (empty: from the name).', group: 'More' },
    message: { type: 'string', default: 'You found {amount} {name}!', label: 'Message', description: '{amount} and {name} are filled in. Empty: no message.', group: 'More' },
    sound: { type: 'sound', default: 'builtin:creak', label: 'Sound', group: 'More' },
    effect: { type: 'effect', default: 'confetti', label: 'Effect', description: 'Effect when it opens.', group: 'More' },
  },

  setup({ entity, params, game }) {
    needsCollision(entity, 'Chest', 'the player can’t open it')
    let opened = false
    let unlocked = false
    const here = new THREE.Vector3()
    /** Shows it open (its open art, the last frame of its "open" animation, or a lighter tint). */
    const showOpen = (animate: boolean) => {
      const sprite = entity.sprite
      const clip = sprite?.animations.find((a) => /^open(ed|ing)?$/i.test(a))
      const openImage = sprite ? variantArt(sprite.image, '-open') : null
      if (sprite && openImage) sprite.image = openImage
      else if (sprite && clip) {
        sprite.play(clip, { restart: true, loop: false })
        if (!animate) sprite.time = 1e6
      } else if (entity.sprite) entity.sprite.color = '#d9d0c0'
    }
    const open = (by: Entity | null) => {
      if (opened) return
      if (params.needsKey && !unlocked) {
        if (!inventoryOf(game).take(params.needsKey)) {
          gameplayUI(game).message(`It needs a ${params.needsKey}.`, 1.6)
          fire(game, entity, 'locked', { by })
          return
        }
      }
      opened = true
      remember(game, entity, 'opened')
      showOpen(true)
      entity.getWorldPosition(here)
      if (params.sound) game.sound.play(params.sound, { at: here })
      if (params.effect) game.effects?.spawn(params.effect, here.clone().add(new THREE.Vector3(0, game.sceneMode === '2d' ? 0.4 : 0.6, 0.01)), { size: game.sceneMode === '2d' ? 0.5 : 0.8, light: false })
      const counter = !!params.gives && params.amount > 0
      if (counter) {
        inventoryOf(game).add(params.gives, params.amount, params.icon || undefined)
        game.sound.play('builtin:power-up', { at: here, volume: 0.6, delay: 0.25 })
        if (params.message) gameplayUI(game).message(params.message.replace('{amount}', String(params.amount)).replace('{name}', params.gives), 2.2)
      }
      const row = params.item ? game.data.item(params.item) : null
      if (row) {
        const name = game.data.nameOf(row)
        const kind = game.inventories.placeFor(params.item)
        if (kind && game.inventories.get(kind).add(params.item, 1)) {
          if (!counter) game.sound.play('builtin:power-up', { at: here, volume: 0.6, delay: 0.25 })
          if (params.message && !counter) gameplayUI(game).message(params.message.replace('{amount}', 'a').replace('{name}', name).replace(/^You found a ([aeiou])/i, 'You found an $1'), 2.2)
        } else gameplayUI(game).message(`No room for ${name}.`, 2.2)
      }
      if (params.spawns) {
        try {
          game.spawn(params.spawns, { position: [here.x, here.y + (game.sceneMode === '2d' ? 0.8 : 1), game.sceneMode === '2d' ? entity.position.z : here.z] })
        } catch (error) {
          console.warn(`Chest: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      fire(game, entity, 'opened', { by })
    }
    return {
      get opened() {
        return opened
      },
      /** What it still holds for a counter (the HUD's totals: "3 / 10"): null once opened, or when empty. */
      get holds(): { name: string; amount: number; again: boolean } | null {
        return opened || !params.gives || params.amount <= 0 ? null : { name: params.gives, amount: params.amount, again: false }
      },
      open(by?: Entity) {
        unlocked = true
        open(by ?? null)
      },
      unlock() {
        unlocked = true
      },
      interact(by: Entity) {
        open(by)
      },
      prompt() {
        return opened ? null : 'Open'
      },
      start() {
        // Opened before (saved progress): it stays open and empty.
        if (remembered(game, entity) === 'opened') {
          opened = true
          unlocked = true
          showOpen(false)
        }
      },
    }
  },
})
