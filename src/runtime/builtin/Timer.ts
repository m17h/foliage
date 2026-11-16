import { defineBehavior, fire, gameplayUI } from 'engine'

/**
 * A countdown or a stopwatch: a race against time, a door that stays open
 * ten seconds, waves of enemies every minute. It starts with the scene or
 * when a link starts it, can repeat, can show on the HUD, and says when it
 * runs out ("finished") so links can act on it.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Timer',
  description: 'Counts down (or up) and says when time runs out; can repeat and show on the HUD.',
  category: 'Rules',
  events: [
    { name: 'finished', label: 'Time runs out' },
    { name: 'second', label: 'Every second' },
  ],
  actions: [
    { name: 'begin', label: 'Start' },
    { name: 'pause', label: 'Pause' },
    { name: 'reset', label: 'Start over' },
    { name: 'addTime', label: 'Add time', value: 'Seconds' },
  ],
  params: {
    seconds: { type: 'number', default: 30, min: 0.1, max: 86400, step: 1, unit: 's', label: 'Time' },
    starts: { type: 'select', default: 'scene', options: [{ value: 'scene', label: 'With the scene' }, { value: 'link', label: 'When a link starts it' }], label: 'Starts' },
    repeat: { type: 'boolean', default: false, label: 'Repeats' },
    show: { type: 'boolean', default: false, label: 'Shows on screen', description: 'A message with the time left, updated each second.' },
    countUp: { type: 'boolean', default: false, label: 'Counts up', description: 'A stopwatch: "finished" when it reaches the time.', group: 'More' },
  },

  setup({ entity, params, game }) {
    let left = params.seconds
    let running = params.starts === 'scene'
    let lastWhole = Math.ceil(left)
    const label = (s: number) => {
      const v = Math.max(0, params.countUp ? params.seconds - s : s)
      const m = Math.floor(v / 60)
      const sec = Math.floor(v % 60)
      return m > 0 ? `${m}:${String(sec).padStart(2, '0')}` : `${sec}`
    }
    return {
      get left() {
        return left
      },
      get running() {
        return running
      },
      begin() {
        running = true
      },
      pause() {
        running = false
      },
      reset() {
        left = params.seconds
        lastWhole = Math.ceil(left)
      },
      addTime(_by: unknown, value: unknown) {
        left += Number(value) || 0
      },
      update(dt: number) {
        if (!running) return
        left -= dt
        const whole = Math.ceil(left)
        if (whole !== lastWhole) {
          lastWhole = whole
          fire(game, entity, 'second', { left: Math.max(0, left) })
          if (params.show) gameplayUI(game).message(label(Math.max(0, left)), 1.2)
        }
        if (left <= 0) {
          fire(game, entity, 'finished', {})
          if (params.repeat) left += params.seconds
          else running = false
        }
      },
    }
  },
})
