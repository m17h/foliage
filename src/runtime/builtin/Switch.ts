import { defineBehavior, needsCollision, damageOwner, fire, ignoredEvent, teamOf, variantArt, type Entity } from 'engine'

/**
 * A lever, a button or a pressure plate. A lever flips on and off when the
 * player uses it; a button is pressed and comes back up after a moment; a
 * plate is down while something stands on it. Link it to what it works
 * ("When pulled → open that door") on its card: its events are "on",
 * "off" and "pressed". The art shows "on"/"off" animations or frames when
 * it has them, else it flips (lever) or sinks (plate, button).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Switch',
  description: 'A lever, button or pressure plate. Link it to what it works: "When on → open that door".',
  category: 'Things',
  needs: { collider: {} },
  events: [
    { name: 'on', label: 'Is turned on' },
    { name: 'off', label: 'Is turned off' },
    { name: 'pressed', label: 'Is used (on or off)' },
  ],
  actions: [
    { name: 'turnOn', label: 'Turn on' },
    { name: 'turnOff', label: 'Turn off' },
    { name: 'toggle', label: 'Flip' },
  ],
  params: {
    kind: { type: 'select', default: 'lever', options: [{ value: 'lever', label: 'Lever (flips on and off)' }, { value: 'button', label: 'Button (pressed, comes back)' }, { value: 'plate', label: 'Pressure plate (stand on it)' }], label: 'Kind' },
    once: { type: 'boolean', default: false, label: 'Works once', description: 'Stays on after the first time.' },
    backAfter: { type: 'number', default: 1, min: 0.1, max: 600, step: 0.1, unit: 's', label: 'Comes back after', description: 'A button turns off again after this long.', group: 'More', when: { kind: ['button'] } },
    pressedBy: { type: 'select', default: 'anything', options: [{ value: 'anything', label: 'Anything' }, { value: 'player', label: 'The player' }], label: 'Pressed by', group: 'More', when: { kind: ['plate'] } },
    startsOn: { type: 'boolean', default: false, label: 'Starts on', group: 'More' },
    sound: { type: 'sound', default: 'builtin:switch', label: 'Sound', group: 'More' },
  },

  setup({ entity, params, game }) {
    needsCollision(entity, 'Switch', 'the player can’t use it')
    let on = params.startsOn
    let used = false
    let backIn = 0
    const on3d = game.sceneMode !== '2d'
    const base = entity.position.clone()
    let baseFlip = entity.sprite?.flipX ?? false
    const onPlate = new Set<Entity>()
    // The 2D kit's lever that is on is its own item ("lever-on").
    const offImage = entity.sprite?.image ?? ''
    const onImage = variantArt(offImage, '-on')
    const show = () => {
      const sprite = entity.sprite
      if (sprite) {
        const want = sprite.animations.find((a) => a.toLowerCase() === (on ? 'on' : 'off'))
        if (onImage) sprite.image = on ? onImage : offImage
        else if (want) sprite.play(want, { restart: true, loop: false })
        else if (params.kind === 'lever') sprite.flipX = on ? !baseFlip : baseFlip
        else sprite.color = on ? '#c8c8c8' : '#ffffff'
      }
      if (params.kind !== 'lever') {
        const sink = on ? (on3d ? 0.06 : 0.03) : 0
        entity.position.y = base.y - sink
      } else if (on3d && !entity.sprite) entity.rotation.z = on ? -0.6 : 0.6
    }
    const set = (value: boolean, by: Entity | null) => {
      if (params.once && used && !value) {
        ignoredEvent(game, entity, 'off', 'it works once and stays on (“Works once”)')
        return
      }
      if (value === on) return
      on = value
      if (value) used = true
      if (params.sound) game.sound.play(params.sound, { at: entity, pitch: value ? 1.05 : 0.9 })
      show()
      fire(game, entity, value ? 'on' : 'off', { by })
      fire(game, entity, 'pressed', { by, on: value })
    }
    return {
      /** Changed by hand (the editor's paused game): it sinks from where it was put; a lever's flip set by hand is its "off" look. */
      edited(change) {
        if (change.transform) base.add(entity.position).sub(change.transform.position)
        if (change.components?.includes('sprite') && entity.sprite && params.kind === 'lever') baseFlip = on ? !entity.sprite.flipX : entity.sprite.flipX
      },
      get on() {
        return on
      },
      turnOn(by?: Entity) {
        set(true, by ?? null)
      },
      turnOff(by?: Entity) {
        set(false, by ?? null)
      },
      toggle(by?: Entity) {
        set(!on, by ?? null)
      },
      interact(by: Entity) {
        if (params.kind === 'plate') return
        if (params.kind === 'button') {
          set(true, by)
          backIn = params.backAfter
        } else set(!on, by)
      },
      prompt() {
        if (params.kind === 'plate' || (params.once && used)) return null
        return params.kind === 'button' ? 'Press' : on ? 'Pull back' : 'Pull'
      },
      start() {
        if (params.kind === 'plate' && entity.collider) entity.collider.trigger = true
        show()
      },
      onTriggerEnter(other: Entity) {
        if (params.kind !== 'plate') return
        const owner = damageOwner(other) ?? other
        if (params.pressedBy === 'player' && teamOf(owner) !== 'player') return
        onPlate.add(other)
        set(true, owner)
      },
      onTriggerExit(other: Entity) {
        if (params.kind !== 'plate') return
        onPlate.delete(other)
        if (onPlate.size === 0 && !params.once) set(false, null)
      },
      update(dt: number) {
        if (backIn > 0) {
          backIn -= dt
          if (backIn <= 0) set(false, null)
        }
        for (const e of onPlate) if (e.destroyed) onPlate.delete(e)
      },
    }
  },
})
