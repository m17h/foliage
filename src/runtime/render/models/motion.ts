/**
 * Shared animation libraries for models (see @shared/motion for the files
 * and the math).
 *
 * A model uses the clips of other files listed in its sidecar
 * (`hero.glb` -> `hero.motion.json`, `{ "libraries": [...] }`). Libraries
 * are read once and shared by every model that lists them
 * (`MotionLibraries`); only their skeleton and clip list are read up front.
 * A clip is decoded and retargeted onto a model's skeleton the first time
 * that model plays, previews or bakes it, then cached on the model
 * (`ModelMotion`). The model's own clips win over library clips of the same
 * name; earlier libraries win over later ones.
 */
import { AnimationClip, InterpolateDiscrete, QuaternionKeyframeTrack, VectorKeyframeTrack, type KeyframeTrack, type Object3D } from 'three'
import {
  clipFacts,
  GltfMotionSource,
  mapHumanoid,
  parseSidecar,
  planRetarget,
  retargetClip,
  sanitizeNodeName,
  summarize,
  type ClipFacts,
  type HumanoidMapping,
  type MotionClip,
  type MotionSidecar,
  type RetargetPlan,
  type RetargetReport,
  type Rig,
  type RigNode,
} from '@shared/motion'
import type { ClipInfo } from './animation'

/** Reads a project file (or `pack:` reference); null when it does not exist. Rejects on other errors. */
export type MotionReader = (path: string) => Promise<Uint8Array | null>

/** One library file as loaded: its skeleton and clip list, clips decoded on demand. */
export class MotionLibrary {
  /** Files it was read from (the library, its .bin, its sidecar): a change reloads it. */
  readonly files = new Set<string>()
  private readonly decoded = new Map<number, MotionClip>()
  private _mapping: HumanoidMapping | null = null
  private _facts: ClipFacts[] | null = null

  constructor(
    readonly path: string,
    readonly source: GltfMotionSource | null,
    /** Why it can't be used, in plain words (missing, broken, compressed), or null. */
    readonly error: string | null,
    /** The library's own sidecar (bone map for its skeleton), when it has one. */
    readonly sidecar: MotionSidecar | null,
  ) {
    this.files.add(path)
  }

  get clips(): readonly { name: string; duration: number; index: number }[] {
    return this.source?.clips ?? []
  }

  /** The library skeleton mapped onto the engine's humanoid slots. */
  get mapping(): HumanoidMapping {
    this._mapping ??= mapHumanoid(this.source?.rig ?? { nodes: [] }, this.sidecar?.map ?? {})
    return this._mapping
  }

  /** One clip as plain tracks (decoded once). Throws a plain message when it can't be read. */
  clip(index: number): MotionClip {
    let clip = this.decoded.get(index)
    if (!clip) {
      if (!this.source) throw new Error(this.error ?? `"${this.path}" is not loaded`)
      clip = this.source.clip(index)
      this.decoded.set(index, clip)
    }
    return clip
  }

  /** Facts of every clip (category, direction, loops, stride...). Computed once, on first use. */
  facts(): ClipFacts[] {
    if (this._facts) return this._facts
    const mapping = this.mapping
    const namesMarkLoops = this.clips.some((c) => /loop/i.test(c.name))
    this._facts = this.clips.map((c) => {
      try {
        const f = clipFacts(this.clip(c.index), this.source!.rig, mapping.humanoid ? mapping : null)
        if (namesMarkLoops && f.loops !== /loop/i.test(c.name)) {
          f.loops = !f.loops
          f.summary = summarize(f)
        }
        return f
      } catch {
        return clipFacts({ name: c.name, duration: c.duration, tracks: [] }, { nodes: [] }, null)
      }
    })
    return this._facts
  }
}

/** Libraries shared by every model of one model cache. */
export class MotionLibraries {
  private readonly cache = new Map<string, Promise<MotionLibrary>>()
  private readonly loaded = new Map<string, MotionLibrary>()

  constructor(private readonly read: MotionReader) {}

  /** A library by project path (or `pack:` reference); loads it once. Never rejects. */
  get(path: string): Promise<MotionLibrary> {
    let entry = this.cache.get(path)
    if (!entry) {
      entry = this.load(path).then((lib) => {
        this.loaded.set(path, lib)
        return lib
      })
      this.cache.set(path, entry)
    }
    return entry
  }

