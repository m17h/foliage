/**
 * Screen filters (shared/filters/format.ts) on the GPU: drawn over the
 * finished picture, after the built-in look and anti-aliasing, by WorldLook
 * (so the editor viewport and the game draw them the same way, 3D and 2D).
 *
 * The picture is first drawn as always (to the screen or the frame's target,
 * its depth too, so the editor's helpers drawn after stay hidden behind
 * objects); its pixels are copied to a texture, and each enabled filter in
 * order reads the previous result and writes the next, the last one back
 * where the picture was. Colors stay display (sRGB) values all the way.
 *
 * Every filter is compiled first on its own (the GL compiler's log, in the
 * author's line numbers): one that does not compile is skipped and reported
 * once, never drawn black.
 */
import {
  BufferAttribute,
  BufferGeometry,
  FramebufferTexture,
  GLSL3,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RawShaderMaterial,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { copyPictureTo } from '../copy-picture'
import {
  describeCompileErrors,
  filterFragmentSource,
  FILTER_VERTEX,
  hexToUnitRgb,
  parseCompileLog,
  sortFilters,
  usesTime,
  type FilterDoc,
  type FilterUniform,
} from '@shared/filters/format'

export interface ScreenFilterSpec {
  id: string
  doc: FilterDoc
}

interface Entry {
  id: string
  doc: FilterDoc
  /** Fragment and uniform declarations: what the material was compiled from. */
  key: string
  material: RawShaderMaterial | null
  error: string | null
}

export interface FilterStatus {
  id: string
  enabled: boolean
  /** Compile errors (with the fragment's line numbers), or null when it compiles. */
  error: string | null
}

/** Compiles a filter's fragment shader on its own; the errors in the author's line numbers, or null. */
export function checkFilterCompiles(gl: WebGLRenderingContext | WebGL2RenderingContext, id: string, doc: Pick<FilterDoc, 'fragment' | 'uniforms'>): string | null {
  const shader = gl.createShader(gl.FRAGMENT_SHADER)
  if (!shader) return null
  try {
    gl.shaderSource(shader, `#version 300 es\n${filterFragmentSource(doc)}`)
    gl.compileShader(shader)
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) || gl.isContextLost()) return null
    const errors = parseCompileLog(gl.getShaderInfoLog(shader) ?? '', doc.fragment)
    return describeCompileErrors(id, errors.length ? errors : [{ line: null, message: 'unknown compile error' }], doc.fragment)
  } finally {
    gl.deleteShader(shader)
  }
}

function compileKey(doc: FilterDoc): string {
  return `${doc.fragment}\u0000${Object.entries(doc.uniforms).map(([n, u]) => `${n}:${u.type}`).join(',')}`
}

