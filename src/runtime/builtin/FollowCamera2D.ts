import * as THREE from 'three'
import { defineBehavior, homeViewOf, ScreenShake, shakingAmount } from 'engine'

/**
 * A 2D camera that follows the player smoothly: it looks ahead the way they
 * run, ignores small hops (a vertical dead zone), can keep the view inside
 * the level's edges whatever the window size, and moves in whole screen
 * pixels so pixel art never shimmers. While it follows, it steps exactly
 * when the player's sprite steps, so the player holds still on the screen
 * (no one-pixel wobble). Put it on the object with the camera.
 * "Follow" on Automatic finds the player character.
 *
 * Shake the screen from anywhere: `game.events.emit('camera-shake', {
 * strength: 0.3, seconds: 0.4 })`, or `entity.get(FollowCamera2D).shake()`.
 * It is scaled by the player's "Shaking and flashing" setting
 * (`shakingAmount(game)`), except events marked `scaled: true` (the engine's
 * own hits and effects, which carry the strength after the setting).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */

/** Camera center along one axis that keeps a view reaching `half` to each side inside [min, max]. A level smaller than the view is centered. */
export function clampView(center: number, half: number, min: number, max: number): number {
  if (max - min <= 2 * half) return (min + max) / 2
  return THREE.MathUtils.clamp(center, min + half, max - half)
}

/** Half the visible width and height in world units at `distance` from the camera. */
export function viewHalfSize(camera: THREE.Camera, distance: number, target = new THREE.Vector2()): THREE.Vector2 {
  if (camera instanceof THREE.OrthographicCamera) return target.set((camera.right - camera.left) / 2 / camera.zoom, (camera.top - camera.bottom) / 2 / camera.zoom)
  if (camera instanceof THREE.PerspectiveCamera) {
    const half = (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.abs(distance)) / camera.zoom
    return target.set(half * camera.aspect, half)
  }
  return target.set(0, 0)
}

/** One axis of a camera that keeps its target steady on screen (see `steadyAxis`). */
export interface SteadyAxis {
  /** Fraction of a pixel added to the camera before rounding (held while not following together). */
  phase: number
  /** Where the target was drawn last frame, pixels from the camera (null: not yet). */
  screen: number | null
  camera: number | null
  target: number | null
}

export const steadyAxisState = (): SteadyAxis => ({ phase: 0, screen: null, camera: null, target: null })

/** How far (pixels) the target may drift from where it is drawn before it is drawn a pixel over: keeps it from flickering between two. */
const STEADY_HOLD = 0.3

/**
 * Rounds a camera to whole screen pixels along one axis so the target it
 * follows holds still on screen. `camera` is where the camera wants to be and
 * `target` where the target's sprite is drawn from (its corner), both in
 * screen pixels. Rounding each on its own makes a followed player wobble a
 * pixel back and forth; here, while the two move together, the camera steps
 * exactly when the target does. When they don't (the camera easing to a
 * stop, a jump inside the dead zone, a shake) the camera keeps its rounding
 * and the world stays still. Returns the camera's whole pixel.
 *
 * With "Pixel-art motion" the target is drawn in whole art pixels (a
 * staircase): `moving` is where it really is (whether they move together is
 * judged on that) and `step` the art pixel's size in screen pixels, so the
 * camera steps an art pixel at a time with it.
 */
export function steadyAxis(s: SteadyAxis, camera: number, target: number, moving = target, step = 1): number {
  const dc = s.camera === null ? 0 : camera - s.camera
  const dt = s.target === null ? 0 : moving - s.target
  s.camera = camera
  s.target = moving
  const together = Math.abs(dt) > 1e-4 && Math.abs(dc - dt) <= 0.25 * Math.abs(dt) + 0.02
  if (together || s.screen === null) {
    const d = target - camera
    // In art pixels the drawn target sits up to half an art pixel from where it really is: that is held too.
    const limit = 0.5 + STEADY_HOLD + (step > 1 ? step / 2 : 0)
    if (s.screen === null || Math.abs(d - s.screen) > limit) s.screen = Math.round(d)
    s.phase = d - s.screen
  }
  const k = Math.round(camera + s.phase)
  s.screen = Math.round(target) - k
  return k
}

