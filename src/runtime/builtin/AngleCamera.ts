import * as THREE from 'three'
import { defineBehavior, shakingAmount, type Entity } from 'engine'

/**
 * A 3D camera that follows a character from a fixed angle above: the view of
 * 2.5D, isometric-style and top-down 3D games (with the scene's Pixel art look
 * it reads as pixel art). The angle never changes while playing, so up on the
 * keys is always up on the screen (ThirdPersonCharacter moves along the
 * camera). It eases after the character, looks a little ahead of where it
 * runs, and shows the same amount of world on every window: "View height" is
 * the meters seen from the top to the bottom of the screen at the character
 * (orthographic cameras set their zoom, perspective ones their distance).
 * "Turn the view" lets the player turn it in steps (off by default). Buildings,
 * trees and props with collision between it and the character are drawn
 * see-through while they hide it.
 * Put it on the object with the camera. "Follow" on Automatic finds the
 * player character.
 *
 * Shake the screen from anywhere: `game.events.emit('camera-shake', {
 * strength: 0.3, seconds: 0.4 })`, scaled by the player's "Shaking and
 * flashing" setting like the 2D camera's.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */

/** Where the camera sits for a look at `focus` from `pitch` degrees above the ground and `heading` degrees round (0: from +Z, looking toward -Z). */
export function angleOffset(pitch: number, heading: number, distance: number, out = new THREE.Vector3()): THREE.Vector3 {
  const p = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitch, 1, 89.9))
  const h = THREE.MathUtils.degToRad(heading)
  return out.set(Math.sin(h) * Math.cos(p), Math.sin(p), Math.cos(h) * Math.cos(p)).multiplyScalar(distance)
}

/** The distance at which a perspective camera with this vertical field of view shows `height` meters. */
export function distanceForHeight(fovDegrees: number, height: number): number {
  return height / 2 / Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2)
}

