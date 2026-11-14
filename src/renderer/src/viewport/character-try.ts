/**
 * "Try it": drive a character's animator in the viewport without entering
 * Play. An on-screen stick (or WASD / arrow keys) moves the model relative
 * to the view, with sprint, jump, attack, dodge and hit. The character really
 * moves (over flat ground at its own height, up to 25 m away) and the view
 * follows it, so its feet are seen planted; when the try-out ends the
 * character and the view go back where they were. Nothing in the scene
 * document changes: only the model's own objects move, like other previews.
 */
import { Quaternion, Vector3, type Camera } from 'three'
import { create } from 'zustand'
import { CharacterAnimator, type ModelView } from '@runtime/render/models'

export type TryAction = 'jump' | 'attack' | 'roll' | 'hit'

interface TryState {
  /** Entity being tried, or null. */
  id: string | null
  /** Stick: x right, y forward (away from the view), length up to 1. */
  stick: { x: number; y: number }
  sprint: boolean
  /** Presses waiting for the next frame. */
  pending: TryAction[]
  /** What the animator shows, for the overlay. */
  status: { state: string; action: string; clips: string }
  start(id: string): void
  stop(): void
  setStick(x: number, y: number): void
  setSprint(on: boolean): void
  press(action: TryAction): void
}

export const characterTryStore = create<TryState>((set, get) => ({
  id: null,
  stick: { x: 0, y: 0 },
  sprint: false,
  pending: [],
  status: { state: '', action: '', clips: '' },
  start: (id) => set({ id, stick: { x: 0, y: 0 }, sprint: false, pending: [] }),
  stop: () => set({ id: null, stick: { x: 0, y: 0 }, sprint: false, pending: [] }),
  setStick: (x, y) => {
    const l = Math.hypot(x, y)
    const s = l > 1 ? 1 / l : 1
    set({ stick: { x: x * s, y: y * s } })
  },
  setSprint: (sprint) => set({ sprint }),
  press: (action) => get().id && set((s) => ({ pending: [...s.pending, action] })),
}))

const GRAVITY = 22
const JUMP_SPEED = 7

const _f = new Vector3()
const _r = new Vector3()
const _v = new Vector3()
const _up = new Vector3(0, 1, 0)
const _q = new Quaternion()
const _before = new Vector3()
const _after = new Vector3()
/** How far a try-out may wander from the character's place, meters. */
const ROAM = 25

/** Runs inside the viewport's frame loop. */
export class CharacterTryDriver {
  private view: ModelView | null = null
  private animator: CharacterAnimator | null = null
  private readonly offset = new Vector3()
  private readonly velocity = new Vector3()
  private yaw = 0
  private vy = 0
  private lastStatus = 0

  /** World distance the view was moved to follow the character (given back at the end). */
  private readonly followed = new Vector3()

  constructor(
    private readonly viewOf: (id: string) => ModelView | null,
    private readonly camera: () => Camera,
    /** Moves the view by a world-space distance (the camera follows the character). */
    private readonly follow: (delta: Vector3) => void = () => {},
  ) {}

  get active(): boolean {
    return this.view !== null
  }

  /** Advances the try-out by `dt` seconds. Returns true when something moved. */
  update(dt: number): boolean {
    const state = characterTryStore.getState()
    const view = state.id ? this.viewOf(state.id) : null
    if (view !== this.view) {
      this.end()
      if (view && view.model) this.begin(view)
      else if (state.id && !view) characterTryStore.getState().stop()
    }
    const anim = this.animator
    if (!anim || !this.view) return false
    const object = this.view.object
    // Camera-relative stick in world space, then into the entity's frame.
    const camera = this.camera()
    camera.getWorldDirection(_f)
    _f.y = 0
    if (_f.lengthSq() < 1e-6) _f.set(0, 0, -1)
    _f.normalize()
    _r.crossVectors(_f, _up)
    const run = anim.speedOf('run') || anim.speedOf('walk') || 4
    const top = state.sprint ? anim.speedOf('sprint') || run * 1.5 : run
    _v.copy(_r).multiplyScalar(state.stick.x).addScaledVector(_f, state.stick.y).multiplyScalar(top)
    const parent = object.parent
    if (parent) {
      parent.updateWorldMatrix(true, false)
      _v.applyQuaternion(parent.getWorldQuaternion(_q).invert())
    }
    if (anim.locked) _v.set(0, 0, 0)
    // Ease toward the stick (like the character controller's acceleration).
    const k = 1 - Math.exp(-10 * dt)
    this.velocity.x += (_v.x - this.velocity.x) * k
    this.velocity.z += (_v.z - this.velocity.z) * k
    const speed = Math.hypot(this.velocity.x, this.velocity.z)
    if (speed > 0.05) {
      const want = Math.atan2(this.velocity.x, this.velocity.z)
      const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw))
      this.yaw += Math.max(-12 * dt, Math.min(12 * dt, d))
    }
    // Presses.
    for (const action of state.pending) {
      if (action === 'jump' && this.offset.y <= 0) {
        this.vy = JUMP_SPEED
        anim.jump()
      } else if (action === 'attack') anim.do('attack')
      else if (action === 'roll') anim.do('roll')
      else if (action === 'hit') anim.hit()
    }
    if (state.pending.length) characterTryStore.setState({ pending: [] })
    // Moves over flat ground (and up in jumps); the view follows on the ground.
    object.getWorldPosition(_before)
    this.offset.x += this.velocity.x * dt
    this.offset.z += this.velocity.z * dt
    const far = Math.hypot(this.offset.x, this.offset.z)
    if (far > ROAM) {
      this.offset.x *= ROAM / far
      this.offset.z *= ROAM / far
    }
    if (this.vy !== 0 || this.offset.y > 0) {
      this.vy -= GRAVITY * dt
      this.offset.y = Math.max(0, this.offset.y + this.vy * dt)
      if (this.offset.y === 0) this.vy = 0
    }
    object.position.copy(this.offset)
    object.updateMatrixWorld()
    object.getWorldPosition(_after).sub(_before)
    _after.y = 0
    if (_after.lengthSq() > 0) {
      this.followed.add(_after)
      this.follow(_after)
    }
    object.rotation.set(0, this.yaw + Math.PI, 0)
    object.updateMatrix()
    // The model's "front" is its entity's -Z: the animator gets speed along it.
    anim.move(speed, 0)
    anim.grounded = this.offset.y <= 0
    anim.verticalSpeed = this.vy
    this.view.update(dt)
    // The overlay shows what plays (a few times a second).
    this.lastStatus += dt
    if (this.lastStatus > 0.2) {
      this.lastStatus = 0
      characterTryStore.setState({ status: { state: anim.state, action: anim.currentAction, clips: anim.weights(3).map((w) => w.clip).join(' + ') } })
    }
    return true
  }

  private begin(view: ModelView): void {
    this.view = view
    this.animator = new CharacterAnimator(view)
    this.offset.set(0, 0, 0)
    this.velocity.set(0, 0, 0)
    this.yaw = 0
    this.vy = 0
    this.followed.set(0, 0, 0)
  }

  /** Puts the model back as the scene shows it. */
  end(): void {
    const view = this.view
    if (!view) return
    this.animator?.dispose()
    this.animator = null
    this.view = null
    view.releaseStack()
    view.object.position.set(0, 0, 0)
    view.object.rotation.set(0, 0, 0)
    view.object.updateMatrix()
    view.restart()
    if (this.followed.lengthSq() > 0) this.follow(this.followed.negate())
    this.followed.set(0, 0, 0)
  }
}
