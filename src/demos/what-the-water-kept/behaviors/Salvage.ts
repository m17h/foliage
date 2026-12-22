import * as THREE from 'three'
import { defineBehavior, remember, remembered, setCheckpoint, type Entity } from 'engine'
import { paintHud } from '../lib/hud'
import { paint } from '../lib/painted'

const COUNTS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']

export default defineBehavior({
  name: 'Salvage',
  description:
    'Runs the night: brings keepsakes aboard, shows the letters, hauls a blacked-out submarine up, turns night into morning, keeps the progress.',
  params: {
    sub: { type: 'entity', label: 'Submarine' },
    boat: { type: 'entity', label: 'Houseboat' },
    hook: { type: 'entity', label: 'Crane hook' },
    dockWidth: {
      type: 'number',
      default: 5,
      min: 1,
      max: 20,
      unit: 'm',
      label: 'Dock width',
      description: 'How far to each side of the crane a keepsake is taken aboard.',
    },
    dockDepth: {
      type: 'number',
      default: 3.2,
      min: 1,
      max: 10,
      unit: 'm',
      label: 'Dock depth',
      description: 'How deep below the surface the crane still reaches.',
    },
    hauls: {
      type: 'number',
      default: 3,
      min: 1,
      max: 10,
      step: 1,
      label: 'Tow lines',
      description: 'How often the Halcyon can haul her up before the night is lost.',
    },
    mend: { type: 'boolean', default: true, label: 'Keepsakes mend a line', description: 'Every keepsake brought up gives one lost tow line back.' },
    airGift: {
      type: 'number',
      default: 4,
      min: 0,
      max: 30,
      unit: 's',
      label: 'Air per keepsake',
      description: 'Extra air in the tank for every keepsake brought up.',
    },
    letterTime: { type: 'number', default: 7.5, min: 2, max: 20, unit: 's', label: 'Letter time', description: 'How long a letter stays on screen.' },
    endingTime: {
      type: 'number',
      default: 11,
      min: 3,
      max: 30,
      unit: 's',
      label: 'Morning',
      description: 'Time to watch the sunrise before the last page.',
    },
    aboardSound: { type: 'sound', default: 'sounds/aboard.sound.json', label: 'Aboard sound', group: 'Sounds' },
    bellSound: { type: 'sound', default: 'sounds/bell-toll.sound.json', label: 'Bell sound', group: 'Sounds' },
    blackoutSound: { type: 'sound', default: 'sounds/blackout.sound.json', label: 'Blackout sound', group: 'Sounds' },
    aboardEffect: { type: 'effect', default: 'effects/aboard.effect.json', label: 'Aboard effect' },
  },
  setup({ entity, params, game }) {
    const data = game.screens.data
    const harbour = new THREE.Vector3() // where she starts, and where she is hauled up to
    const at = new THREE.Vector3()
    let keepsakes: Entity[] = []
    let hauls = params.hauls
    let busy = false // blacked out: the picture is closing or opening
    let done = false
    let dawn = 0
    let dawnGoal = 0
    let letterLeft = 0
    let tipLeft = 0
    let warnedOfAir = false

    const rules = () => entity.get('GameRules') as any
    const playing = () => rules()?.state === 'playing'
    const arm = () => game.getEntity('arm')?.get('MechanicalArm')
    const tank = () => params.sub?.get('AirSupply')
    const isAboard = (k: Entity) => !!k.get('Keepsake')?.aboard()
    const aboard = () => keepsakes.filter(isAboard).length
    const left = () => keepsakes.filter((k) => !isAboard(k))

    function tip(text: string, seconds = 4) {
      data.set('tip', text)
      tipLeft = seconds
      if (text) letterLeft = Math.min(letterLeft, 0.01) // one thing to read at a time
    }

    const mix: Record<string, number> = {}
    /** Raises or lowers a layer of the song, once per change. */
    function layer(name: string, level: number) {
      if (mix[name] === level) return
      mix[name] = level
      game.music.layer(name, level)
    }

    paintHud(game, {
      air: () => ({ share: tank()?.share() ?? 1, low: !!tank()?.low(), filling: !!tank()?.filling(), hurt: tank()?.hurt() ?? 0 }),
      keepsakes: () =>
        keepsakes.map((k) => ({
          picture: k.get('Keepsake')!.info().picture,
          place: isAboard(k) ? 'deck' : arm()?.holding() === k ? 'claw' : 'below',
        })),
      towLines: () => ({ left: hauls, of: params.hauls }),
    })

    // ---- the first minute: one short line at a time, each gone once it is done

    async function lessons() {
      const key = (action: string) => game.input.hint(action)
      const sub = params.sub!
      const wait = (seconds: number) => new Promise<void>((next) => game.after(seconds, next))
      const until = async (ready: () => boolean, most: number) => {
        for (let t = 0; t < most && !ready(); t += 0.25) await wait(0.25)
      }
      const claw = game.input.device === 'gamepad' ? 'The right stick aims the claw' : 'The claw follows your mouse'
      await wait(0.8)
      tip(`Steer with ${key('move')}.`, 20)
      await until(() => sub.position.distanceTo(harbour) > 3.5, 20)
      if (!arm()?.holding()) tip(`${claw}. ${key('grip')} grips and lets go.`, 5)
      await wait(5)
      if (aboard() || arm()?.holding()) return
      tip(`Seven things, left behind. Try the café roof. ${key('sonar')} asks the water where.`, 7)
      sub.get('Sonar')?.ping()
    }

    function found(k: Entity) {
      tip(`${k.get('Keepsake')!.info().title}. Bring it up under the Halcyon’s crane.`, 5)
    }

    // ---- a keepsake comes aboard

    /** Nobody grabs or bumps into it again. */
    function takeOver(k: Entity) {
      k.get('Grabbable')!.retire()
      k.get('Keepsake')!.setAboard()
      k.body!.kind = 'kinematic'
      k.collider!.trigger = true
      tank()?.enlarge(params.airGift)
    }

    function bringAboard(k: Entity) {
      const info = k.get('Keepsake')!.info()
      const boat = params.boat!
      arm()?.release()
      takeOver(k)
      const count = aboard()
      dawnGoal = count / keepsakes.length
      if (params.mend) hauls = Math.min(params.hauls, hauls + 1)
      game.sound.play(params.aboardSound)
      paint(game, 'effects/air-leak.effect.json', at.set(k.position.x, -0.2, 0), 1.3)
      hoist(k, info.deck, info.deckSize, boat)
      data.set('letter', { text: info.letter, from: info.owner })
      letterLeft = params.letterTime
      tip('', 0)
      game.events.emit('keepsake-aboard', { count, total: keepsakes.length })
      if (count === keepsakes.length) return finale()
      // Continue picks up from here.
      remember(game, k, 'aboard')
      setCheckpoint(game, harbour)
      if (count === keepsakes.length - 1)
        game.after(params.letterTime + 1, () => !done && tip('One left. The sonar has found something under the square.', 7))
    }

    /** Up on the hook, over the rail, down on the planks. */
    function hoist(k: Entity, spot: THREE.Vector3, size: number, boat: Entity) {
      const from = k.position.clone()
      const tilt = k.rotation.z
      const hookX = params.hook ? params.hook.getWorldPosition(at).x : from.x
      const { lerp, smoothstep } = THREE.MathUtils
      const p = { t: 0 }
      const move = () => {
        const deckX = boat.position.x + spot.x
        const deckY = boat.position.y + spot.y
        const high = Math.max(deckY + 1.4, 3.6)
        const over = smoothstep(p.t, 0.45, 1)
        k.position.x = lerp(lerp(from.x, hookX, Math.min(1, p.t / 0.5)), deckX, over)
        k.position.y = p.t < 0.46 ? lerp(from.y, high, smoothstep(p.t, 0, 0.45)) : lerp(high, deckY, over * over)
        k.scale.setScalar(lerp(1, size, p.t))
        k.rotation.z = lerp(tilt, 0, p.t) + Math.sin(p.t * 14) * 0.12 * (1 - p.t)
      }
      const land = () => {
        k.setParent(boat)
        game.sound.play('builtin:thud', { at: k.position, volume: 0.6 })
        paint(game, params.aboardEffect, k.getWorldPosition(at))
      }
      game.tween(p, { t: 1 }, { seconds: 2.6, ease: 'sineInOut', onUpdate: move, onFinish: land })
    }

    /** Continue: what came aboard before stands on deck already. */
    function restore() {
      const boat = params.boat!
      for (const k of keepsakes) {
        if (remembered(game, k) !== 'aboard') continue
        const { deck, deckSize } = k.get('Keepsake')!.info()
        takeOver(k)
        k.position.set(boat.position.x + deck.x, boat.position.y + deck.y, k.position.z)
        k.scale.setScalar(deckSize)
        k.setParent(boat)
      }
      dawn = dawnGoal = aboard() / keepsakes.length
    }

    // ---- the ends of the night

    function finale() {
      done = true
      params.sub?.get('Submarine')?.freeze(true)
      tank()?.refill()
      layer('bell', 1)
      const toll = (side: number) => {
        const bell = game.getEntity('bell')
        game.sound.play(params.bellSound, { volume: 0.9 })
        if (bell) game.tween(bell.rotation, { z: 0 }, { from: { z: 0.3 * side }, seconds: 2, ease: 'elasticOut' })
        game.events.emit('camera-shake', { strength: 0.08, seconds: 0.4 })
      }
      for (let i = 0; i < 4; i++) game.after(3 + i * 2.1, () => toll(i % 2 ? 1 : -1))
      game.after(params.endingTime, () => {
        rules()?.win()
        game.save.clear() // the night is over: the next one starts fresh
      })
    }

    async function blackout() {
      if (busy || done) return
      busy = true
      hauls--
      const hull = params.sub!.get('Submarine')!
      const carried = arm()?.holding() as Entity | null
      hull.freeze(true)
      game.sound.play(params.blackoutSound)
      await game.transition.out('iris')
      arm()?.release()
      if (carried && !carried.destroyed) carried.get('Grabbable')!.goHome()
      if (hauls <= 0) {
        const all = COUNTS[keepsakes.length] ?? String(keepsakes.length)
        data.set('lostLine', `${COUNTS[aboard()] ?? aboard()} of the ${all.toLowerCase()} came home tonight.`)
        rules()?.lose()
        await game.transition.in()
        return
      }
      surface()
      await game.transition.in()
      hull.freeze(false)
      busy = false
      if (hauls === 1) tip('Hauled up cold. One line left: come up before the needle drops.', 6)
      else tip(carried ? 'Hauled up cold. What she carried sank back to where it lay.' : 'Hauled up cold. Watch the needle.', 6)
    }

    /** Back under the crane with a full tank. */
    function surface() {
      params.sub!.get('Submarine')!.place(harbour.x, harbour.y)
      tank()?.refill()
      game.events.emit('camera-snap')
    }

    return {
      start() {
        if (params.sub) harbour.copy(params.sub.position)
        const isLast = (k: Entity) => Number(k.get('Keepsake')!.info().last)
        keepsakes = [...game.findByBehavior('Keepsake')].sort((a, b) => isLast(a) - isLast(b) || b.position.y - a.position.y)
        data.set('letter', null)
        data.set('tip', '')
        data.set('depth', '')
        data.set('lostLine', '')
        restore()
        setCheckpoint(game, harbour)

        game.events.on('air-out', blackout)
        game.events.on('gripped', ({ thing }: any) => {
          if (thing.get('Grabbable')?.stuck()) tip('Stuck fast. Hold on and pull away.', 4)
          else if (thing.get('Keepsake')) found(thing)
        })
        game.events.on('loosened', ({ thing }: any) => {
          if (thing.get('Keepsake')) found(thing)
          else tip('That gave. Let it drop.', 3)
        })
        game.events.on('started', () => {
          // "Go on" after the night was lost: mended lines, and everything already aboard stays there.
          if (hauls <= 0) {
            hauls = params.hauls
            busy = false
            surface()
            params.sub!.get('Submarine')!.freeze(false)
            tip('New lines, same night. Down she goes.', 5)
          } else if (aboard()) tip(`${COUNTS[left().length] ?? left().length} still down there.`, 5)
          else void lessons()
        })
      },

      update(dt) {
        const sub = params.sub
        if (!sub) return
        const metres = Math.round(-sub.position.y - 0.6)
        data.set('depth', metres < 1 ? 'At the surface' : `${metres} m down`)
        if (letterLeft > 0 && (letterLeft -= dt) <= 0) data.set('letter', null)
        if (tipLeft > 0 && (tipLeft -= dt) <= 0) data.set('tip', '')

        const air = tank()
        const gasping = !!air?.low() && !air.filling() && !busy && !done
        if (gasping && !warnedOfAir && playing()) {
          warnedOfAir = true
          tip('The air is running low. Come up, or touch a bottle of air.', 5)
        }
        layer('deep', sub.position.y < -22 && !done ? 1 : 0)
        layer('air', gasping ? 1 : 0)

        const held = arm()?.holding() as Entity | null
        if (!busy && !done && held?.get('Keepsake')) {
          const crane = params.hook ? params.hook.getWorldPosition(at).x : 0
          if (Math.abs(sub.position.x - crane) < params.dockWidth && sub.position.y > -params.dockDepth) bringAboard(held)
        }

        // every keepsake brings the morning a little closer
        dawn += (dawnGoal - dawn) * (1 - Math.exp(-0.35 * dt))
        const night = game.getEntity('sky-night')
        if (night?.sprite) night.sprite.opacity = 1 - THREE.MathUtils.smoothstep(dawn, 0.12, 1)
      },

      /** 0 night .. 1 morning */
      dawn: () => dawn,
      tip,
      /** The keepsakes still below. */
      left,
    }
  },
})
