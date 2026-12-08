import * as THREE from 'three'
import { defineBehavior, type Entity } from 'engine'

/**
 * Makes copies of a reusable object around itself over time: enemies that
 * keep coming, pickups that come back, a pile of crates. Put it on an empty
 * object where they should appear and pick what it spawns on its card.
 *
 * "How many" is the total it makes (0: no end); "At most at once" holds it
 * back while that many are still around, so destroyed ones are replaced.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Spawner',
  description: 'Makes copies of a reusable object around itself over time: enemies, pickups, crates.',
  category: 'Rules',
  params: {
    thing: { type: 'object', default: '', label: 'Spawns', description: 'The reusable object it makes copies of.' },
    count: { type: 'number', default: 10, min: 0, max: 5000, step: 1, label: 'How many', description: 'How many it makes in all (0: it never stops).' },
    every: { type: 'number', default: 2, min: 0, max: 600, step: 0.1, unit: 's', label: 'Every', description: 'Time between two (0: all at once).' },
    radius: { type: 'number', default: 5, min: 0, max: 1000, step: 0.5, unit: 'm', label: 'Within', description: 'They appear at random up to this far from the spawner.' },
    ground: { type: 'boolean', default: true, label: 'On the ground', description: 'Each one stands on what is below it (terrain or anything solid).' },
    alive: { type: 'number', default: 0, min: 0, max: 5000, step: 1, label: 'At most at once', description: 'Waits while this many are still around (0: no limit).' },
    delay: { type: 'number', default: 0, min: 0, max: 600, step: 0.1, unit: 's', label: 'First after', group: 'More', description: 'Time before the first one.' },
    turn: { type: 'boolean', default: true, label: 'Random turn', group: 'More', description: 'Each one faces a random way.' },
    sound: { type: 'sound', default: '', label: 'Sound', group: 'More', description: 'Plays where each one appears (empty: silent).' },
    mix: { type: 'list', item: { type: 'object' }, max: 20, label: 'Also spawns', group: 'More', description: 'Other reusable objects to mix in: each time it picks one of these or "Spawns" at random.' },
  },

  setup({ entity, params, game }) {
    // "Spawns" and the ones mixed in, read each time (they can change while playing).
    const pick = () => {
      const pool = [params.thing, ...params.mix].filter(Boolean)
      return pool[Math.floor(Math.random() * pool.length)] ?? ''
    }
    const nothing = () => !params.thing && !params.mix.some(Boolean)
    if (nothing()) console.warn(`Spawner: "${entity.name}" has nothing to spawn. On its card, choose a reusable object for "Spawns".`)
    const spawned: Entity[] = []
    const center = new THREE.Vector3()
    const origin = new THREE.Vector3()
    const down = new THREE.Vector3(0, -1, 0)
    let made = 0
    let wait = params.delay
    let failed = false

    const aliveNow = () => {
      for (let i = spawned.length - 1; i >= 0; i--) if (spawned[i]!.destroyed) spawned.splice(i, 1)
      return spawned.length
    }

    const spawnOne = (): boolean => {
      entity.getWorldPosition(center)
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * params.radius
      const x = center.x + Math.cos(a) * r
      const z = center.z + Math.sin(a) * r
      let y = center.y
      if (params.ground) {
        // The highest solid thing below a point well above the spawner, else the terrain.
        origin.set(x, center.y + Math.max(20, params.radius), z)
        const hit = game.physics.raycast(origin, down, origin.y - center.y + 200, { exclude: entity })
        if (hit) y = hit.point.y
        else if (game.terrain) y = game.terrain.heightAt(x, z)
      }
      try {
        const thing = game.spawn(params.mix.length ? pick() : params.thing, { position: [x, y, z], ...(params.turn ? { rotation: [0, Math.random() * 360, 0] as [number, number, number] } : {}) })
        if (params.sound) game.sound.play(params.sound, { at: thing })
        spawned.push(thing)
        made++
        return true
      } catch (error) {
        if (!failed) console.warn(`Spawner: ${error instanceof Error ? error.message : String(error)}`)
        failed = true
        return false
      }
    }

    const room = () => (params.count === 0 || made < params.count) && (params.alive === 0 || aliveNow() < params.alive)

    return {
      /** Copies it made that are still around. */
      get alive(): readonly Entity[] {
        aliveNow()
        return spawned
      },
      /** Makes one now (if "How many" and "At most at once" allow). */
      spawn(): Entity | null {
        return !nothing() && room() && spawnOne() ? spawned[spawned.length - 1]! : null
      },
      /** Its settings changed by hand (the editor's paused game): a spawn that failed is tried again. */
      edited(change) {
        if (change.params) failed = false
      },

      start() {
        if (nothing()) return
        if (params.every === 0 && params.delay === 0) while (!failed && room() && (params.count > 0 || params.alive > 0)) if (!spawnOne()) break
      },

      update(dt) {
        if (failed || nothing()) return
        wait -= dt
        if (wait > 0) return
        if (params.every === 0) {
          while (room() && (params.count > 0 || params.alive > 0)) if (!spawnOne()) break
          wait = 0.25
          return
        }
        if (room()) spawnOne()
        wait = params.every
      },
    }
  },
})
