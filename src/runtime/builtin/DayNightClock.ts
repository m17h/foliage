import * as THREE from 'three'
import { defineBehavior, fire } from 'engine'

/**
 * A day that passes while the game plays: in 3D it turns the sun (the sky,
 * fog, shadows and moods follow); in 2D it tints the scene's layers from
 * morning light through a warm dusk to a blue night. It says when morning,
 * evening and night begin, so lamps and night enemies can be linked to it.
 *
 * Others: `hour` (0..24, can be set), `isNight`.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'DayNightClock',
  description: 'Time of day passes while playing: turns the sun in 3D, tints the scene in 2D.',
  category: 'Rules',
  events: [
    { name: 'morning', label: 'Morning begins' },
    { name: 'evening', label: 'Evening begins' },
    { name: 'night', label: 'Night begins' },
  ],
  actions: [{ name: 'setHour', label: 'Set the time', value: 'Hour (0-24)' }],
  params: {
    dayLength: { type: 'number', default: 6, min: 0.1, max: 1440, step: 0.5, unit: 'min', label: 'A day lasts', description: 'Real minutes for a whole day and night.' },
    startAt: { type: 'number', default: 9, min: 0, max: 24, step: 0.25, unit: 'h', label: 'Starts at' },
    nightTint: { type: 'color', default: '#4a5a9a', label: 'Night color', description: '2D: the color the scene turns at night.', group: 'More' },
    duskTint: { type: 'color', default: '#ffb07a', label: 'Dusk color', group: 'More' },
    paused: { type: 'boolean', default: false, label: 'Paused', group: 'More' },
  },

  setup({ entity, params, game }) {
    let hour = params.startAt
    let phase = ''
    const day = new THREE.Color('#ffffff')
    const out = new THREE.Color()
    const dusk = new THREE.Color()
    const night = new THREE.Color()
    const phaseOf = (h: number) => (h >= 6 && h < 18 ? 'morning' : h >= 18 && h < 20.5 ? 'evening' : 'night')
    /** 2D tint for an hour: day white, dusk warm around 6-7 pm and 6 am, night blue. */
    const tint = (h: number) => {
      dusk.set(params.duskTint)
      night.set(params.nightTint)
      const d = (from: number, to: number) => THREE.MathUtils.clamp((h - from) / (to - from), 0, 1)
      if (h >= 7 && h < 17) return out.copy(day)
      if (h >= 17 && h < 19) return out.copy(day).lerp(dusk, d(17, 19))
      if (h >= 19 && h < 21) return out.copy(dusk).lerp(night, d(19, 21))
      if (h >= 21 || h < 5) return out.copy(night)
      if (h >= 5 && h < 6) return out.copy(night).lerp(dusk, d(5, 6))
      return out.copy(dusk).lerp(day, d(6, 7))
    }
    const apply = () => {
      if (game.sceneMode === '2d') {
        const hex = `#${tint(hour).getHexString()}`
        for (const layer of game.layers.list) if (!layer.fill || layer.fill.kind === 'color' || layer.fill.kind === 'gradient') layer.tint = hex
      } else game.sky.timeOfDay = hour
      const p = phaseOf(hour)
      if (p !== phase) {
        const first = phase === ''
        phase = p
        if (!first) fire(game, entity, p, { hour })
      }
    }
    return {
      get hour() {
        return hour
      },
      set hour(h: number) {
        hour = ((h % 24) + 24) % 24
        apply()
      },
      get isNight() {
        return phaseOf(hour) === 'night'
      },
      setHour(_by: unknown, value: unknown) {
        const h = Number(value)
        if (Number.isFinite(h)) {
          hour = ((h % 24) + 24) % 24
          apply()
        }
      },
      start() {
        apply()
      },
      /** Its settings changed by hand in the editor's paused game: a new start hour is the hour now; tints show at once. */
      edited(change) {
        if (change.params?.includes('startAt')) hour = ((params.startAt % 24) + 24) % 24
        if (change.params) apply()
      },
      update(dt: number) {
        if (params.paused) return
        hour = (hour + (dt / 60 / Math.max(0.01, params.dayLength)) * 24) % 24
        apply()
      },
    }
  },
})
