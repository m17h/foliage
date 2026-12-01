import { defineBehavior, remember, remembered } from 'engine'

/** Sequences already played this run (scene and object), for "Plays only once" without saved progress. */
const playedThisRun = new WeakMap<object, Set<string>>()

/**
 * Plays the object's sequence (its timeline, made in the editor's Sequence
 * tab or written as a `sequence` component): when the scene starts, or when
 * a link says "play" (a lever pulled, an area entered, an enemy defeated).
 * A cutscene can hold the player still and be skipped with a button; it can
 * play only the first time. It says when it starts, ends and is skipped, so
 * links can go on from there.
 *
 * Others: `play()`, `stop()`, `restart()`, `skip()`, `playing`; game code
 * can also use `game.sequence(entity)` directly.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Sequence',
  description: 'Plays this object’s timeline (doors, camera moves, light changes, cutscenes): when the scene starts or when a link plays it.',
  category: 'Rules',
  events: [
    { name: 'started', label: 'Starts' },
    { name: 'finished', label: 'Ends' },
    { name: 'skipped', label: 'Is skipped' },
  ],
  actions: [
    { name: 'play', label: 'Play' },
    { name: 'restart', label: 'Play from the start' },
    { name: 'stop', label: 'Stop' },
    { name: 'skip', label: 'Skip to the end' },
  ],
  params: {
    playOnStart: { type: 'boolean', default: false, label: 'Plays at start', description: 'When the scene starts. Off: it waits for a link (or game code) to play it.' },
    holdPlayer: { type: 'boolean', default: false, label: 'Holds player', description: 'For cutscenes: the player can’t move while it plays.' },
    skip: { type: 'action', default: '', kind: 'button', label: 'Skip with', description: 'A button that jumps to the end (its actions still happen). None: it can’t be skipped.', when: { holdPlayer: [true] } },
    once: { type: 'boolean', default: false, label: 'Plays only once', description: 'Later plays do nothing (kept in saved progress too): a boss intro, a first-visit cutscene.', group: 'More' },
  },

  setup({ entity, params, game }) {
    const key = () => `${game.scenePath}#${entity.id}`
    const playedOnce = () => {
      if (!params.once) return false
      return playedThisRun.get(game)?.has(key()) === true || remembered(game, entity) === 'played'
    }
    const markPlayed = () => {
      if (!params.once) return
      let set = playedThisRun.get(game)
      if (!set) playedThisRun.set(game, (set = new Set()))
      set.add(key())
      remember(game, entity, 'played')
    }
    const playIt = (from?: number) => {
      if (playedOnce()) return
      const player = game.sequence(entity)
      if (!player) return
      markPlayed()
      void player.play({ holdPlayer: params.holdPlayer, ...(params.holdPlayer && params.skip ? { skip: params.skip } : {}), ...(from !== undefined ? { from } : {}) })
    }
    return {
      get playing() {
        return game.sequence(entity)?.playing ?? false
      },
      start() {
        if (params.playOnStart) playIt()
      },
      play() {
        playIt()
      },
      restart() {
        playIt(0)
      },
      stop() {
        game.sequence(entity)?.stop()
      },
      skip() {
        game.sequence(entity)?.skip()
      },
    }
  },
})
