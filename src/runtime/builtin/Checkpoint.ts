import * as THREE from 'three'
import { defineBehavior, checkpointOf, damageOwner, findPlayer, fire, gameplayUI, healthOf, remember, remembered, setCheckpoint, type Entity } from 'engine'

/**
 * Where the player comes back after a defeat (Health "At zero": comes back
 * at the checkpoint) or a pit (Hazard "Sends back"). Touching it makes it
 * the one in use, with a sound and a sparkle; it can heal too. The art plays
 * its "on" (or "lit", "active") animation once reached, if it has one.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Checkpoint',
  description: 'Where the player comes back after a defeat or a fall. Touching it saves the place.',
  category: 'Rules',
  needs: { collider: { trigger: true } },
  events: [{ name: 'reached', label: 'Is reached' }],
  actions: [{ name: 'use', label: 'Make it the checkpoint' }],
  params: {
    heals: { type: 'boolean', default: true, label: 'Heals', description: 'Reaching it fills the player’s health.' },
    sound: { type: 'sound', default: 'builtin:sparkle', label: 'Sound', group: 'More' },
    effect: { type: 'effect', default: 'magic-sparkle', label: 'Effect', description: 'Effect when it is reached.', group: 'More' },
    message: { type: 'string', default: '', label: 'Message', description: 'Shown when reached (empty: none).', group: 'More' },
  },

  setup({ entity, params, game }) {
    let reached = false
    const here = new THREE.Vector3()
    /** Shows it lit: its "on" animation, or a warm tint. */
    const light = () => {
      const sprite = entity.sprite
      const clip = sprite?.animations.find((a) => /^(on|lit|active|reached|raised)$/i.test(a))
      if (sprite && clip) sprite.play(clip, { restart: true })
      else if (sprite) sprite.color = '#fff2a8'
    }
    const reach = (by: Entity | null) => {
      entity.getWorldPosition(here)
      // Remembered before the checkpoint is set: setting it saves the progress (when the game saves).
      remember(game, entity, 'reached')
      setCheckpoint(game, here)
      if (params.heals) healthOf(by)?.heal(1e9)
      if (reached) return
      reached = true
      for (const other of game.findByBehavior('Checkpoint')) if (other !== entity) (other.get('Checkpoint') as { reset?: () => void } | null)?.reset?.()
      if (params.sound) game.sound.play(params.sound, { at: here })
      if (params.effect) game.effects?.spawn(params.effect, here.clone().add(new THREE.Vector3(0, game.sceneMode === '2d' ? 0.5 : 1, 0.01)), { size: game.sceneMode === '2d' ? 0.6 : 1, light: false })
      light()
      if (params.message) gameplayUI(game).message(params.message, 2)
      fire(game, entity, 'reached', { by })
    }
    return {
      get reached() {
        return reached
      },
      use() {
        reach(findPlayer(game))
      },
      /** Moved by hand (the editor's paused game): when it is the checkpoint in use, the player comes back where it is now. */
      edited(change) {
        if (change.transform && reached) setCheckpoint(game, entity.getWorldPosition(here))
      },
      /** Another checkpoint was reached: this one is not the one in use. */
      reset() {
        reached = false
        const sprite = entity.sprite
        if (sprite && !sprite.animations.some((a) => /^(on|lit|active|reached|raised)$/i.test(a))) sprite.color = '#ffffff'
      },
      onTriggerEnter(other: Entity) {
        const player = findPlayer(game)
        const owner = damageOwner(other) ?? other
        if (player && (owner === player || other === player)) reach(player)
      },
      start() {
        // The game continued at this checkpoint (saved progress): it is the one in use, lit, quietly.
        const at = checkpointOf(game)
        if (!at || remembered(game, entity) !== 'reached') return
        entity.getWorldPosition(here)
        if (here.distanceTo(at) > 0.05) return
        reached = true
        light()
      },
    }
  },
})
