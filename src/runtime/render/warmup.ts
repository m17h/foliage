/**
 * Shaders made before they are needed, in the background, once each.
 *
 * WebGL compiles a material's program the first time it is drawn, and the
 * page waits for it: a big world opens with a minute of frozen window, and
 * the first explosion stutters. Asking for a program does not wait (the
 * browser compiles on its own threads, several at once); only using one that
 * is not ready does. Which programs a frame needs depends on everything
 * around a draw (lights, fog, the target, shadows, instancing), so guessing
 * them ahead misses some and makes others nobody uses.
 *
 * A `ProgramGate` sits at the one place every draw of a renderer goes
 * through. It has two uses:
 *
 *   - `dryRun(frame)`: the real frame runs (shadows, sky, water, effects,
 *     post passes, everything) but every draw stops once it has asked for
 *     its program. `whenReady()` then says when they can all be used
 *     without waiting. The loading screen stays alive meanwhile.
 *   - `holding`: something new that appears while the game runs (an enemy, a
 *     weapon) is left out for the few frames until its shader and its
 *     material's pictures are ready, instead of freezing the game. Things already on
 *     screen are never taken away: when what they need changes (fog comes, a
 *     material gets another picture), they are drawn with a program that is
 *     ready and does nearly the same until their own is (program-key.ts).
 *
 * Programs also stay once made: three throws one away when the last material
 * that uses it goes (the last enemy of its kind dies), and the next enemy
 * would wait for it again.
 */
import { stalls } from '../perf/stalls'
import { applyExtras } from './extras'
import { programChange, standInDistance } from './program-key'
import { BackSide, DoubleSide, type BufferGeometry, type Camera, type Material, type Mesh, type Object3D, type Texture, type WebGLRenderer } from 'three'

/** After this long something new is shown even if its pictures are still not there. */
const HOLD_MS = 10_000
/** After this long the page waits for a shader that is still not ready: it may never be. */
const GIVE_UP_MS = 30_000
/** Something new that waits longer than this for its shader is drawn with one that does nearly the same until then. */
const STAND_IN_MS = 250
/**
 * A graphics driver that takes longer than this over one program goes on working on them after it calls them ready,
 * and whatever draws with a new one meanwhile waits for all of it, the whole page with it (measured on Windows
 * with an NVIDIA card, in the browser's protected graphics process: 1 to 2 s per program instead of 0.07).
 * Then new programs are first drawn with once nothing is being made and it had time to finish:
 * QUIET_TIMES what the slowest took. Drivers that keep up are never waited for.
 */
const SLOW_MS = 250
const QUIET_TIMES = 1.5
const QUIET_MOST_MS = 6000
/** A first use that took longer than this is enough for one frame: the next waits this long, for a frame after it. */
const FIRST_USE_MS = 5
const NEXT_USE_MS = 12
/** Between two looks at most this much counts: a page that was busy itself says nothing about the driver. */
const LOOK_MOST_MS = 50
/** Programs kept although nothing uses them now. Past this many, three throws away what is no longer used. */
const KEEP_PROGRAMS = 600
/** Using programs for the first time (reading their uniforms) in slices of this length. */
const SLICE_MS = 8
/**
 * Programs in the making at once. Each takes two of the browser's threads (its vertex and its pixel half),
 * and the page's own drawing (a loading screen) needs one now and then: with every thread taken it stands
 * still until they are done.
 */
export const AT_ONCE = Math.max(2, Math.floor(((globalThis.navigator?.hardwareConcurrency ?? 8) - 2) / 2))

interface Program {
  getUniforms(): unknown
  isReady?(): boolean
  cacheKey?: string
  usedTimes?: number
}

/** What three keeps per material (WebGLProperties). */
interface MaterialState {
  currentProgram?: Program
  uniformsList?: unknown
  programs?: Map<string, Program>
}

/** A program made and not drawn with yet. */
interface Fresh {
  uniforms: () => unknown
  ready: boolean
  /** Seen in the making for this long. */
  seenMs: number
  /** Its uniforms were read already. */
  settled: boolean
}

