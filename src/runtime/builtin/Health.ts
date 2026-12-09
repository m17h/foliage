import * as THREE from 'three'
import { defineBehavior, HealthModel, checkpointOf, shakingAmount, fire, planAnimations, playerDefeated, restartLevel, type DamageInfo, type DamageOutcome, type Entity, type HealthApi } from 'engine'

/**
 * Health for anything that can be hurt: the player, enemies, a boss, a
 * crate. Hits come from attacks, shots, hazards and touch (all through
 * `damage()` from engine); things on the same team don't hurt each other.
 * After a hit it flashes, is pushed back and can't be hurt for a moment.
 * At zero it plays its defeat animation and then, as chosen: is removed
 * (dropping something if you like), comes back at the last checkpoint,
 * restarts the scene, or only tells the game. With Game rules in the scene
 * the player's defeat costs a life: its last one is game over (it stays
 * down under the game-over screen).
 *
 * Game code: `entity.health.amount`, `damage(1)`, `heal(1)`, `kill()`,
 * `revive()`, `on('hurt' | 'healed' | 'defeated', fn)`; the game hears
 * `hurt`, `healed` and `defeated` ({ entity, amount, from }).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Health',
  description: 'Can be hurt and defeated: hearts or hit points, a moment of safety after a hit, what happens at zero.',
  category: 'Characters',
  events: [
    { name: 'hurt', label: 'Is hurt' },
    { name: 'healed', label: 'Is healed' },
    { name: 'defeated', label: 'Is defeated' },
    { name: 'revived', label: 'Comes back' },
  ],
  actions: [
    { name: 'healFull', label: 'Heal fully' },
    { name: 'healBy', label: 'Heal', value: 'Amount' },
    { name: 'hurtBy', label: 'Hurt', value: 'Amount' },
    { name: 'kill', label: 'Defeat' },
    { name: 'revive', label: 'Bring back' },
  ],
  params: {
    max: { type: 'number', default: 3, min: 0.5, max: 100000, step: 0.5, label: 'Health', description: 'How much it can take (hearts for the player: 3 is three hearts).' },
    atZero: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'remove', label: 'Is removed' },
        { value: 'respawn', label: 'Comes back at the checkpoint' },
        { value: 'restart', label: 'Restarts the scene' },
        { value: 'stay', label: 'Stays down' },
        { value: 'event', label: 'Only tells the game' },
      ],
      label: 'At zero',
      description: 'What happens when it is defeated. Automatic: the player comes back at the checkpoint, everything else is removed.',
    },
    team: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Automatic' }, { value: 'player', label: 'Player' }, { value: 'enemy', label: 'Enemies' }, { value: 'neutral', label: 'Nobody’s' }], label: 'Team', description: 'Things on the same team don’t hurt each other. Automatic: the player is on the player’s team, enemies on theirs.' },
    safeAfterHit: { type: 'number', default: 0, min: 0, max: 10, step: 0.05, unit: 's', zero: 'Automatic', label: 'Safe after a hit', description: 'How long it blinks and can’t be hurt again. Automatic: 0.8 s for the player, a moment for everything else (so combos land).', group: 'More' },
    knockback: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, unit: '×', label: 'Pushed back', description: 'How far hits push it (0: it stands its ground).', group: 'More' },
    flash: { type: 'boolean', default: true, label: 'Flashes when hit', group: 'More' },
    drop: { type: 'object', default: '', label: 'Drops', description: 'A reusable object it leaves behind when removed (a coin, a heart).', group: 'More', when: { atZero: ['auto', 'remove'] } },
    dropChance: { type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Drop chance', description: '1 always drops it, 0.5 half the time.', group: 'More', when: { atZero: ['auto', 'remove'] } },
    moreDrops: {
      type: 'list',
      itemLabel: 'Drop',
      max: 12,
      fields: { item: { type: 'object', label: 'Drops' }, chance: { type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Chance' } },
      label: 'Also drops',
      description: 'More things it may leave behind (a loot table); each row is rolled on its own.',
      group: 'More',
      when: { atZero: ['auto', 'remove'] },
    },
    removeAfter: { type: 'number', default: 0.9, min: 0, max: 10, step: 0.1, unit: 's', label: 'Time to fall', description: 'Seconds from the defeat to what comes next (its defeat animation plays meanwhile).', group: 'More' },
    hurtSound: { type: 'sound', default: 'builtin:hurt', label: 'Hurt sound', group: 'More' },
    defeatSound: { type: 'sound', default: 'builtin:defeat', label: 'Defeat sound', group: 'More' },
    hurtEffect: { type: 'effect', default: 'hurt', label: 'Hurt effect', description: 'An effect at its middle when it is hit (the attacker’s hit effect plays too). Empty for none.', group: 'More' },
    defeatEffect: { type: 'effect', default: 'defeat-puff', label: 'Defeat effect', description: 'An effect when it is removed. Pixel burst, Crumble and Pixel vortex break its own picture into its pixels.', group: 'More' },
    start: { type: 'number', default: 0, min: 0, max: 100000, step: 0.5, zero: 'Full', label: 'Starts with', group: 'More' },
  },

  setup({ entity, params, game }) {
    const model = new HealthModel({ max: params.max, safeAfterHit: 0.8 }, params.start > 0 ? params.start : params.max)
    const listeners = new Map<string, Set<(info: any) => void>>()
    const emit = (event: string, info: Record<string, unknown>) => {
      for (const fn of [...(listeners.get(event) ?? [])]) {
        try {
          fn(info)
        } catch (error) {
          console.error(error)
        }
      }
      fire(game, entity, event, info)
    }
    const isPlayer = () => entity.hasTag('player') || ['TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'].some((b) => entity.behaviors.includes(b))
    const autoTeam = () => (params.team === 'auto' ? (isPlayer() ? 'player' : entity.behaviors.includes('Enemy') || entity.behaviors.includes('Patroller') || entity.hasTag('enemy') ? 'enemy' : '') : params.team === 'neutral' ? '' : params.team)
    let team = autoTeam()
    let teamSet = false
    const startAt = entity.position.clone()
    let flashFor = 0
    let blinkFor = 0
    let baseColor: string | null = null
    let wasFlashing = false
    let defeatTimer: (() => void) | null = null
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()

    const pushAway = (from: Entity | THREE.Vector3 | null | undefined): THREE.Vector3 => {
      const push = new THREE.Vector3()
      if (!from) return push
      entity.getWorldPosition(here)
      if (from instanceof THREE.Vector3) there.copy(from)
      else from.getWorldPosition(there)
      push.subVectors(here, there)
      if (game.sceneMode === '2d') push.z = 0
      else push.y = 0
      return push.lengthSq() > 1e-8 ? push.normalize() : push
    }

    const showDefeat = () => {
      const sprite = entity.sprite
      if (sprite) {
        const plan = planAnimations(sprite.animations, { directions: sprite.directions })
        const die = plan.die.animation
        if (die && plan.die.how !== 'fallback') {
          sprite.speed = 1
          sprite.play(die, { restart: true, loop: false })
        }
      }
      entity.model?.animator.die()
    }

    /** The middle of its body (its collider's), where a hurt effect shows; where it stands without one. In 2D just in front of it. */
    const bodyMiddle = (out: THREE.Vector3): THREE.Vector3 => {
      entity.getWorldPosition(out)
      const raw = entity.collider?.raw as { translation?: () => { x: number; y: number; z?: number } } | undefined
      const t = raw?.translation?.()
      if (t) out.set(t.x, t.y, game.sceneMode === '2d' ? out.z + 0.01 : (t.z ?? out.z))
      else if (game.sceneMode === '2d') out.z += 0.01
      return out
    }

    const afterDefeat = () => {
      const choice = params.atZero === 'auto' ? (isPlayer() ? 'respawn' : 'remove') : params.atZero
      if (choice === 'remove') {
        entity.getWorldPosition(here)
        // `source`: an effect that breaks the picture (Pixel burst, Crumble) breaks this object's sprite as it is now.
        if (params.defeatEffect) game.effects?.spawn(params.defeatEffect, here, { size: game.sceneMode === '2d' ? 0.7 : 1, light: false, source: entity })
        // "Drops", then each row of "Also drops" (rolled on its own, set a little apart so they don't stack).
        const drops = [{ item: params.drop, chance: params.dropChance }, ...params.moreDrops]
        drops.forEach(({ item, chance }, i) => {
          if (!item || Math.random() >= chance) return
          const side = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.4
          try {
            game.spawn(item, { position: [here.x + side, here.y, game.sceneMode === '2d' ? entity.position.z : here.z] })
          } catch (error) {
            console.warn(`Health: "${entity.name}" could not drop "${item}": ${error instanceof Error ? error.message : String(error)}`)
          }
        })
        entity.destroy()
      } else if (choice === 'respawn') {
        const back = checkpointOf(game) ?? startAt
        if (entity.body) entity.body.teleport(back)
        else entity.position.copy(back)
        api.revive()
        game.events.emit('player-respawned', { entity })
      } else if (choice === 'restart') {
        // Starting over puts the run back as the level began (the coins taken in this try).
        void restartLevel(game)
      }
    }

    const api: HealthApi & Record<string, unknown> = {
      /** Moved by hand (the editor's paused game): it comes back to where it was put. */
      edited(change: { transform?: unknown }) {
        if (change.transform) startAt.copy(entity.position)
      },
      get amount() {
        return model.amount
      },
      get max() {
        return model.max
      },
      get fraction() {
        return model.fraction
      },
      get defeated() {
        return model.defeated
      },
      get safe() {
        return model.safeFor > 0
      },
      get team() {
        return team
      },
      set team(value: string) {
        team = String(value ?? '')
        teamSet = true
      },
      blocker: null,
      damage(info: DamageInfo | number = {}): DamageOutcome {
        const hit: DamageInfo = typeof info === 'number' ? { amount: info } : info
        const amount = hit.amount ?? 1
        const from = hit.from ?? null
        const blocked = !!api.blocker && !model.defeated && model.safeFor <= 0 && api.blocker({ ...hit, from })
        const outcome = model.damage(amount, { ignoreSafe: hit.ignoreSafe, blocked })
        if (outcome === 'ignored' || outcome === 'safe') return outcome
        const push = pushAway(from)
        const knockback = (hit.knockback ?? 1) * params.knockback * (outcome === 'blocked' ? 0.35 : 1)
        const info2 = { entity, amount: outcome === 'blocked' ? 0 : amount, from, kind: hit.kind ?? 'hit', push, knockback }
        if (outcome === 'blocked') {
          emit('blocked', info2)
          return outcome
        }
        if (params.flash) flashFor = 0.12
        blinkFor = model.safeFor
        if (params.hurtEffect) game.effects?.spawn(params.hurtEffect, bodyMiddle(here), { size: game.sceneMode === '2d' ? 0.7 : 1, light: false })
        emit('hurt', info2)
        emit('changed', { entity, amount: model.amount, max: model.max })
        if (outcome === 'defeated') {
          if (params.defeatSound) game.sound.play(params.defeatSound, { at: entity })
          showDefeat()
          emit('defeated', info2)
          defeatTimer?.()
          // The player's last life (Game rules): game over, it stays down.
          const over = isPlayer() && params.atZero !== 'event' && params.atZero !== 'stay' && playerDefeated(game, entity)
          if (!over && params.atZero !== 'event' && params.atZero !== 'stay') defeatTimer = game.after(params.removeAfter, afterDefeat)
        } else if (params.hurtSound) game.sound.play(params.hurtSound, { at: entity, volume: 0.8 })
        if (isPlayer()) {
          // After the player's "Shaking and flashing" setting, so a camera of the game's own follows it too.
          game.events.emit('camera-shake', { strength: 0.18 * shakingAmount(game), seconds: 0.25, scaled: true })
          game.input.vibrate(0.5, 0.15)
        }
        return outcome
      },
      heal(amount: number) {
        const gained = model.heal(amount)
        if (gained > 0) {
          emit('healed', { entity, amount: gained })
          emit('changed', { entity, amount: model.amount, max: model.max })
        }
        return gained
      },
      setMax(max: number, fill = false) {
        model.settings.max = Math.max(0.5, max)
        if (fill) model.amount = model.settings.max
        model.amount = Math.min(model.amount, model.settings.max)
        emit('changed', { entity, amount: model.amount, max: model.max })
      },
      kill() {
        if (model.defeated) return
        api.damage({ amount: model.amount + 1, ignoreSafe: true, kind: 'kill' })
      },
      revive(amount?: number) {
        defeatTimer?.()
        defeatTimer = null
        model.revive(amount ?? model.max, 1)
        blinkFor = 1
        entity.model?.animator.revive()
        if (entity.sprite) entity.sprite.opacity = 1
        emit('revived', { entity })
        emit('changed', { entity, amount: model.amount, max: model.max })
      },
      makeSafe(seconds: number) {
        model.safeFor = Math.max(model.safeFor, seconds)
      },
      on(event: string, fn: (info: any) => void) {
        let set = listeners.get(event)
        if (!set) listeners.set(event, (set = new Set()))
        set.add(fn)
        return () => set!.delete(fn)
      },
      // Link actions.
      healFull() {
        api.heal(model.max)
      },
      healBy(_by: Entity, value: unknown) {
        api.heal(Number(value) || 1)
      },
      hurtBy(by: Entity, value: unknown) {
        api.damage({ amount: Number(value) || 1, from: by, ignoreSafe: true, kind: 'link' })
      },

      start() {
        if (!teamSet) team = autoTeam()
      },

      update(dt: number) {
        model.settings.safeAfterHit = params.safeAfterHit > 0 ? params.safeAfterHit : isPlayer() ? 0.8 : 0.15
        if (model.settings.max !== params.max && !model.defeated) {
          model.settings.max = params.max
          model.amount = Math.min(model.amount, params.max)
        }
        model.tick(dt)
        // Flash on the hit, then blink while it is safe.
        flashFor = Math.max(0, flashFor - dt)
        blinkFor = Math.max(0, blinkFor - dt)
        const sprite = entity.sprite
        const target = entity.model
        const flashing = flashFor > 0
        if (sprite) {
          if (baseColor === null) baseColor = sprite.color
          const want = flashing ? '#ff6a6a' : baseColor
          if (sprite.color !== want) sprite.color = want
          if (!model.defeated) {
            const blink = blinkFor > 0 && model.safeFor > 0 && Math.floor(blinkFor * 14) % 2 === 0
            const o = blink ? 0.35 : 1
            if (sprite.opacity !== o) sprite.opacity = o
          }
        } else if (target) {
          if (baseColor === null) baseColor = target.color
          const want = flashing ? '#ff8080' : baseColor
          if (target.color !== want) target.color = want
        } else if (entity.mesh) {
          // A Shape: its own material (safe to change) flashes.
          const m = entity.mesh.material
          if (baseColor === null) baseColor = `#${m.color.getHexString()}`
          if (flashing !== wasFlashing) m.color.set(flashing ? '#ff6060' : baseColor)
        }
        wasFlashing = flashing
      },

      destroy() {
        defeatTimer?.()
      },
    }
    return api
  },
})
