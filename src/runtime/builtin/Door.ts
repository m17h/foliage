import * as THREE from 'three'
import { defineBehavior, needsCollision, findPlayer, fire, gameplayUI, inventoryOf, remember, remembered, variantArt, type Entity } from 'engine'

/** Seconds to open or close all the way. */
const OPEN_SECONDS = 0.45

/**
 * A door, gate or wall that blocks the way until it opens: by hand (the
 * player uses it), with a key from the inventory, when a switch or another
 * link opens it, or by itself when the player comes near. Opening plays the
 * art's "open" animation (or frame) if it has one, else it slides away
 * (3D sinks or swings, 2D fades); once open it no longer blocks. It can
 * close again after a while.
 *
 * Others: `open(by)`, `close()`, `toggle()`, `unlock()`, `opened`.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Door',
  description: 'Blocks the way until it opens: by hand, with a key, by a switch or link, or when the player comes near.',
  category: 'Things',
  needs: { collider: {} },
  events: [
    { name: 'opened', label: 'Opens' },
    { name: 'closed', label: 'Closes' },
    { name: 'locked', label: 'Is tried while locked' },
  ],
  actions: [
    { name: 'open', label: 'Open' },
    { name: 'close', label: 'Close' },
    { name: 'toggle', label: 'Open or close' },
    { name: 'unlock', label: 'Unlock' },
  ],
  params: {
    opensWith: { type: 'select', default: 'hand', options: [{ value: 'hand', label: 'By hand' }, { value: 'key', label: 'A key' }, { value: 'link', label: 'Only a switch or link' }, { value: 'near', label: 'By itself when near' }], label: 'Opens with' },
    key: { type: 'string', default: 'key', label: 'Key', description: 'The counter it needs ("key", "gold key").', when: { opensWith: ['key'] } },
    usesKey: { type: 'boolean', default: true, label: 'Uses up the key', when: { opensWith: ['key'] } },
    closesAfter: { type: 'number', default: 0, min: 0, max: 600, step: 0.5, unit: 's', zero: 'Never', label: 'Closes after' },
    how: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Automatic' }, { value: 'slide', label: 'Slides away' }, { value: 'swing', label: 'Swings (3D)' }, { value: 'fade', label: 'Fades' }, { value: 'art', label: 'Its art only' }], label: 'Opens by', description: 'Automatic: the art’s "open" animation if it has one, else it sinks (3D) or fades (2D).', group: 'More' },
    near: { type: 'number', default: 1.5, min: 0.2, max: 50, step: 0.1, unit: 'm', label: 'Opens within', group: 'More', when: { opensWith: ['near'] } },
    lockedMessage: { type: 'string', default: 'It’s locked.', label: 'Locked message', group: 'More' },
    sound: { type: 'sound', default: 'builtin:door', label: 'Sound', group: 'More' },
    startsOpen: { type: 'boolean', default: false, label: 'Starts open', group: 'More' },
  },

  setup({ entity, params, game }) {
    needsCollision(entity, 'Door', 'the player can’t use it and it blocks nothing')
    let opened = false
    let locked = params.opensWith === 'key'
    let closeIn = 0
    const flat = game.sceneMode === '2d'
    const base = entity.position.clone()
    let baseRot = entity.rotation.y
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()
    const sprite = entity.sprite
    // The 2D kit's open door is its own item ("door-open"): shown instead while open.
    const closedImage = sprite?.image ?? ''
    const openImage = variantArt(closedImage, '-open')
    const artOpen = () => sprite?.animations.find((a) => /^open(ing)?$/i.test(a)) ?? null
    const artClosed = () => sprite?.animations.find((a) => /^close(d|ing)?$/i.test(a)) ?? null
    const how = () => (params.how !== 'auto' ? params.how : artOpen() || openImage ? 'art' : flat ? 'fade' : 'slide')
    let height = 2
    const measure = () => {
      if (entity.sprite) height = entity.sprite.height * entity.scale.y
      else if (entity.model) height = entity.model.size.y * entity.scale.y
      else height = entity.scale.y
    }

    /** Doors that stay as they are put (not "near", not closing by themselves) are remembered in saved progress. */
    const lasting = () => params.opensWith !== 'near' && params.closesAfter <= 0
    const note = () => {
      if (lasting()) remember(game, entity, { open: opened, locked })
    }
    /**
     * Moves to closed or open with an eased tween (game.tween): turning back half-way goes on from
     * where it is, and a door with collision is moved as a kinematic body while it goes, so it pushes
     * what it closes on instead of jumping into it.
     */
    const animate = (open: boolean) => {
      const way = how()
      const e = open ? 1 : 0
      // What changes, where it goes, and how far that is from where it is now (0..1 of the whole way).
      let target: object | null = null
      let to: Record<string, number> = {}
      let left = 1
      if (way === 'slide') {
        if (flat) {
          const width = (entity.sprite?.width ?? 1) * entity.scale.x
          const x = base.x + e * width
          to = { x }
          left = Math.abs(entity.position.x - x) / (Math.abs(width) || 1)
        } else {
          const drop = height * 0.98
          const y = base.y - e * drop
          to = { y }
          left = Math.abs(entity.position.y - y) / (Math.abs(drop) || 1)
        }
        target = entity.position
      } else if (way === 'swing' && !flat) {
        const swing = THREE.MathUtils.degToRad(100)
        const y = baseRot + e * swing
        to = { y }
        left = Math.abs(entity.rotation.y - y) / swing
        target = entity.rotation
      } else if (way === 'fade') {
        target = entity.sprite ?? entity.mesh?.material ?? null
        const opacity = 1 - e
        to = { opacity }
        if (target) left = Math.abs((target as { opacity: number }).opacity - opacity)
      }
      if (target) game.tween(target, to, { seconds: OPEN_SECONDS * Math.min(1, left), ease: 'smooth' })
    }
    const setOpen = (open: boolean, by?: Entity | null) => {
      if (open === opened) return
      opened = open
      note()
      if (entity.collider) entity.collider.trigger = open
      if (params.sound) game.sound.play(params.sound, { at: entity })
      if (how() === 'art' && sprite && openImage) sprite.image = open ? openImage : closedImage
      else if (how() === 'art' && sprite) {
        const clip = open ? artOpen() : artClosed()
        if (clip) sprite.play(clip, { restart: true, loop: false })
        else if (!open) sprite.stop()
      }
      animate(open)
      fire(game, entity, open ? 'opened' : 'closed', { by: by ?? null })
      closeIn = open && params.closesAfter > 0 ? params.closesAfter : 0
    }

    const tryOpen = (by: Entity | null) => {
      if (opened) return
      if (locked) {
        if (params.opensWith === 'key' && params.key && inventoryOf(game).has(params.key)) {
          if (params.usesKey) inventoryOf(game).take(params.key)
          locked = false
          note()
        } else {
          if (params.lockedMessage) gameplayUI(game).message(params.lockedMessage, 1.6)
          game.sound.play('builtin:thud', { at: entity, volume: 0.6 })
          fire(game, entity, 'locked', { by })
          return
        }
      }
      setOpen(true, by)
    }

    return {
      /** Moved, turned or sized by hand (the editor's paused game): its closed place goes with it, open or not. */
      edited(change) {
        const before = change.transform
        if (!before) return
        base.add(entity.position).sub(before.position)
        baseRot += entity.rotation.y - new THREE.Euler().setFromQuaternion(before.quaternion).y
        measure()
      },
      get opened() {
        return opened
      },
      get locked() {
        return locked
      },
      open(by?: Entity) {
        locked = false
        setOpen(true, by ?? null)
      },
      close() {
        setOpen(false)
      },
      toggle(by?: Entity) {
        if (opened) setOpen(false)
        else {
          locked = false
          setOpen(true, by ?? null)
        }
      },
      unlock() {
        locked = false
        note()
      },
      /** The player uses it ("interact"). */
      interact(by: Entity) {
        if (params.opensWith === 'link') {
          if (!opened && params.lockedMessage) gameplayUI(game).message(params.lockedMessage, 1.6)
          return
        }
        if (opened && params.closesAfter === 0 && params.opensWith === 'hand') setOpen(false)
        else tryOpen(by)
      },
      /** What the prompt says. */
      prompt() {
        if (params.opensWith === 'near') return null
        if (opened) return params.opensWith === 'hand' && params.closesAfter === 0 ? 'Close' : null
        if (params.opensWith === 'link') return null
        if (locked) return inventoryOf(game).has(params.key) ? `Unlock` : 'Locked'
        return 'Open'
      },

      start() {
        measure()
        // As saved progress left it (opened, or unlocked with a key that was used up), else as set.
        const was = lasting() ? (remembered(game, entity) as { open?: boolean; locked?: boolean } | undefined) : undefined
        const open = was && typeof was.open === 'boolean' ? was.open : params.startsOpen
        if (was && typeof was.locked === 'boolean' && !was.locked) locked = false
        if (open) {
          opened = true
          locked = false
          if (entity.collider) entity.collider.trigger = true
          if (was && how() === 'art' && sprite && openImage) sprite.image = openImage
          else if (was) {
            const e = 1
            const way = how()
            if (way === 'slide') {
              if (flat) entity.position.x = base.x + e * (entity.sprite?.width ?? 1) * entity.scale.x
              else entity.position.y = base.y - e * height * 0.98
            } else if (way === 'swing' && !flat) entity.rotation.y = baseRot + THREE.MathUtils.degToRad(100)
            else if (way === 'fade') {
              if (entity.sprite) entity.sprite.opacity = 0
              else if (entity.mesh) {
                entity.mesh.material.transparent = true
                entity.mesh.material.opacity = 0
              }
            } else if (way === 'art' && sprite) {
              const clip = artOpen()
              if (clip) {
                sprite.play(clip, { restart: true, loop: false })
                sprite.time = 1e6
              }
            }
          }
        }
      },

      update(dt: number) {
        if (params.opensWith === 'near') {
          const player = findPlayer(game)
          if (player) {
            entity.getWorldPosition(here)
            player.getWorldPosition(there)
            const d = flat ? Math.hypot(there.x - here.x, there.y - here.y) : Math.hypot(there.x - here.x, there.z - here.z)
            if (d < params.near && !opened) setOpen(true, player)
            else if (d > params.near * 1.4 && opened && params.closesAfter === 0) setOpen(false)
          }
        }
        if (closeIn > 0) {
          closeIn -= dt
          if (closeIn <= 0) setOpen(false)
        }
      },
    }
  },
})