/** `__drawn`: on screen before, with this material; `__shadowed`: in a shadow map before. */
type Drawn = Object3D & { material?: Material | Material[]; __drawn?: Material | true; __shadowed?: boolean; __heldSince?: number }
type Draw = (camera: Camera, scene: Object3D | null, geometry: BufferGeometry, material: Material, object: Object3D, group: unknown) => void

/** Thrown out of three's draw before it uses a program that is not ready (one object: nothing is made per draw). */
const NOT_READY = new Error('Shader not ready')

const gates = new WeakMap<WebGLRenderer, ProgramGate>()

/** Whether a material still waits for its file or pictures (materials/library.ts): its shader is not its final one yet. */
export function materialLoading(material: Material | Material[] | undefined): boolean {
  if (!material) return false
  return Array.isArray(material) ? material.some((m) => m.userData.loading === true) : material.userData.loading === true
}

export class ProgramGate {
  /**
   * The scene whose new objects may wait for their shaders (null: nothing waits), also where a pass draws some
   * of them from a scene of its own (`userData.sceneObjects`). Passes over the whole picture never do.
   */
  holding: Object3D | null = null
  /** Objects left out since this was last set to 0: another frame is needed. */
  held = 0
  /** Things left out of a shadow map, likewise. */
  heldShadows = 0
  /** Programs a frame of the running game had to wait for (scripts/ui-tests/smooth-play.mjs: there should be none). */
  waits = 0
  private dry = false
  /** Programs a dry run may still ask for. */
  private room = 0
  /** The last dry run left some unasked. */
  more = false
  /** What is being drawn (for naming what held up a frame). */
  private object: Object3D | null = null
  private material: Material | null = null
  private wait = false
  /** Programs made and not drawn with yet. */
  private readonly fresh = new Map<Program, Fresh>()
  /** How the driver keeps up: whether programs are in the making, the longest it was at one of them, and when it has caught up. */
  private busy = false
  private longest = 0
  /** It was slow the last time: then nothing new is drawn while it is at work, however shortly. */
  private slow = false
  private quietAt = -Infinity
  private lookedAt = -Infinity
  /** Until then no other new program is used: one was this frame, and it took its time. */
  private nextUseAt = -Infinity
  private watched: Program[] | null = null
  /** Since when things on screen wait for a program. */
  private readonly awaited = new Map<Program, number>()
  /** What draws in the place of a program that is still being made (null: nothing can). */
  private readonly standIns = new Map<Program, Program | null>()
  /** Programs asked for from now on are made ahead of need: not what holds up a frame. */
  ahead = false

  /** The renderer's gate (made on first use). */
  static of(renderer: WebGLRenderer): ProgramGate {
    let gate = gates.get(renderer)
    if (!gate) gates.set(renderer, (gate = new ProgramGate(renderer)))
    return gate
  }

