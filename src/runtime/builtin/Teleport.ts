import * as THREE from 'three'
import { defineBehavior, damageOwner, findPlayer, fire, gameplayUI, levelFinished, restartLevel, takeArrival, travelTo, type Entity } from 'engine'

/**
 * Takes the player somewhere: to another object of this scene (a portal, a
 * ladder down, a cave mouth) or to another scene (a door out of the house,
 * the end of a level), on touch or when the player uses it. Going to a
 * scene can put the player at an object there ("Arrive at"), so two
 * Teleports make a door between scenes. One that goes nowhere can end the
 * level instead ("Ends the level": a message, then the scene starts over),
 * the exit doors of the 2D kit do. With Game rules in the scene, ending the
 * level is their win (their screen, their goal: "collect the coins first").
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Teleport',
  description: 'Takes the player to another place or another scene, on touch or when used.',
  category: 'Rules',
  needs: { collider: { trigger: true } },
  events: [
    { name: 'used', label: 'Takes the player' },
    { name: 'finished', label: 'Ends the level' },
  ],
  actions: [{ name: 'send', label: 'Take the player now' }],
  params: {
    to: { type: 'entity', label: 'Goes to', description: 'An object of this scene to arrive at (empty: use "Scene").' },
    scene: { type: 'string', default: '', label: 'Scene', description: 'Another scene to go to ("scenes/house.scene.json"; empty: stays in this one).' },
    arriveAt: { type: 'string', default: '', label: 'Arrive at', description: 'Name of an object in that scene to arrive at (empty: where its player starts).', group: 'More' },
    transition: {
      type: 'select',
      picker: 'transition',
      default: 'auto',
      options: [
        { value: 'auto', label: 'As game rules' },
        { value: 'fade', label: 'Fade' },
        { value: 'dissolve', label: 'Dissolve' },
        { value: 'iris', label: 'Iris' },
        { value: 'wipe', label: 'Wipe' },
        { value: 'pixelate', label: 'Pixelate' },
        { value: 'shutter', label: 'Shutter' },
        { value: 'none', label: 'None (cut)' },
      ],
      label: 'Scene change',
      description: 'Going to another scene: the transition this one plays (As game rules: their "Scene change", with its color and time).',
      group: 'More',
    },
    on: { type: 'select', default: 'touch', options: [{ value: 'touch', label: 'Touch' }, { value: 'use', label: 'When used' }], label: 'Works on' },
    finish: { type: 'boolean', default: false, label: 'Ends the level', description: 'When it goes nowhere (no "Goes to", no "Scene"): shows the message, then starts the scene over.' },
    finishText: { type: 'string', default: 'Level complete!', label: 'Message', description: 'Shown when it ends the level.', group: 'More' },
    restartAfter: { type: 'number', default: 2.5, min: 0, max: 30, step: 0.5, unit: 's', label: 'Starts over after', description: 'Seconds from the message to starting the scene over (0: never; the "finished" event can do something else).', group: 'More' },
    sound: { type: 'sound', default: 'builtin:portal', label: 'Sound', group: 'More' },
    effect: { type: 'effect', default: 'portal', label: 'Effect', description: 'Effect where something arrives.', group: 'More' },
  },

  setup({ entity, params, game }) {
    let cooldown = 0
    const here = new THREE.Vector3()
    const send = (who: Entity | null) => {
      if (!who || cooldown > 0) return
      fire(game, entity, 'used', { by: who })
      if (params.sound) game.sound.play(params.sound, { at: entity })
      if (params.scene) {
        // Its "Scene change" (else Game rules'), keeps the lives left, arrives at "Arrive at".
        cooldown = Infinity
        void travelTo(game, params.scene, params.arriveAt, { transition: params.transition === 'auto' ? undefined : params.transition })
        return
      }
      const to = params.to
      if (!to && params.finish) {
        // Game rules decide: their win screen, or "not yet" (their goal isn't met; the exit stays).
        const rules = levelFinished(game, entity, who)
        if (rules === 'notYet') {
          cooldown = 1.5
          return
        }
        // The end of the level: say so, then start over (a link on "finished" can load the next scene instead).
        fire(game, entity, 'finished', { by: who })
        if (params.effect) game.effects?.spawn(params.effect, entity.getWorldPosition(here), { size: game.sceneMode === '2d' ? 0.5 : 1, light: false })
        cooldown = Infinity
        if (rules === 'won') return
        if (params.finishText) gameplayUI(game).message(params.finishText, Math.max(1.5, params.restartAfter || 3))
        // Starting over puts the coins back too (the counter reads "0 / 10" again, not "10 / 20").
        if (params.restartAfter > 0) game.after(params.restartAfter, () => void restartLevel(game))
        return
      }
      if (!to) return console.warn(`Teleport: "${entity.name}" goes nowhere: on its card choose "Goes to" or a "Scene".`)
      to.getWorldPosition(here)
      if (game.sceneMode === '2d') here.z = who.position.z
      if (who.body) who.body.teleport(here)
      else who.position.copy(here)
      if (params.effect) game.effects?.spawn(params.effect, here, { size: game.sceneMode === '2d' ? 0.5 : 1, light: false })
      // The other end does not send it straight back.
      const other = to.get('Teleport') as { rest?: (s: number) => void } | null
      other?.rest?.(1)
      cooldown = 0.5
      ;(game.findByBehavior('FollowCamera2D')[0]?.get('FollowCamera2D') as { snap?: () => void } | null)?.snap?.()
    }
    return {
      /** It ends the level (goes nowhere, "Ends the level" on): Game rules count it as the exit. */
      get endsLevel() {
        return !!params.finish && !params.to && !params.scene
      },
      /** Ignores touches for `seconds` (arriving through it). */
      rest(seconds: number) {
        cooldown = Math.max(cooldown, seconds)
      },
      send(by?: Entity) {
        send(by ?? findPlayer(game))
      },
      interact(by: Entity) {
        if (params.on === 'use') send(by)
      },
      prompt() {
        // A finished level's exit offers nothing more (no prompt under "Level complete!").
        if (cooldown === Infinity) return null
        return params.on === 'use' ? (params.scene || (params.finish && !params.to) ? 'Go in' : 'Use') : null
      },
      start() {
        // Arriving from another scene at this object (or one named so).
        const name = takeArrival(game)
        if (!name) return
        const target = game.getEntity(name) ?? game.findByName(name)
        const player = findPlayer(game)
        if (!target || !player) return
        target.getWorldPosition(here)
        if (game.sceneMode === '2d') here.z = player.position.z
        if (player.body) player.body.teleport(here)
        else player.position.copy(here)
        ;(target.get('Teleport') as { rest?: (s: number) => void } | null)?.rest?.(1)
      },
      onTriggerEnter(other: Entity) {
        if (params.on !== 'touch') return
        const player = findPlayer(game)
        const owner = damageOwner(other) ?? other
        if (player && (owner === player || other === player)) send(player)
      },
      update(dt: number) {
        cooldown = Math.max(0, cooldown - dt)
      },
    }
  },
})
