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
 *     screen are never taken away.
 */
import { programChange, stalls } from '../perf/stalls'
import { BackSide, DoubleSide, type BufferGeometry, type Camera, type Material, type Mesh, type Object3D, type Texture, type WebGLRenderer } from 'three'

/** After this long something new is drawn even if the page has to wait for its shader. */
const HOLD_MS = 10_000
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
}

type Drawn = Object3D & { material?: Material | Material[]; __drawn?: boolean; __shadowed?: boolean; __heldSince?: number }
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
  private dry = false
  /** Programs a dry run may still ask for. */
  private room = 0
  /** The last dry run left some unasked. */
  more = false
  /** What is being drawn (for naming what held up a frame). */
  private object: Object3D | null = null
  private material: Material | null = null
  private wait = false
  /** Programs made and not used yet. */
  private readonly fresh = new Map<Program, () => unknown>()
  private watched: Program[] | null = null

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
      if ((shadow ? o.__shadowed : o.__drawn) || !(own || shadow)) return draw(camera, scene, geometry, material, object, group)
      const now = performance.now()
      const late = o.__heldSince !== undefined && now - o.__heldSince > HOLD_MS
      this.wait = !late
      const done = (late || !materialLoading(o.material)) && this.attempt(draw, camera, scene, geometry, material, object, group)
      this.wait = false
      if (!done) {
        o.__heldSince ??= now
        this.held++
      } else if (shadow) o.__shadowed = true
      // A see-through two-sided thing is drawn twice, its back first: shown once both were.
      else if (!(material.transparent && material.side === BackSide)) o.__drawn = true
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
    const why = program.cacheKey ? programChange(program.cacheKey, (this.watched ?? []).map((p) => p.cacheKey ?? '')) : ''
    stalls.note('program', ms, `${this.subject() ?? 'a shader'}${why ? `: ${why}` : ''}`)
  }

  private adopt(program: Program): void {
    this.room--
    if (!this.dry) this.noteBuild(program)
    const real = program.getUniforms
    const first = () => {
      if (this.dry || (this.wait && program.isReady?.() === false)) throw NOT_READY
      program.getUniforms = real
      this.fresh.delete(program)
      const t = performance.now()
      const uniforms = real.call(program)
      const ms = performance.now() - t
      if (ms > 1) stalls.note('program', ms, this.subject())
      return uniforms
    }
    program.getUniforms = first
    this.fresh.set(program, first)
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

  /** Programs asked for that cannot be used yet without waiting. */
  get pending(): number {
    let n = 0
    for (const p of this.unused()) if (p.isReady?.() === false) n++
    return n
  }

  private unused(): Program[] {
    this.watch()
    return (this.watched ?? []).filter((p) => this.fresh.has(p))
  }

  /**
   * Resolves once every program asked for is ready, and used a first time (a little at a time), so that
   * the next frame starts at once; or after `timeoutMs`. Returns whether all were. `few`: once no more
   * than this many are left.
   */
  async whenReady(timeoutMs: number, stopped: () => boolean = () => false, few = 0): Promise<boolean> {
    const end = performance.now() + timeoutMs
    let slice = performance.now()
    for (;;) {
      if (stopped()) return false
      const list = this.unused()
      if (!list.length) return true
      let waiting = 0
      for (const program of list) {
        if (program.isReady?.() === false) {
          waiting++
          continue
        }
        program.getUniforms()
        if (performance.now() - slice > SLICE_MS) break
      }
      if (waiting && waiting <= few && waiting === this.unused().length) return true
      if (waiting && performance.now() > end) return false
      await new Promise((resolve) => setTimeout(resolve, waiting ? 10 : 0))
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
  const list = {
    traverse: (visit: (object: Object3D) => void) => objects.forEach((o) => !materialLoading((o as Mesh).material) && !gate.full() && visit(o)),
    traverseVisible: () => {},
  }
  renderer.compile(list as unknown as Object3D, camera, scene as never)
}