  private constructor(private readonly renderer: WebGLRenderer) {
    const target = renderer as unknown as { renderBufferDirect?: Draw }
    this.timeBuilds()
    stalls.subject = () => this.subject()
    const draw = target.renderBufferDirect
    if (typeof draw !== 'function') return
    target.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      applyExtras(material)
      const holding = this.holding
      this.object = object
      this.material = material
      if (!this.dry && holding === null) return draw(camera, scene, geometry, material, object, group)
      this.watch()
      const o = object as Drawn
      if (this.dry) {
        // Still waiting for its pictures: the shader it would ask for now is not the one it ends up with.
        if (material.userData.loading === true || this.full()) return
        this.attempt(draw, camera, scene, geometry, material, object, group)
        return
      }
      // Shadows are drawn with no scene; a pass that draws the scene with another material needs all of it.
      const own = (scene === holding || scene?.userData.sceneObjects === true) && (o.material === material || Array.isArray(o.material))
      const shadow = scene === null
      if ((shadow ? o.__shadowed : o.__drawn) || !(own || shadow)) {
        this.drawShown(draw, own, camera, scene, geometry, material, object, group)
        return
      }
      const now = performance.now()
      const waited = now - (o.__heldSince ?? now)
      const loading = waited <= HOLD_MS && materialLoading(o.material)
      this.wait = waited <= GIVE_UP_MS
      const done = !loading && this.attempt(draw, camera, scene, geometry, material, object, group)
      this.wait = false
      if (!done) {
        o.__heldSince ??= now
        this.held++
        if (shadow) this.heldShadows++
        else if (!loading && waited > STAND_IN_MS) {
          const state = this.stateOf(material)
          const wanted = state?.currentProgram
          if (state && wanted) this.drawWith(this.standInFor(wanted, state), wanted, state, draw, [camera, scene, geometry, material, object, group])
        }
      } else if (shadow) o.__shadowed = true
      // A see-through two-sided thing is drawn twice, its back first: shown once both were.
      else if (!(material.transparent && material.side === BackSide)) o.__drawn = material
    }
  }

  /**
   * Something on screen already (or a pass over the picture): never left out and never waited for. While its
   * program is made, another that does nearly the same draws it, or the material it had before; a shadow alone
   * is left out of its map until then. Only when none of that is possible does the page wait.
   */
  private drawShown(draw: Draw, own: boolean, ...args: Parameters<Draw>): void {
    const [camera, scene, geometry, material, object, group] = args
    const o = object as Drawn
    this.wait = true
    const done = this.attempt(draw, ...args)
    this.wait = false
    if (done) {
      if (own && o.__drawn) o.__drawn = material
      return
    }
    const state = this.stateOf(material)
    const wanted = state?.currentProgram
    const since = wanted ? this.awaited.get(wanted) : undefined
    if (wanted && since === undefined) this.awaited.set(wanted, performance.now())
    if (state && wanted && !(since !== undefined && performance.now() - since > GIVE_UP_MS)) {
      this.held++
      if (this.drawWith(this.standInFor(wanted, state), wanted, state, draw, args)) return
      if (scene === null) {
        this.heldShadows++
        return
      }
      const before = own ? o.__drawn : undefined
      if (before && before !== true && before !== material && !Array.isArray(o.material)) {
        this.wait = true
        const drawn = this.attempt(draw, camera, scene, geometry, before, object, group)
        this.wait = false
        if (drawn) return
      }
    }
    draw(...args)
  }

  private stateOf(material: Material): MaterialState | undefined {
    return (this.renderer as unknown as { properties?: { get(object: object): MaterialState } }).properties?.get(material)
  }

  /** The most alike program that is ready, among the material's own first. */
  private standInFor(wanted: Program, state: MaterialState): Program | null {
    const known = this.standIns.get(wanted)
    if (known !== undefined) return known
    let best: Program | null = null
    if (wanted.cacheKey) {
      const search = (list: Iterable<Program>, own: boolean) => {
        let least = Infinity
        for (const program of list) {
          if (program === wanted || this.fresh.has(program) || !program.cacheKey) continue
          const distance = standInDistance(wanted.cacheKey!, program.cacheKey, own)
          if (distance === null || distance >= least) continue
          least = distance
          best = program
        }
      }
      search(state.programs?.values() ?? [], true)
      if (!best) search(this.watched ?? [], false)
    }
    this.standIns.set(wanted, best)
    return best
  }

  /** Draws with another program than the one three chose (which stays the material's own). */
  private drawWith(program: Program | null, wanted: Program, state: MaterialState, draw: Draw, args: Parameters<Draw>): boolean {
    if (!program) return false
    state.currentProgram = program
    state.uniformsList = null
    try {
      draw(...args)
      return true
    } catch {
      // It cannot after all: never tried again.
      this.standIns.set(wanted, null)
      return false
    } finally {
      state.currentProgram = wanted
      state.uniformsList = null
    }
  }

  /** Draws, unless its program is not ready. */
  private attempt(draw: Draw, ...args: Parameters<Draw>): boolean {
    try {
      draw(...args)
      return true
    } catch (error) {
      if (error !== NOT_READY) throw error
      return false
    }
  }

  /** Programs the renderer makes from now on are known here (a restored GPU context starts a new list). */
  private watch(): void {
    const programs = this.renderer.info?.programs as unknown as Program[] | null | undefined
    if (!programs || programs === this.watched) return
    this.watched = programs
    this.fresh.clear()
    this.busy = false
    this.longest = 0
    this.awaited.clear()
    this.standIns.clear()
    const push = programs.push
    programs.push = (...added: Program[]) => {
      for (const program of added) this.adopt(program)
      return push.apply(programs, added)
    }
  }

  /** Whether a dry run has asked for as many as it may. */
  full(): boolean {
    if (!this.dry || this.room > 0) return false
    this.more = true
    return true
  }

  /** "Lantern (MeshStandardMaterial)": the object being drawn, by the name of what it belongs to. */
  private subject(): string | undefined {
    const { object, material } = this
    if (!object || !material) return undefined
    let named: Object3D | null = object
    while (named && !(named.name && named.userData.entityId) && named.parent) named = named.parent
    const own = object.name || object.type
    const entity = named?.name && named.userData.entityId ? named.name : ''
    return `${entity && entity !== own ? `${entity}: ${own}` : own} (${material.name || material.type})`
  }

  private buildStarted = 0
  /** A program's text is put together between its `createProgram` and the moment it joins the list. */
  private timeBuilds(): void {
    const gl = this.renderer.getContext?.() as { createProgram?: () => unknown } | undefined
    const create = gl?.createProgram
    if (!gl || typeof create !== 'function') return
    gl.createProgram = () => {
      this.buildStarted = performance.now()
      return create.call(gl)
    }
  }

  private noteBuild(program: Program): void {
    const ms = this.buildStarted ? performance.now() - this.buildStarted : 0
    this.buildStarted = 0
    stalls.note('program', ms, this.why(program))
  }

  /** "Lantern (MeshStandardMaterial): point lights 2 to 3": who needs a new program, and what is new about it. */
  private why(program: Program): string {
    const why = program.cacheKey ? programChange(program.cacheKey, (this.watched ?? []).map((p) => p.cacheKey ?? '')) : ''
    return `${this.subject() ?? 'a shader'}${why ? `: ${why}` : ''}`
  }

  private adopt(program: Program): void {
    this.room--
    this.counted++
    // One more user than there are: three never throws it away (see the file comment).
    if (program.usedTimes !== undefined && (this.watched?.length ?? 0) < KEEP_PROGRAMS) program.usedTimes++
    if (!this.dry && !this.ahead) this.noteBuild(program)
    this.buildStarted = 0
    const real = program.getUniforms
    const fresh: Fresh = { uniforms: () => real.call(program), ready: false, seenMs: 0, settled: false }
    if (!this.busy) this.lookedAt = performance.now()
    this.busy = true
    const first = () => {
      if (this.dry || (this.wait && !this.usable(program, fresh))) throw NOT_READY
      const waited = this.holding !== null && !this.ahead && program.isReady?.() === false
      if (waited) this.waits++
      program.getUniforms = real
      this.fresh.delete(program)
      this.awaited.delete(program)
      this.standIns.delete(program)
      const t = performance.now()
      const uniforms = fresh.uniforms()
      const ms = performance.now() - t
      if (ms > FIRST_USE_MS) this.nextUseAt = t + ms + NEXT_USE_MS
      if (ms > 1 && !this.ahead) stalls.note('program', ms, waited ? this.why(program) : this.subject())
      return uniforms
    }
    program.getUniforms = first
    this.fresh.set(program, fresh)
  }

  /** Programs that are ready are used at once, all in one frame, whatever the driver still does (the first frame of a scene, before it is shown). */
  eager = false

  /** Whether drawing with a new program for the first time holds nothing up. */
  private usable(program: Program, fresh: Fresh): boolean {
    if (this.eager) return fresh.ready || program.isReady?.() !== false
    return this.quiet() && (fresh.settled || performance.now() >= this.nextUseAt) && (fresh.ready || program.isReady?.() !== false)
  }

  /** Whether the driver has caught up, or is one that always does (SLOW_MS). */
  private quiet(): boolean {
    const now = performance.now()
    this.look(now)
    return this.busy ? !this.slow && this.longest <= SLOW_MS : now >= this.quietAt
  }

  /** Sees which programs became ready. */
  private look(now: number): void {
    const passed = Math.min(LOOK_MOST_MS, now - this.lookedAt)
    if (!this.busy || passed < 2) return
    this.lookedAt = now
    let making = false
    for (const [program, fresh] of this.fresh) {
      if (fresh.ready) continue
      if (program.isReady?.() === false) {
        making = true
        fresh.seenMs += passed
        this.longest = Math.max(this.longest, fresh.seenMs)
      } else fresh.ready = true
    }
    if (making) return
    this.slow = this.longest > SLOW_MS
    if (this.slow) this.quietAt = now + Math.min(QUIET_MOST_MS, this.longest * QUIET_TIMES)
    this.busy = false
    this.longest = 0
  }

  /**
   * Runs `frame` without drawing anything: each draw asks for its program and stops there. Nothing
   * reaches the screen or any target. Stops asking after `most` new ones (`more` is set then: run it
   * again). Returns how many were new.
   */
  dryRun(frame: () => void, most = Infinity): number {
    this.room = most
    this.more = false
    this.watch()
    const programs = this.watched
    if (!programs || this.dry) return 0
    const renderer = this.renderer as unknown as { clear: () => void }
    const clear = renderer.clear
    const before = new Set(programs)
    // Programs in use already stop there too.
    const used = programs.filter((p) => !this.fresh.has(p)).map((program) => ({ program, real: program.getUniforms }))
    for (const u of used) u.program.getUniforms = () => { throw NOT_READY }
    renderer.clear = () => {}
    this.dry = true
    try {
      frame()
    } finally {
      this.dry = false
      renderer.clear = clear
      for (const u of used) u.program.getUniforms = u.real
    }
    return programs.reduce((n, p) => n + (before.has(p) ? 0 : 1), 0)
  }

  private counted = 0
  private onCount: ((ready: number, asked: number) => void) | null = null
  /** Tells how many of the programs asked for from now on are ready, while `whenReady` waits for them (null: no more). */
  count(onCount: ((ready: number, asked: number) => void) | null): void {
    this.counted = 0
    this.onCount = onCount
  }

  /** Whether the driver may still be at work on programs it called ready (SLOW_MS). */
  get behind(): boolean {
    return !this.quiet()
  }

  /**
   * Resolves once everything drawn so far has really been drawn: with it, a slow driver is done with the programs
   * it needed, and new ones need not wait for it. (A page asks without waiting; the graphics process may be held up.)
   */
  async drawn(timeoutMs: number): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!sync) return
    gl.flush()
    const end = performance.now() + timeoutMs
    let done = false
    while (!done && performance.now() < end && !gl.isContextLost()) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      done = gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED
    }
    gl.deleteSync(sync)
    if (!done || this.busy) return
    this.slow = false
    this.quietAt = -Infinity
  }

  /** Programs asked for that cannot be used yet without waiting. */
  get pending(): number {
    let n = 0
    for (const [p, f] of this.unsettled()) if (!f.ready && p.isReady?.() === false) n++
    return n
  }

  /**
   * Uses programs that became ready a first time, for up to `ms` (reading their uniforms takes a moment each, and
   * many at once a long one). Returns how many are still being made, at least 1 while the driver is not done with them.
   */
  settle(ms: number): number {
    const end = performance.now() + ms
    let making = 0
    this.ahead = true
    try {
      for (const [program, fresh] of this.unsettled()) {
        if (program.isReady?.() === false || performance.now() > end) making++
        else this.settleOne(fresh)
      }
    } finally {
      this.ahead = false
    }
    return making || (this.quiet() ? 0 : 1)
  }

  private settleOne(fresh: Fresh): void {
    fresh.settled = true
    fresh.uniforms()
  }

  /** New programs whose uniforms were not read yet. */
  private unsettled(): [Program, Fresh][] {
    this.watch()
    return [...this.fresh].filter(([, fresh]) => !fresh.settled)
  }

  /**
   * Resolves once every program asked for is ready, and used a first time (a little at a time), so that
   * the next frame starts at once; or after `timeoutMs`. Returns whether all were. `few`: once no more
   * than this many are left. `quiet`: also once the driver had time to finish (SLOW_MS); without, the caller
   * draws with them and waits for `drawn`, which knows instead of guessing but may hold up the page.
   */
  async whenReady(timeoutMs: number, stopped: () => boolean = () => false, { few = 0, quiet = true }: { few?: number; quiet?: boolean } = {}): Promise<boolean> {
    const end = performance.now() + timeoutMs
    let slice = performance.now()
    for (;;) {
      if (stopped()) return false
      const list = this.unsettled()
      if (!list.length && (few || !quiet || this.quiet())) return true
      let waiting = 0
      for (const [program, fresh] of list) {
        if (program.isReady?.() === false) {
          waiting++
          continue
        }
        this.settleOne(fresh)
        if (performance.now() - slice > SLICE_MS) break
      }
      this.onCount?.(this.counted - this.unsettled().length, this.counted)
      if (waiting && waiting <= few && waiting === this.unsettled().length) return true
      if ((waiting || !list.length) && performance.now() > end) return false
      await new Promise((resolve) => setTimeout(resolve, waiting || !list.length ? 10 : 0))
      slice = performance.now()
    }
  }
}