  /** A library that finished loading, or null. */
  peek(path: string): MotionLibrary | null {
    return this.loaded.get(path) ?? null
  }

  /** Forgets libraries read from `path` (they load again when next used). Returns true when one was dropped. */
  invalidate(path: string): boolean {
    let dropped = false
    for (const [key, lib] of this.loaded) {
      if (lib.files.has(path)) {
        this.loaded.delete(key)
        this.cache.delete(key)
        dropped = true
      }
    }
    if (this.cache.has(path) && !this.loaded.has(path)) {
      this.cache.delete(path)
      dropped = true
    }
    return dropped
  }

  clear(): void {
    this.cache.clear()
    this.loaded.clear()
  }

  private async load(path: string): Promise<MotionLibrary> {
    const name = path.startsWith('pack:') ? path.slice(5) : path
    if (!/\.(glb|gltf)$/i.test(path)) return new MotionLibrary(path, null, `"${name}" is not a glTF file (.glb or .gltf)`, null)
    let bytes: Uint8Array | null
    try {
      bytes = await this.read(path)
    } catch (error) {
      return new MotionLibrary(path, null, `"${name}" could not be read (${error instanceof Error ? error.message : String(error)})`, null)
    }
    if (!bytes) return new MotionLibrary(path, null, `"${name}" is missing`, null)
    let source: GltfMotionSource
    try {
      source = GltfMotionSource.fromBytes(bytes)
    } catch (error) {
      return new MotionLibrary(path, null, `"${name}" can't be read: ${error instanceof Error ? error.message : String(error)}`, null)
    }
    const files: string[] = []
    for (const { index, uri } of source.externalBuffers) {
      const folder = path.slice(0, path.lastIndexOf('/') + 1)
      const file = folder + decodeURIComponent(uri)
      files.push(file)
      const data = await this.read(file).catch(() => null)
      if (!data) return new MotionLibrary(path, null, `"${name}" needs "${file}", which is missing`, null)
      source.setBuffer(index, data)
    }
    let sidecar: MotionSidecar | null = null
    const sidecarPath = path.replace(/\.(glb|gltf)$/i, '.motion.json')
    if (!path.startsWith('pack:')) {
      files.push(sidecarPath)
      const text = await this.read(sidecarPath).catch(() => null)
      if (text) {
        const parsed = parseSidecar(new TextDecoder().decode(text))
        if (parsed.ok) sidecar = parsed.sidecar
      }
    }
    const error = source.clips.length === 0 ? `"${name}" has no animations` : source.unsupported ? `"${name}" can't be used: ${source.unsupported}` : null
    const lib = new MotionLibrary(path, error && source.clips.length === 0 ? null : source, error, sidecar)
    for (const f of files) lib.files.add(f)
    return lib
  }
}

// --- per model ----------------------------------------------------------------------------

export interface MotionClipInfo extends ClipInfo {
  /** Library the clip comes from (project path or `pack:` reference). */
  source: string
}

/** The skeleton of a loaded model as plain data (model space = the template's scene). */
export function rigFromObject(root: Object3D): Rig {
  const nodes: RigNode[] = []
  const index = new Map<Object3D, number>()
  const visit = (object: Object3D, parent: number) => {
    index.set(object, nodes.length)
    nodes.push({
      name: object.name,
      parent,
      t: [object.position.x, object.position.y, object.position.z],
      r: [object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w],
      s: [object.scale.x, object.scale.y, object.scale.z],
      bone: (object as { isBone?: boolean }).isBone === true,
    })
    const self = nodes.length - 1
    for (const child of object.children) visit(child, self)
  }
  for (const child of root.children) visit(child, -1)
  // Models without skins: animated nodes count as bones only by name; keep every named node.
  if (!nodes.some((n) => n.bone)) for (const n of nodes) n.bone = !!n.name
  return { nodes }
}

/** A plain clip as a three.js AnimationClip. */
export function toAnimationClip(clip: MotionClip): AnimationClip {
  const tracks: KeyframeTrack[] = clip.tracks.map((t) => {
    const name = `${t.node}.${t.path}`
    const track = t.path === 'quaternion' ? new QuaternionKeyframeTrack(name, t.times, t.values) : new VectorKeyframeTrack(name, t.times, t.values)
    if (t.step) track.setInterpolation(InterpolateDiscrete)
    return track
  })
  return new AnimationClip(clip.name, clip.duration, tracks)
}