function uniformValue(u: Pick<FilterUniform, 'type'>, value: unknown): unknown {
  if (u.type === 'color') return new Vector3(...hexToUnitRgb(typeof value === 'string' ? value : '#000000'))
  if (u.type === 'switch') return value === true
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export class ScreenFilters {
  private entries = new Map<string, Entry>()
  private drawn: Entry[] = []
  private source: FramebufferTexture | null = null
  private ping: WebGLRenderTarget | null = null
  private pong: WebGLRenderTarget | null = null
  private width = 0
  private height = 0
  private readonly quad: Mesh
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  /** Seconds for filters that read `time` (the game's clock; the editor's still view keeps 0). */
  time = 0
  /** A filter did not compile (reported once per version of it). */
  onError: ((id: string, message: string) => void) | null = null

  constructor(private readonly renderer: WebGLRenderer) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.quad = new Mesh(geometry)
    this.quad.frustumCulled = false
  }

  /** Replaces the filters (the project's files and game code's). Unchanged ones keep their compiled program. */
  set(specs: readonly ScreenFilterSpec[]): void {
    const next = new Map<string, Entry>()
    for (const spec of specs) {
      const key = compileKey(spec.doc)
      const old = this.entries.get(spec.id)
      if (old && old.key === key) {
        old.doc = spec.doc
        this.writeUniforms(old)
        next.set(spec.id, old)
        continue
      }
      old?.material?.dispose()
      const entry: Entry = { id: spec.id, doc: spec.doc, key, material: null, error: null }
      this.build(entry)
      next.set(spec.id, entry)
    }
    for (const [id, old] of this.entries) if (!next.has(id)) old.material?.dispose()
    this.entries = next
    this.reorder()
  }

  /** One uniform, live (a slider, game code). False when there is no such filter or uniform. */
  setUniform(id: string, name: string, value: unknown): boolean {
    const entry = this.entries.get(id)
    const u = entry?.doc.uniforms[name]
    if (!entry || !u) return false
    entry.doc = { ...entry.doc, uniforms: { ...entry.doc.uniforms, [name]: { ...u, value: value as FilterUniform['value'] } } }
    const slot = entry.material?.uniforms[name]
    if (slot) slot.value = uniformValue(u, value)
    return true
  }

  /** Turns a filter on or off, live. */
  setEnabled(id: string, enabled: boolean): boolean {
    const entry = this.entries.get(id)
    if (!entry) return false
    if (entry.doc.enabled !== enabled) {
      entry.doc = { ...entry.doc, enabled }
      this.reorder()
    }
    return true
  }

  doc(id: string): FilterDoc | null {
    return this.entries.get(id)?.doc ?? null
  }

  status(): FilterStatus[] {
    return sortFilters([...this.entries.values()]).map((e) => ({ id: e.id, enabled: e.doc.enabled, error: e.error }))
  }

  /** Some filter is drawn this frame. */
  get active(): boolean {
    return this.drawn.length > 0
  }

  /** A drawn filter changes by itself over time (reads `time`). */
  get animated(): boolean {
    return this.drawn.some((e) => usesTime(e.doc.fragment))
  }

  private reorder(): void {
    this.drawn = sortFilters([...this.entries.values()]).filter((e) => e.doc.enabled && e.material)
  }

  private build(entry: Entry): void {
    const gl = this.renderer.getContext()
    const error = checkFilterCompiles(gl, entry.id, entry.doc)
    if (error) {
      entry.error = error
      this.onError?.(entry.id, error)
      return
    }
    const uniforms: RawShaderMaterial['uniforms'] = { tDiffuse: { value: null }, resolution: { value: new Vector2(1, 1) }, time: { value: 0 } }
    for (const [name, u] of Object.entries(entry.doc.uniforms)) uniforms[name] = { value: uniformValue(u, u.value) }
    entry.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: FILTER_VERTEX,
      fragmentShader: filterFragmentSource(entry.doc),
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      toneMapped: false,
    })
    entry.material.name = `Screen filter ${entry.id}`
  }

  private writeUniforms(entry: Entry): void {
    const material = entry.material
    if (!material) return
    for (const [name, u] of Object.entries(entry.doc.uniforms)) {
      const slot = material.uniforms[name]
      if (slot) slot.value = uniformValue(u, u.value)
    }
  }

  private ensure(width: number, height: number): void {
    if (this.source && width === this.width && height === this.height) return
    this.disposeTargets()
    this.width = width
    this.height = height
    this.source = new FramebufferTexture(width, height)
    this.source.minFilter = LinearFilter
    this.source.magFilter = LinearFilter
    const make = () => new WebGLRenderTarget(width, height, { type: UnsignedByteType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: LinearFilter, magFilter: LinearFilter })
    this.ping = make()
    this.pong = make()
  }

  /**
   * Draws the filters over the picture in `output` (null: the screen), which
   * is bound and holds the finished frame. Depth is left as it is.
   */
  apply(output: WebGLRenderTarget | null): void {
    const list = this.drawn
    if (!list.length) return
    const renderer = this.renderer
    const size = output ? _size.set(output.width, output.height) : renderer.getDrawingBufferSize(_size)
    const width = Math.max(1, Math.floor(size.x))
    const height = Math.max(1, Math.floor(size.y))
    this.ensure(width, height)
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    try {
      renderer.setRenderTarget(output)
      copyPictureTo(renderer, this.source!)
      let input: Texture = this.source!
      for (let i = 0; i < list.length; i++) {
        const entry = list[i]!
        const material = entry.material!
        const last = i === list.length - 1
        const target = last ? output : i % 2 === 0 ? this.ping! : this.pong!
        material.uniforms.tDiffuse!.value = input
        ;(material.uniforms.resolution!.value as Vector2).set(width, height)
        material.uniforms.time!.value = this.time
        this.quad.material = material
        renderer.setRenderTarget(target)
        renderer.render(this.quad, this.camera)
        if (!last) input = target!.texture
      }
    } finally {
      renderer.autoClear = autoClear
    }
  }

  /** The GPU context came back: programs and targets are made again. */
  contextRestored(): void {
    this.disposeTargets()
    for (const entry of this.entries.values()) {
      entry.material?.dispose()
      entry.material = null
      entry.error = null
      this.build(entry)
    }
    this.reorder()
  }

  private disposeTargets(): void {
    this.source?.dispose()
    this.ping?.dispose()
    this.pong?.dispose()
    this.source = null
    this.ping = null
    this.pong = null
  }

  dispose(): void {
    this.disposeTargets()
    for (const entry of this.entries.values()) entry.material?.dispose()
    this.entries.clear()
    this.drawn = []
    this.quad.geometry.dispose()
  }
}

const _size = new Vector2()