/** Sends the pictures `objects` use to the GPU, a little at a time, instead of all of them inside the first frame. */
export async function uploadTextures(renderer: WebGLRenderer, objects: readonly Object3D[], stopped: () => boolean = () => false): Promise<void> {
  const properties = (renderer as unknown as { properties?: { get(object: object): { uniforms?: Record<string, { value?: unknown } | undefined> } } }).properties
  if (!properties || typeof renderer.initTexture !== 'function') return
  const textures = new Set<Texture>()
  for (const o of objects) {
    const list = (o as Mesh).material as Material | Material[] | undefined
    for (const material of Array.isArray(list) ? list : list ? [list] : []) {
      for (const u of Object.values(properties.get(material).uniforms ?? {})) {
        const t = u?.value as (Texture & { isRenderTargetTexture?: boolean }) | null | undefined
        if (t?.isTexture && !t.isRenderTargetTexture && t.version > 0) textures.add(t)
      }
      for (const t of Object.values(material)) if ((t as Texture | null)?.isTexture && (t as Texture).version > 0) textures.add(t as Texture)
    }
  }
  let slice = performance.now()
  for (const texture of textures) {
    if (stopped()) return
    try {
      renderer.initTexture(texture)
    } catch {
      // Uploaded (and reported) on its first draw instead.
    }
    if (performance.now() - slice < SLICE_MS) continue
    await new Promise((resolve) => setTimeout(resolve, 0))
    slice = performance.now()
  }
}