/** Previews of libraries not attached to a model (installed packs in the editor), by reference. */
const previewLibraries = new Map<string, MotionLibrary>()

/** Makes a loaded library's clips playable by reference (`<library>#<clip>`) on any model, for previews. */
export function registerPreviewLibrary(library: MotionLibrary): void {
  previewLibraries.set(library.path, library)
}

/** `pack:id/file.glb#Walk` -> library and clip name, or null. */
function splitRef(name: string): { library: string; clip: string } | null {
  const hash = name.lastIndexOf('#')
  if (hash <= 0) return null
  return { library: name.slice(0, hash), clip: name.slice(hash + 1) }
}

/**
 * The libraries of one model and their clips on its skeleton. Clips are
 * retargeted on first use and cached.
 */
export class ModelMotion {
  readonly clipInfo: readonly MotionClipInfo[]
  private readonly plans = new Map<MotionLibrary, RetargetPlan>()
  private readonly built = new Map<string, AnimationClip | null>()
  private readonly byName = new Map<string, { library: MotionLibrary; index: number }>()
  private _rig: Rig | null = null
  private _mapping: HumanoidMapping | null = null

  constructor(
    private readonly scene: Object3D,
    /** The sidecar's settings (null without one). */
    readonly sidecar: MotionSidecar | null,
    readonly libraries: readonly MotionLibrary[],
    /** Plain messages: a missing library, a broken sidecar. */
    readonly problems: readonly string[],
    ownNames: ReadonlySet<string>,
  ) {
    const info: MotionClipInfo[] = []
    const seen = new Set([...ownNames].map((n) => n.toLowerCase()))
    for (const library of libraries) {
      for (const clip of library.clips) {
        const key = clip.name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        info.push({ name: clip.name, duration: clip.duration, source: library.path })
        this.byName.set(key, { library, index: clip.index })
      }
    }
    this.clipInfo = info
  }

  /** The model's skeleton as plain data. */
  get rig(): Rig {
    this._rig ??= rigFromObject(this.scene)
    return this._rig
  }

  /** The model's bones on the humanoid slots (sidecar `map` overrides applied). */
  get mapping(): HumanoidMapping {
    this._mapping ??= mapHumanoid(this.rig, this.sidecar?.map ?? {})
    return this._mapping
  }

  /** How a library's clips land on this model. */
  plan(library: MotionLibrary): RetargetPlan | null {
    if (!library.source) return null
    let plan = this.plans.get(library)
    if (!plan) {
      plan = planRetarget(library.source.rig, this.rig, { ...(this.sidecar?.retarget ?? {}), sourceMap: library.mapping, targetMap: this.mapping })
      this.plans.set(library, plan)
    }
    return plan
  }

  /** Retargeting report for a library (the first one by default), or null without libraries. */
  report(library: MotionLibrary | undefined = this.libraries.find((l) => l.source)): RetargetReport | null {
    return library ? (this.plan(library)?.report ?? null) : null
  }

  /** Which library a clip name comes from. */
  sourceOf(name: string): MotionLibrary | null {
    return this.byName.get(name.toLowerCase())?.library ?? this.byName.get(sanitizeNodeName(name).toLowerCase())?.library ?? null
  }

  /**
   * A library clip on this model by name, or by reference to a preview
   * library (`pack:id/file.glb#Walk`). Null when there is none or it can't be read.
   */
  clip(name: string): AnimationClip | null {
    const cached = this.built.get(name)
    if (cached !== undefined) return cached
    let library: MotionLibrary | null = null
    let index = -1
    const entry = this.byName.get(name.toLowerCase())
    if (entry) {
      library = entry.library
      index = entry.index
    } else {
      const ref = splitRef(name)
      const preview = ref ? (previewLibraries.get(ref.library) ?? this.libraries.find((l) => l.path === ref.library) ?? null) : null
      const header = preview && ref ? preview.source?.find(ref.clip) : null
      if (preview && header) {
        library = preview
        index = header.index
      }
    }
    let clip: AnimationClip | null = null
    if (library && index >= 0) {
      const plan = this.plan(library)
      try {
        if (plan) {
          const motion = retargetClip(plan, library.clip(index))
          clip = toAnimationClip(entry ? motion : { ...motion, name })
        }
      } catch {
        clip = null
      }
    }
    this.built.set(name, clip)
    return clip
  }
}