export default defineBehavior({
  name: 'FollowCamera2D',
  description: 'Follows the player smoothly, looking ahead where they run. Pixel art stays crisp while it moves.',
  category: 'Characters',
  params: {
    target: { type: 'entity', label: 'Follow', description: 'Who the camera follows (empty: the player character).', auto: { behaviors: ['PlatformerCharacter', 'TopDownCharacter'], tag: 'player' } },
    smoothing: { type: 'number', default: 6, min: 1, max: 30, step: 0.5, label: 'Follow sharpness', description: 'Higher follows tightly; lower lags behind smoothly.' },
    lookAhead: { type: 'number', default: 2.5, min: 0, max: 10, step: 0.1, unit: 'm', label: 'Look ahead', description: 'How far ahead of a running player the camera aims.' },
    offset: { type: 'vec3', default: [0, 1, 0], label: 'Aim', description: 'Where the camera aims relative to the player’s feet (meters; Z is ignored).', group: 'More' },
    lookAheadSmoothing: { type: 'number', default: 2, min: 0.5, max: 10, step: 0.1, label: 'Look-ahead sharpness', description: 'How quickly the look-ahead swings around when the player turns.', group: 'More' },
    lookAheadHold: { type: 'number', default: 0.5, min: 0, max: 3, step: 0.05, unit: 's', label: 'Look-ahead hold', description: 'Side view: how long the full look-ahead stays after the player stops (short stops at a wall or a ledge don’t swing the view back and forth).', group: 'More' },
    deadZone: { type: 'number', default: 1, min: 0, max: 6, step: 0.1, unit: 'm', label: 'Dead zone', description: 'The camera does not move up or down (and seen from above, sideways) while the player stays this close to its aim, so hops don’t shake the view.', group: 'More' },
    pixelSnap: { type: 'boolean', default: true, label: 'Move in whole pixels', description: 'Keeps pixel art from shimmering while the camera moves.', group: 'More' },
    useBounds: { type: 'boolean', default: false, label: 'Stay inside the level', group: 'Level edges', description: 'Keeps the whole view inside the edges below, so nothing past the level shows, whatever the window size. A level smaller than the view is centered.' },
    minX: { type: 'number', default: -50, min: -10000, max: 10000, step: 0.5, unit: 'm', label: 'Left edge', group: 'Level edges' },
    maxX: { type: 'number', default: 50, min: -10000, max: 10000, step: 0.5, unit: 'm', label: 'Right edge', group: 'Level edges' },
    minY: { type: 'number', default: -10, min: -10000, max: 10000, step: 0.5, unit: 'm', label: 'Bottom edge', group: 'Level edges' },
    maxY: { type: 'number', default: 30, min: -10000, max: 10000, step: 0.5, unit: 'm', label: 'Top edge', group: 'Level edges' },
  },

  setup({ entity, params, game }) {
    const goal = new THREE.Vector3()
    const half = new THREE.Vector2()
    const eye = new THREE.Vector3()
    const buffer = new THREE.Vector2()
    /** Where the camera is before snapping and shaking (smoothing works on this). */
    const smooth = new THREE.Vector2()
    let ahead = 0 // look-ahead in meters, + is right
    let still = 0 // side view: seconds since the player last ran
    let runDir = 0 // side view: the way it last ran (+1 right, -1 left, 0 not yet)
    let vxs = 0 // smoothed horizontal speed (m/s): the camera aims that much further to make up its own lag
    let aheadY = 0 // seen from above: up and down too
    let aimX = 0
    let aimY = 0
    let lastX = 0
    let lastY = 0
    const shaking = new ScreenShake()
    /** A camera zone the player is in (CameraZone): the view stays inside it. */
    let zone: { minX: number; maxX: number; minY: number; maxY: number } | null = null
    const target = () => params.target ?? game.findByBehavior('PlatformerCharacter')[0] ?? game.findByBehavior('TopDownCharacter')[0] ?? game.findByTag('player')[0] ?? null
    /** Seen from above (nothing falls): look ahead and keep a dead zone both ways. */
    const fromAbove = () => game.physics.gravity.lengthSq() < 1e-6

    /** The camera's rounding per axis, keeping the followed target steady on screen. */
    const steadyX = steadyAxisState()
    const steadyY = steadyAxisState()
    const corner = new THREE.Vector3()

    /**
     * Where the target's sprite is drawn from, in screen pixels (the sprite snaps its corner to a
     * whole pixel, or with the camera's "Pixel-art motion" to a whole art pixel); its position
     * when it has no sprite. Measured as it will be drawn this frame.
     */
    const drawnAt = (step: number): { x: number; y: number; rawX: number; rawY: number; art: number } | null => {
      const t = target()
      if (!t) return null
      const mesh = t.sprite?.object
      let x: number
      let y: number
      if (mesh?.parent) {
        mesh.updateWorldMatrix(true, false)
        const e = mesh.matrixWorld.elements
        x = e[12]! - 0.5 * e[0]! - 0.5 * e[4]!
        y = e[13]! - 0.5 * e[1]! - 0.5 * e[5]!
      } else {
        t.getWorldPosition(corner)
        x = corner.x
        y = corner.y
      }
      // Screen pixels count from the view's edge: half the drawing buffer from its middle.
      const ox = buffer.x / 2
      const oy = buffer.y / 2
      const art = Number((entity.camera ?? game.camera)?.userData?.artPixelMotion) || 0
      if (!(art > 0)) return { x: x / step + ox, y: y / step + oy, rawX: x / step + ox, rawY: y / step + oy, art: 1 }
      return { x: Math.round(x * art) / art / step + ox, y: Math.round(y * art) / art / step + oy, rawX: x / step + ox, rawY: y / step + oy, art: 1 / art / step }
    }

    /** Size of one screen pixel in world units (0 when unknown). */
    const pixel = () => {
      const camera = entity.camera ?? game.camera
      if (!(camera instanceof THREE.OrthographicCamera)) return 0
      const size = game.renderer?.getDrawingBufferSize?.(buffer)
      if (!size || !(size.y > 0)) return 0
      return (camera.top - camera.bottom) / camera.zoom / size.y
    }

    /** Inside the level's edges (when asked) and the camera zone (when in one), for a view reaching `h` to each side. */
    const insideX = (x: number, h: number) => {
      if (params.useBounds) x = clampView(x, h, params.minX, params.maxX)
      return zone ? clampView(x, h, zone.minX, zone.maxX) : x
    }
    const insideY = (y: number, h: number) => {
      if (params.useBounds) y = clampView(y, h, params.minY, params.maxY)
      return zone ? clampView(y, h, zone.minY, zone.maxY) : y
    }

    /** Moves the camera to (x, y): inside the level edges when asked, shaken, in whole pixels. */
    const place = (x: number, y: number, dt: number) => {
      // Measured every frame: the window (and with pixel-perfect cameras the zoom) can change any time.
      if (params.useBounds || zone) viewHalfSize(entity.camera ?? game.camera, entity.getWorldPosition(eye).z, half)
      // Drawn at another size for a picture: the camera keeps its own place for the game's panel, so nothing moves there after.
      const home = homeViewOf(entity.camera ?? game.camera)
      x = insideX(x, half.x * (home?.[0] ?? 1))
      y = insideY(y, half.y * (home?.[1] ?? 1))
      smooth.set(x, y)
      if (home) {
        x = insideX(x, half.x)
        y = insideY(y, half.y)
      }
      shaking.step(dt)
      x += shaking.x
      y += shaking.y
      const step = params.pixelSnap ? pixel() : 0
      if (!(step > 0)) {
        entity.position.x = x
        entity.position.y = y
        return
      }
      // Whole pixels, stepping with the target while following it (it holds still on screen).
      const at = drawnAt(step)
      entity.position.x = (at ? steadyAxis(steadyX, x / step, at.x, at.rawX, at.art) : Math.round(x / step)) * step
      entity.position.y = (at ? steadyAxis(steadyY, y / step, at.y, at.rawY, at.art) : Math.round(y / step)) * step
    }

    /** A jump (start, respawn, door): the camera's rounding starts over. */
    const restart = () => {
      Object.assign(steadyX, steadyAxisState())
      Object.assign(steadyY, steadyAxisState())
    }

    const shake = (strength = 0.25, seconds = 0.35, scaled = false) => {
      // The player's Settings › Shaking and flashing (full, less, off), unless the sender applied it.
      if (!scaled) strength *= shakingAmount(game)
      shaking.add(strength, seconds)
    }
    game.events.on('camera-shake', (payload: { strength?: number; seconds?: number; scaled?: boolean } | undefined) => shake(payload?.strength, payload?.seconds, payload?.scaled === true))

    return {
      /** Shakes the view: `strength` in meters, for `seconds`. */
      shake,
      /** Moved by hand: it keeps nothing of where it was placed (it follows its target), so it goes on as it is. */
      edited() {},
      /** The world stands still and the view has another size for a picture: stands inside the edges for that one. */
      reframe() {
        if (!params.useBounds && !zone) return
        viewHalfSize(entity.camera ?? game.camera, entity.getWorldPosition(eye).z, half)
        entity.position.x = insideX(entity.position.x, half.x)
        entity.position.y = insideY(entity.position.y, half.y)
      },
      /** Keeps the view inside a rectangle (a CameraZone), or not (null). */
      setZone(rect: { minX: number; maxX: number; minY: number; maxY: number } | null) {
        zone = rect
      },
      /** Jumps straight to the player (after a respawn or a door). */
      snap() {
        const t = target()
        if (!t) return
        t.getWorldPosition(goal).add(params.offset)
        aimX = goal.x
        aimY = goal.y
        lastX = goal.x
        lastY = goal.y
        ahead = 0
        aheadY = 0
        vxs = 0
        still = 0
        runDir = 0
        restart()
        place(goal.x, goal.y, 0)
      },

      start() {
        const t = target()
        if (!t) return console.warn('FollowCamera2D: choose who to follow in "Follow" (or give the player the "player" tag).')
        t.getWorldPosition(goal).add(params.offset)
        aimX = goal.x
        aimY = goal.y
        lastX = goal.x
        lastY = goal.y
        restart()
        place(goal.x, goal.y, 0)
      },

      lateUpdate(dt) {
        const t = target()
        if (!t || dt <= 0) return
        t.getWorldPosition(goal).add(params.offset)
        const vx = (goal.x - lastX) / dt
        const vy = (goal.y - lastY) / dt
        lastX = goal.x
        lastY = goal.y
        const blendAhead = 1 - Math.exp(-params.lookAheadSmoothing * dt)
        const blend = 1 - Math.exp(-params.smoothing * dt)
        if (fromAbove()) {
          // Seen from above: look ahead the way it walks, and a dead zone around the aim both ways.
          const speed = Math.hypot(vx, vy)
          const wantX = speed > 0.5 ? (vx / speed) * params.lookAhead * 0.6 : 0
          const wantY = speed > 0.5 ? (vy / speed) * params.lookAhead * 0.6 : 0
          ahead += (wantX - ahead) * blendAhead
          aheadY += (wantY - aheadY) * blendAhead
          if (goal.x > aimX + params.deadZone) aimX = goal.x - params.deadZone
          else if (goal.x < aimX - params.deadZone) aimX = goal.x + params.deadZone
          if (goal.y > aimY + params.deadZone) aimY = goal.y - params.deadZone
          else if (goal.y < aimY - params.deadZone) aimY = goal.y + params.deadZone
          place(smooth.x + (aimX + ahead - smooth.x) * blend, smooth.y + (aimY + aheadY - smooth.y) * blend, dt)
          return
        }
        // Side view: look ahead the way it runs; after it stops (longer than the hold), half that the way it faces.
        const facing = t.sprite?.flipX ? -1 : 1
        const running = Math.abs(vx) > 0.5
        if (running) {
          runDir = Math.sign(vx)
          still = 0
        } else still += dt
        const wantedAhead = running ? runDir * params.lookAhead : runDir !== 0 && still < (params.lookAheadHold ?? 0.5) ? runDir * params.lookAhead : facing * params.lookAhead * 0.5
        ahead += (wantedAhead - ahead) * blendAhead
        // Following lags behind a moving target by speed / sharpness: aim that much further so the
        // lead seen while running is the look-ahead set (teleports and respawns are not speeds).
        const speedX = Math.abs(vx) < 40 ? vx : 0
        vxs += (speedX - vxs) * (1 - Math.exp(-10 * dt))
        const catchUp = vxs / params.smoothing
        // Only follow vertically once the player leaves the dead zone.
        if (goal.y > aimY + params.deadZone) aimY = goal.y - params.deadZone
        else if (goal.y < aimY - params.deadZone) aimY = goal.y + params.deadZone
        place(smooth.x + (goal.x + ahead + catchUp - smooth.x) * blend, smooth.y + (aimY - smooth.y) * blend, dt)
      },
    }
  },
})
