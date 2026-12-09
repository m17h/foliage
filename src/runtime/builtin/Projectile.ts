import * as THREE from 'three'
import { defineBehavior, damage, damageOwner, canHurt, teamOf, type Entity } from 'engine'

/**
 * A shot that flies straight and hurts what it hits: arrows, fireballs,
 * bullets, a thrown rock. Characters that shoot spawn it and launch it
 * (`launch(settings, by)`); placed in a scene it flies the way it faces
 * (2D: its right; 3D: its front) from the start. Things on the shooter's team
 * aren't hurt; it stops at anything solid.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Projectile',
  description: 'Flies straight and hurts what it hits: arrows, fireballs, bullets.',
  category: 'Things',
  needs: { body: { kind: 'kinematic' }, collider: { trigger: true } },
  events: [{ name: 'hit', label: 'Hits something' }],
  params: {
    speed: { type: 'number', default: 12, min: 0, max: 500, step: 0.5, unit: 'm/s', label: 'Speed' },
    damage: { type: 'number', default: 1, min: 0, max: 10000, step: 0.5, label: 'Damage' },
    life: { type: 'number', default: 2.5, min: 0.1, max: 60, step: 0.1, unit: 's', label: 'Flies for', description: 'Seconds before it vanishes on its own.' },
    team: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'The shooter’s' }, { value: 'player', label: 'Player' }, { value: 'enemy', label: 'Enemies' }, { value: 'neutral', label: 'Nobody’s' }], label: 'Team', group: 'More' },
    knockback: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, unit: '×', label: 'Knockback', group: 'More' },
    pierce: { type: 'boolean', default: false, label: 'Goes through', description: 'Keeps flying through what it hurts (it still stops at walls).', group: 'More' },
    hitEffect: { type: 'effect', default: 'impact', label: 'Hit effect', description: 'Effect where it hits.', group: 'More' },
    hitSound: { type: 'sound', default: 'builtin:hit', label: 'Hit sound', group: 'More' },
    gravity: { type: 'number', default: 0, min: 0, max: 100, step: 0.5, unit: 'm/s²', label: 'Falls', description: 'Drops as it flies (thrown things, 3D arrows).', group: 'More' },
  },

  setup({ entity, params, game }) {
    const velocity = new THREE.Vector3()
    const from = new THREE.Vector3()
    const to = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let by: Entity | null = null
    let team = ''
    let life = params.life
    let dmg = params.damage
    let knock = params.knockback
    let effect = params.hitEffect
    let sound = params.hitSound
    let launched = false
    let done = false
    const hit = new Set<Entity>()
    const flat = game.sceneMode === '2d'

    const finish = (at: THREE.Vector3) => {
      if (done) return
      done = true
      if (effect) game.effects?.spawn(effect, at, { size: flat ? 0.5 : 0.8, light: false })
      entity.destroy()
    }
    const strike = (other: Entity, at: THREE.Vector3): boolean => {
      const owner = damageOwner(other) ?? other
      if (owner === by || hit.has(owner)) return false
      if (owner && !canHurt(team, teamOf(owner))) return false
      hit.add(owner)
      const outcome = damage(game, owner, { amount: dmg, from: entity, team, knockback: knock, kind: 'shot' })
      if (outcome !== 'ignored' && sound) game.sound.play(outcome === 'blocked' ? 'builtin:hit-metal' : sound, { at, volume: 0.8 })
      game.events.emit('hit', { entity, target: owner })
      return outcome !== 'ignored'
    }

    return {
      /** Sends it off: speed, damage, team, direction ([x, y, z]), who shot it. */
      launch(settings: { speed?: number; damage?: number; team?: string; life?: number; knockback?: number; hitEffect?: string; hitSound?: string; direction?: [number, number, number] }, shooter: Entity | null = null) {
        by = shooter
        team = settings.team ?? (shooter ? teamOf(shooter) : '')
        life = settings.life ?? params.life
        dmg = settings.damage ?? params.damage
        knock = settings.knockback ?? params.knockback
        effect = settings.hitEffect ?? params.hitEffect
        sound = settings.hitSound ?? params.hitSound
        const d = settings.direction ?? [1, 0, 0]
        velocity.set(d[0], d[1], d[2]).normalize().multiplyScalar(settings.speed ?? params.speed)
        if (flat) entity.rotation.z = Math.atan2(velocity.y, velocity.x)
        else entity.lookAt(entity.getWorldPosition(to).add(velocity))
        launched = true
      },

      start() {
        if (launched) return
        team = params.team === 'auto' || params.team === 'neutral' ? '' : params.team
        if (flat) entity.getRight(velocity)
        else entity.getForward(velocity)
        velocity.multiplyScalar(params.speed)
        launched = true
      },

      fixedUpdate(dt: number) {
        if (done) return
        life -= dt
        if (life <= 0) return finish(entity.getWorldPosition(to))
        velocity.y -= params.gravity * dt
        entity.getWorldPosition(from)
        to.copy(from).addScaledVector(velocity, dt)
        // Swept: nothing fast slips through a thin wall or an enemy.
        dir.copy(velocity)
        if (flat) dir.z = 0
        const length = dir.length() * dt
        if (length > 1e-6) {
          dir.normalize()
          const excluded = by ? [entity, by] : [entity]
          const ray = game.physics.raycast(flat ? from.setZ(0) : from, dir, length + 0.05, { exclude: excluded })
          if (ray) {
            const owner = damageOwner(ray.entity)
            if (owner) {
              const hurt = strike(owner, ray.point)
              if (hurt && !params.pierce) return finish(ray.point)
              if (!hurt && owner !== by && canHurt(team, teamOf(owner)) === false) {
                // A teammate: fly on.
              }
            } else if (!ray.entity.collider?.trigger) return finish(ray.point)
          }
        }
        entity.position.addScaledVector(velocity, dt)
        if (flat && Math.abs(velocity.x) + Math.abs(velocity.y) > 1e-3) entity.rotation.z = Math.atan2(velocity.y, velocity.x)
      },

      onTriggerEnter(other: Entity) {
        if (done || other === by) return
        const owner = damageOwner(other)
        if (owner && strike(owner, entity.getWorldPosition(to)) && !params.pierce) finish(to)
      },
    }
  },
})