export default defineBehavior({
  name: 'AngleCamera',
  description: 'Follows a character from a fixed angle above: 2.5D, isometric-style and top-down 3D views.',
  category: 'Characters',
  params: {
    target: { type: 'entity', label: 'Follow', description: 'The character to follow (empty: the player character).', auto: { behaviors: ['ThirdPersonCharacter'], tag: 'player' } },
    pitch: { type: 'number', default: 45, min: 10, max: 90, step: 1, unit: '°', label: 'Angle', description: 'How steeply the camera looks down: 90 straight down, about 30-35 the classic isometric angle, 45-60 most 2.5D games.' },
    heading: { type: 'number', default: 0, min: -180, max: 180, step: 1, unit: '°', label: 'Turned', description: 'Turns the view around the character: 0 looks north (from the south), 45 is the classic isometric diagonal.' },
    height: { type: 'number', default: 12, min: 2, max: 80, step: 0.5, unit: 'm', label: 'View height', description: 'How much of the world fits from the top to the bottom of the screen, around the character. Smaller is closer.' },
    smoothing: { type: 'number', default: 8, min: 1, max: 40, step: 0.5, label: 'Follow sharpness', description: 'Higher follows the character tightly; lower lags behind smoothly.' },
    lookAhead: { type: 'number', default: 1.2, min: 0, max: 6, step: 0.1, unit: 'm', label: 'Look ahead', description: 'Shows more of the world in the direction the character runs.', group: 'More' },
    lookHeight: { type: 'number', default: 0.8, min: 0, max: 5, step: 0.05, unit: 'm', label: 'Look height', description: 'How far above the character’s feet the camera aims.', group: 'More' },
    distance: { type: 'number', default: 40, min: 5, max: 400, step: 1, unit: 'm', label: 'Distance (orthographic)', description: 'How far away an orthographic camera stands (it changes nothing in the picture but what is cut off in front; perspective cameras use View height).', group: 'More' },
    turnAction: { type: 'action', kind: 'button', default: '', label: 'Turn the view with', description: 'A button that turns the view by the step below (empty: the view stays fixed).', group: 'More' },
    turnStep: { type: 'number', default: 90, min: 15, max: 180, step: 15, unit: '°', label: 'Turn step', group: 'More' },
    fadeBlockers: { type: 'boolean', default: true, label: 'See through what is in the way', description: 'Buildings, trees and props with collision between the camera and the character are drawn see-through while they hide it (roofs, walls in front).', group: 'More' },
    fadedOpacity: { type: 'number', default: 0.3, min: 0, max: 0.9, step: 0.05, label: 'Seen through at', description: 'How solid something in the way is drawn while the character is behind it.', group: 'More' },
  },
  setup({ entity, params, game }) {
    const focus = new THREE.Vector3()
    const want = new THREE.Vector3()
    const ahead = new THREE.Vector3()
    const run = new THREE.Vector3()
    const last = new THREE.Vector3()
    const offset = new THREE.Vector3()
    const shakeOffset = new THREE.Vector3()
    let started = false
    let turn = 0
    let shownTurn = 0
    let shake = 0
    let shakeTime = 0
    let shakeLeft = 0
    let target: Entity | null = null

    const findTarget = (): Entity | null => params.target ?? game.findByBehavior('ThirdPersonCharacter')[0] ?? game.findByTag('player')[0] ?? null

    game.events.on('camera-shake', (d: { strength?: number; seconds?: number; scaled?: boolean } | undefined) => {
      const amount = d?.scaled ? 1 : shakingAmount(game)
      shake = Math.max(shake, (d?.strength ?? 0.3) * amount)
      shakeLeft = Math.max(shakeLeft, d?.seconds ?? 0.35)
    })

    const place = (dt: number) => {
      target ??= findTarget()
      if (!target) return
      const camera = game.camera
      target.getWorldPosition(want)
      want.y += params.lookHeight
      // Look ahead of the run (its speed over the last frame), eased so a turn doesn't jerk the view.
      if (started && dt > 0) {
        const vx = (want.x - last.x) / dt
        const vz = (want.z - last.z) / dt
        const speed = Math.hypot(vx, vz)
        const k = speed > 0.5 ? params.lookAhead / speed : 0
        ahead.lerp(run.set(vx * k, 0, vz * k), 1 - Math.exp(-3 * dt))
      }
      last.copy(want)
      want.add(ahead)
      if (!started) focus.copy(want)
      else focus.lerp(want, 1 - Math.exp(-params.smoothing * dt))
      shownTurn += (turn - shownTurn) * (1 - Math.exp(-12 * dt))
      const heading = params.heading + shownTurn
      if (camera instanceof THREE.OrthographicCamera) {
        // Same world shown on every window: the camera's own half height scaled to the view height.
        const half = (camera.top - camera.bottom) / 2
        camera.zoom = half / Math.max(0.5, params.height / 2)
        camera.updateProjectionMatrix()
        angleOffset(params.pitch, heading, params.distance, offset)
      } else if (camera instanceof THREE.PerspectiveCamera) {
        angleOffset(params.pitch, heading, distanceForHeight(camera.fov, params.height), offset)
      } else return
      shakeOffset.set(0, 0, 0)
      if (shakeLeft > 0) {
        shakeTime += dt
        shakeLeft = Math.max(0, shakeLeft - dt)
        const s = shake * Math.min(1, shakeLeft / 0.15)
        shakeOffset.set(Math.sin(shakeTime * 71) * s, Math.sin(shakeTime * 53 + 1.3) * s * 0.7, Math.cos(shakeTime * 61) * s * 0.5)
        if (shakeLeft === 0) shake = 0
      }
      entity.position.copy(focus).add(offset).add(shakeOffset)
      entity.lookAt(run.copy(focus).add(shakeOffset))
      started = true
    }

    // --- see through what hides the character ------------------------------------------------------
    /** Faded things and how solid each is drawn now (eased back to 1 once it no longer hides the character). */
    const faded = new Map<Entity, number>()
    const hiding = new Set<Entity>()
    const head = new THREE.Vector3()
    const toCamera = new THREE.Vector3()
    const lens = new THREE.Vector3()
    /** The model of a thing, or of its first child that has one (a building made of parts). */
    const modelsOf = (e: Entity): { opacity: number }[] => {
      const out: { opacity: number }[] = []
      const walk = (n: Entity) => {
        if (n.model) out.push(n.model)
        for (const c of n.children) walk(c)
      }
      walk(e)
      return out
    }
    const seeThrough = (dt: number) => {
      hiding.clear()
      if (params.fadeBlockers && target && !target.destroyed) {
        target.getWorldPosition(head)
        head.y += Math.max(0.6, params.lookHeight)
        entity.getWorldPosition(lens)
        toCamera.subVectors(lens, head)
        const length = toCamera.length()
        if (length > 0.01) {
          toCamera.divideScalar(length)
          const skip: Entity[] = [target, entity]
          for (let k = 0; k < 6; k++) {
            const hit = game.physics.raycast(head, toCamera, length, { exclude: skip })
            if (!hit) break
            let root = hit.entity
            while (root.parent && !root.terrain) root = root.parent
            skip.push(hit.entity)
            if (root.terrain || root.tilemap || root === target || root.hasTag('camera-ignore')) continue
            hiding.add(root)
          }
        }
      }
      const rate = 1 - Math.exp(-10 * dt)
      for (const e of hiding) if (!faded.has(e)) faded.set(e, 1)
      for (const [e, alpha] of faded) {
        if (e.destroyed) {
          faded.delete(e)
          continue
        }
        const goal = hiding.has(e) ? params.fadedOpacity : 1
        const next = alpha + (goal - alpha) * rate
        const done = !hiding.has(e) && next > 0.995
        for (const m of modelsOf(e)) m.opacity = done ? 1 : next
        if (done) faded.delete(e)
        else faded.set(e, next)
      }
    }

    return {
      start() {
        place(0)
      },
      update() {
        if (params.turnAction && game.input.pressed(params.turnAction)) turn += params.turnStep
      },
      lateUpdate(dt: number) {
        place(dt)
        seeThrough(dt)
      },
      destroy() {
        for (const e of faded.keys()) if (!e.destroyed) for (const m of modelsOf(e)) m.opacity = 1
        faded.clear()
      },
    }
  },
})
