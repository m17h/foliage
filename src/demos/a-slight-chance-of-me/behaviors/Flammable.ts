import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { clamp } from '../lib/world'
import { rainOn, storm, story, wish } from '../lib/town'

export default defineBehavior({
  name: 'Flammable',
  description: 'Burns when lightning hits it (or when its own wish begins) until enough rain falls on it.',
  params: {
    fire: { type: 'effect', default: 'effects/match-fire.effect.json', label: 'Fire' },
    high: { type: 'number', default: 2.4, min: 0, max: 8, step: 0.1, unit: 'm', label: 'Fire height' },
    size: { type: 'number', default: 1.5, min: 0.2, max: 4, step: 0.1, label: 'Fire size' },
    radius: { type: 'number', default: 1.4, min: 0.3, max: 5, step: 0.1, unit: 'm', label: 'Size of the thing' },
    soak: { type: 'number', default: 2.6, min: 0.5, max: 12, step: 0.1, unit: 's', label: 'Rain to put it out' },
  },
  setup({ entity, params, game }) {
    let heat = 0
    let flame: ReturnType<typeof game.effects.spawn> | null = null
    let steam = 0
    let noise: ReturnType<typeof game.sound.play> = null
    const at = new THREE.Vector3()
    const l = new THREE.PointLight('#ff8a3a', 0, 11, 1.7)
    game.scene.add(l)
    const top = () => {
      entity.getWorldPosition(at)
      at.y += params.high
      return at
    }
    const ignite = () => {
      if (heat > 0) {
        heat = 1
        return
      }
      heat = 1
      flame = game.effects.spawn(params.fire, top(), { loop: true, size: params.size })
      noise = game.sound.play('builtin:fire', { loop: true, volume: 0.7, fadeIn: 0.4 })
      game.sound.play('builtin:ignite')
    }
    const out = () => {
      heat = 0
      flame?.stop()
      flame = null
      noise?.stop(0.4)
      noise = null
      game.effects.spawn('effects/steam.effect.json', top(), { size: 2.2 })
    }
    game.events.on('chapter', (n: number) => {
      const w = wish(entity)
      if (w && w.chapter === n && !w.done) ignite()
    })
    game.events.on('strike', (e: { x: number; z: number; radius: number }) => {
      entity.getWorldPosition(at)
      if (Math.hypot(e.x - at.x, e.z - at.z) > e.radius * 0.5 + params.radius * 0.75 || heat > 0) return
      ignite()
      game.events.emit('complaint', { who: entity.name, why: 'fire' })
    })
    return {
      update(dt) {
        const t = game.time.elapsed
        l.intensity = heat > 0 ? (26 + Math.sin(t * 17) * 7 + Math.sin(t * 29) * 5) * heat : 0
        if (heat <= 0) return
        top()
        l.position.copy(at)
        l.position.z += 1
        const w = wish(entity)
        const wet = rainOn(game, at.x, at.z, params.radius)
        if (wet > 0) {
          heat = clamp(heat - (wet * dt) / params.soak, 0, 1)
          if ((steam -= dt) < 0) {
            steam = 0.35
            game.effects.spawn('effects/steam.effect.json', at, { size: 1.2 })
            game.sound.play('builtin:splash', { volume: 0.2, pitch: 1.6 })
          }
        } else if (heat < 1 && storm(game) && story(game)?.playing) heat = Math.min(1, heat + dt * 0.04)
        if (flame) flame.amount = 0.25 + heat
        if (w && w.active) w.setProgress(1 - heat)
        if (heat <= 0) {
          out()
          if (w?.active) w.complete()
        }
      },
      destroy() {
        l.removeFromParent()
        noise?.stop()
      },
      ignite,
      get burning() {
        return heat > 0
      },
    }
  },
})