/** Changes when what is drawn may need other programs: objects or lights came or went (the scan's signature), or a material changed. */
export function programSignature(scan: { signature: number; meshes: readonly Mesh[] }): number {
  let sig = scan.signature | 0
  for (const mesh of scan.meshes) {
    const list = mesh.material as Material | Material[]
    for (const m of Array.isArray(list) ? list : [list]) {
      // Three marks see-through two-sided materials changed on every draw (it draws their sides apart).
      const churns = m.transparent && m.side === DoubleSide && !m.forceSinglePass
      sig = (Math.imul(sig, 31) + m.id * 7 + (churns ? 0 : m.version) + (m.userData.loading === true ? 3 : 0)) | 0
    }
  }
  return sig
}

/**
 * Asks for the programs of `objects` as if they were drawn in `scene`, whether they are shown or not
 * (what is hidden now may show later). The renderer's target and the scene must be set up as for drawing.
 */
export function compileObjects(renderer: WebGLRenderer, objects: readonly Object3D[], camera: Camera, scene: Object3D): void {
  if (typeof renderer.compile !== 'function') return
  // `compile` only walks what it is given: a list does as well as a tree.
  const gate = ProgramGate.of(renderer)
  for (const o of objects) {
    const material = (o as Mesh).material as Material | Material[] | undefined
    for (const m of Array.isArray(material) ? material : material ? [material] : []) applyExtras(m)
  }
  const list = {
    traverse: (visit: (object: Object3D) => void) => objects.forEach((o) => !materialLoading((o as Mesh).material) && !gate.full() && visit(o)),
    traverseVisible: () => {},
  }
  renderer.compile(list as unknown as Object3D, camera, scene as never)
}
