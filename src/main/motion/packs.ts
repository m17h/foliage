/**
 * Motion packs on this computer: big animation collections installed once
 * (in the app's user data, `motion-packs/<id>/`) and shared by every
 * project, never copied whole into one. See src/shared/motion/format.ts.
 *
 *   const store = new PackStore(dir, bundledDir)   // bundledDir: packs that come with the app (read-only)
 *   await store.install('C:/Downloads/Universal Animation Library[Standard].zip')
 *   store.list()                     // manifests, sizes, clip facts
 *   await store.read(id, file)       // bytes, for previews in the editor
 *   await useClip(store, project, { ref, model })   // copies one clip into the project
 *
 * Installing reads the pack's .glb files only through the engine's own glTF
 * reader (nothing in a pack runs), keeps the files that have animations, its
 * license text, and an index of clip facts for searching.
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import {
  chooseProjectLibrary,
  clipFacts,
  compactClip,
  GltfMotionSource,
  mapHumanoid,
  PACK_ID_PATTERN,
  PACK_INDEX,
  PACK_MANIFEST,
  PackManifestSchema,
  parsePackClipRef,
  parseSidecar,
  safePackFile,
  sidecarPathFor,
  sidecarText,
  summarize,
  withLibrary,
  writeMotionGlb,
  type MotionClip,
  type MotionPackInfo,
  type MotionSidecar,
  type PackIndex,
  type PackIndexClip,
  type PackManifest,
} from '../../shared/motion'
import { readZip } from './zip'

const MAX_PACK_BYTES = 2 * 1024 * 1024 * 1024
const LICENSE_FILE = /^(license|licence|copying|readme)[^/\\]*\.(txt|md)$|^(license|licence)$/i

/** Kebab-case id from a name ("Universal Animation Library[Standard]" -> "universal-animation-library-standard"). */
export function packIdFrom(name: string): string {
  const id = name
    .toLowerCase()
    .replace(/\.(zip)$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return PACK_ID_PATTERN.test(id) ? id : `pack-${createHash('sha1').update(name).digest('hex').slice(0, 8)}`
}

/** Reads the license statement of a pack's license text ("CC0 1.0 Universal"). */
export function licenseName(text: string): string {
  if (/CC0|Creative Commons Zero|publicdomain\/zero/i.test(text)) return 'CC0 1.0 Universal (public domain dedication)'
  if (/CC[- ]BY[- ]4\.0|creativecommons\.org\/licenses\/by\/4\.0/i.test(text)) return 'CC BY 4.0'
  if (/MIT License/i.test(text)) return 'MIT'
  return text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^[-=_*]+$/.test(l) && !/^license:?$/i.test(l))?.slice(0, 120) ?? ''
}

interface Candidate {
  name: string
  read(): Promise<Uint8Array>
  size: number
}

/** Index of clip facts for a pack's files. */
export function indexPack(files: { file: string; bytes: Uint8Array }[]): PackIndex {
  const clips: PackIndexClip[] = []
  let scheme = ''
  for (const { file, bytes } of files) {
    const source = GltfMotionSource.fromBytes(bytes)
    const map = mapHumanoid(source.rig)
    scheme ||= map.scheme
    const namesMarkLoops = source.clips.some((c) => /loop/i.test(c.name))
    for (const header of source.clips) {
      let facts
      try {
        facts = clipFacts(source.clip(header.index), source.rig, map.humanoid ? map : null)
      } catch {
        facts = clipFacts({ name: header.name, duration: header.duration, tracks: [] }, { nodes: [] }, null)
      }
      if (namesMarkLoops) facts.loops = /loop/i.test(header.name)
      if (/_rm\.(glb|gltf)$/i.test(file) && !facts.tags.includes('root-motion')) facts.tags.push('root-motion')
      facts.summary = summarize(facts)
      clips.push({ ...facts, file, index: header.index })
    }
  }
  return { version: 1, scheme, clips }
}

export class PackStore {
  private readonly sources = new Map<string, GltfMotionSource>()

  constructor(
    readonly dir: string,
    /** Packs that come with the app, same layout, never written (see scripts/make-motion-packs.mjs). */
    readonly bundledDir: string | null = null,
  ) {}

  private folder(id: string, root = this.dir): string {
    if (!PACK_ID_PATTERN.test(id)) throw new Error(`"${id}" is not a motion pack id.`)
    return join(root, id)
  }

  /** Where a pack is: installed by the user, else bundled with the app. */
  private async locate(id: string): Promise<{ folder: string; bundled: boolean }> {
    const own = this.folder(id)
    if (!this.bundledDir || (await stat(join(own, PACK_MANIFEST)).catch(() => null))) return { folder: own, bundled: false }
    const bundled = this.folder(id, this.bundledDir)
    return (await stat(join(bundled, PACK_MANIFEST)).catch(() => null)) ? { folder: bundled, bundled: true } : { folder: own, bundled: false }
  }

  /** Installed packs, with their clip index. */
  async list(): Promise<MotionPackInfo[]> {
    const names = new Set<string>()
    for (const root of [this.dir, this.bundledDir]) {
      if (!root) continue
      for (const name of await readdir(root).catch(() => [] as string[])) names.add(name)
    }
    const out: MotionPackInfo[] = []
    for (const id of [...names].sort()) {
      if (!PACK_ID_PATTERN.test(id)) continue
      const info = await this.info(id).catch(() => null)
      if (info) out.push(info)
    }
    return out
  }

  async info(id: string): Promise<MotionPackInfo | null> {
    const { folder, bundled } = await this.locate(id)
    let manifest: PackManifest
    try {
      manifest = PackManifestSchema.parse(JSON.parse(await readFile(join(folder, PACK_MANIFEST), 'utf8')))
    } catch {
      return null
    }
    if (manifest.id !== id) return null
    let bytes = 0
    for (const file of manifest.files) bytes += await stat(join(folder, file)).then((s) => s.size, () => 0)
    let index: PackIndex | null = null
    try {
      index = JSON.parse(await readFile(join(folder, PACK_INDEX), 'utf8')) as PackIndex
    } catch {
      index = null
    }
    return { manifest, bytes, clips: index?.clips.length ?? 0, index, ...(bundled ? { bundled } : {}) }
  }

  /** Bytes of one file of a pack. */
  async read(id: string, file: string): Promise<Uint8Array> {
    if (!safePackFile(file)) throw new Error(`"${file}" is not a file of a motion pack.`)
    const info = await this.info(id)
    if (!info) throw new Error(`The motion pack "${id}" is not installed.`)
    if (!info.manifest.files.includes(file)) throw new Error(`The motion pack "${id}" has no file "${file}".`)
    const data = await readFile(join((await this.locate(id)).folder, file))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }

  /** A pack file opened for reading clips (cached). */
  async source(id: string, file: string): Promise<GltfMotionSource> {
    const key = `${id}/${file}`
    let source = this.sources.get(key)
    if (!source) {
      source = GltfMotionSource.fromBytes(await this.read(id, file))
      this.sources.set(key, source)
    }
    return source
  }

  /**
   * Installs a pack from a folder or a .zip. Keeps the .glb / .gltf files with
   * animations (embedded data only) and the license text. Installing the same
   * pack again returns the installed one.
   */
  async install(path: string, options: { id?: string; name?: string; author?: string; authorUrl?: string; homepage?: string } = {}): Promise<MotionPackInfo> {
    const st = await stat(path).catch(() => null)
    if (!st) throw new Error(`"${path}" does not exist.`)
    const candidates: Candidate[] = []
    const licenses: { name: string; text: string }[] = []
    const label = basename(path).replace(/\.zip$/i, '')
    if (st.isDirectory()) {
      const walk = async (dir: string, depth: number) => {
        if (depth > 6) return
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name)
          if (entry.isDirectory()) await walk(full, depth + 1)
          else if (/\.(glb|gltf)$/i.test(entry.name)) {
            const size = (await stat(full)).size
            candidates.push({ name: entry.name, size, read: async () => new Uint8Array(await readFile(full)) })
          } else if (LICENSE_FILE.test(entry.name) && licenses.length < 4) licenses.push({ name: entry.name, text: (await readFile(full, 'utf8')).slice(0, 20000) })
        }
      }
      await walk(path, 0)
    } else if (/\.zip$/i.test(path)) {
      if (st.size > MAX_PACK_BYTES) throw new Error('The archive is too large (over 2 GB).')
      const entries = readZip(new Uint8Array(await readFile(path)))
      for (const entry of entries) {
        const name = entry.name.split(/[\\/]/).pop() ?? ''
        if (/\.(glb|gltf)$/i.test(name)) candidates.push({ name, size: entry.size, read: async () => entry.read() })
        else if (LICENSE_FILE.test(name) && licenses.length < 4) licenses.push({ name, text: new TextDecoder().decode(entry.read()).slice(0, 20000) })
      }
    } else throw new Error('Choose a folder or a .zip file with .glb animation files.')

    const kept: { file: string; bytes: Uint8Array }[] = []
    const used = new Set<string>()
    let total = 0
    for (const c of candidates.sort((a, b) => a.name.localeCompare(b.name))) {
      const bytes = await c.read()
      let source: GltfMotionSource
      try {
        source = GltfMotionSource.fromBytes(bytes)
      } catch {
        continue
      }
      if (!source.clips.length || source.unsupported || source.externalBuffers.length) continue
      let file = c.name.replace(/[^A-Za-z0-9._ ()[\]-]+/g, '_').replace(/^\.+/, '')
      for (let n = 2; used.has(file.toLowerCase()); n++) file = `${basename(c.name, extname(c.name))} ${n}${extname(c.name)}`
      if (!safePackFile(file)) continue
      used.add(file.toLowerCase())
      total += bytes.byteLength
      if (total > MAX_PACK_BYTES) throw new Error('The pack is too large (over 2 GB of animation files).')
      kept.push({ file, bytes })
    }
    if (!kept.length) throw new Error('No .glb or .gltf files with animations were found there. Packs usually include a "glTF" or "Godot" folder; FBX files are not read.')

    const license = licenses.find((l) => /licen[cs]e/i.test(l.name)) ?? licenses[0]
    const id = options.id ?? packIdFrom(label)
    const existing = await this.info(id)
    if (existing?.bundled && existing.manifest.files.length === kept.length && kept.every((k) => existing.manifest.files.includes(k.file))) return existing
    if (existing && existing.manifest.files.length === kept.length && kept.every((k) => existing.manifest.files.includes(k.file))) return existing
    let finalId = id
    for (let n = 2; await this.info(finalId); n++) finalId = `${id.slice(0, 60)}-${n}`
    const manifest: PackManifest = PackManifestSchema.parse({
      id: finalId,
      name: options.name ?? label,
      author: options.author ?? '',
      authorUrl: options.authorUrl ?? '',
      license: license ? licenseName(license.text) : '',
      licenseSource: license ? `${license.name} (inside the pack)` : '',
      homepage: options.homepage ?? '',
      version: '',
      files: kept.map((k) => k.file),
      description: '',
    })
    const index = indexPack(kept)
    // Write into a temp folder, then move into place in one step.
    await mkdir(this.dir, { recursive: true })
    const temp = join(this.dir, `.install-${createHash('sha1').update(`${finalId}${Date.now()}`).digest('hex').slice(0, 10)}`)
    await mkdir(temp, { recursive: true })
    try {
      for (const k of kept) await writeFile(join(temp, k.file), k.bytes, { flag: 'wx' })
      if (license) await writeFile(join(temp, 'LICENSE.txt'), license.text, { flag: 'wx' })
      await writeFile(join(temp, PACK_INDEX), JSON.stringify(index), { flag: 'wx' })
      await writeFile(join(temp, PACK_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
      await rename(temp, this.folder(finalId))
    } catch (error) {
      await rm(temp, { recursive: true, force: true })
      throw error
    }
    return (await this.info(finalId))!
  }

  /** Removes an installed pack (projects keep the clips they copied). */
  async remove(id: string): Promise<void> {
    const folder = this.folder(id)
    const info = await this.info(id)
    if (!info) throw new Error(`The motion pack "${id}" is not installed.`)
    if (info.bundled) throw new Error(`"${info.manifest.name}" comes with the app and can't be removed.`)
    for (const key of this.sources.keys()) if (key.startsWith(`${id}/`)) this.sources.delete(key)
    await rm(folder, { recursive: true, force: true })
  }
}

// --- copying clips into a project -----------------------------------------------------------

/** What `useClip` needs of the open project. */
export interface ProjectFiles {
  /** Bytes of a project file, or null when missing. */
  read(path: string): Promise<Uint8Array | null>
  /** Writes a project file (atomically). */
  write(path: string, data: Uint8Array | string): Promise<void>
}

export interface UseClipResult {
  /** Project library file the clip is in. */
  library: string
  clip: string
  /** False when the project already had it. */
  added: boolean
  /** Clips in the project library now. */
  clips: number
  bytes: number
  /** Sidecar written (or already listing the library), when a model was given. */
  sidecar: string | null
}

/** Pack id stored in a project library file (its `asset.extras.foliagePack`; `agePack` in files written before the rename to Foliage), or null. */
function packOf(bytes: Uint8Array): string | null {
  try {
    const source = GltfMotionSource.fromBytes(bytes)
    const pack = source.json.asset?.extras?.foliagePack ?? source.json.asset?.extras?.agePack
    return typeof pack === 'string' ? pack : null
  } catch {
    return null
  }
}

function sameRig(a: GltfMotionSource, b: GltfMotionSource): boolean {
  const names = (s: GltfMotionSource) => s.rig.nodes.map((n) => n.name).join('|')
  return names(a) === names(b)
}

/**
 * Copies one clip of an installed pack into the project's library file for
 * that pack (`assets/motion/<id>.glb`, created or extended; another file
 * with that name is never replaced) and, with `model`, lists that library in
 * the model's sidecar. Only clips that are used end up in the project.
 */
export async function useClip(store: PackStore, project: ProjectFiles, request: { ref: string; model?: string | null }): Promise<UseClipResult> {
  const ref = parsePackClipRef(request.ref)
  if (!ref) throw new Error(`"${request.ref}" is not a motion pack clip (expected pack:<id>/<file>#<clip>).`)
  const source = await store.source(ref.id, ref.file)
  const header = source.find(ref.clip)
  if (!header) throw new Error(`The motion pack "${ref.id}" has no clip "${ref.clip}" in ${ref.file}.`)
  const states = new Map<string, { state: 'missing' | 'same-pack' | 'other'; bytes: Uint8Array | null }>()
  const candidates: string[] = []
  for (let n = 1; n < 100; n++) {
    const path = n === 1 ? `assets/motion/${ref.id}.glb` : `assets/motion/${ref.id} ${n}.glb`
    candidates.push(path)
    const bytes = await project.read(path)
    let state: 'missing' | 'same-pack' | 'other' = !bytes ? 'missing' : packOf(bytes) === ref.id ? 'same-pack' : 'other'
    // Same pack but another skeleton (a different file of the pack): keep looking.
    if (state === 'same-pack' && !sameRig(GltfMotionSource.fromBytes(bytes!), source)) state = 'other'
    states.set(path, { state, bytes })
    if (state !== 'other') break
  }
  const library = chooseProjectLibrary(ref.id, (path) => states.get(path)?.state ?? 'missing')
  const existing = states.get(library)?.bytes ?? null
  const clips: MotionClip[] = []
  let added = true
  if (existing) {
    const current = GltfMotionSource.fromBytes(existing)
    for (const c of current.clips) clips.push(current.clip(c.index))
    if (current.find(header.name)) added = false
  }
  let bytes = existing?.byteLength ?? 0
  if (added) {
    clips.push(compactClip(source.clip(header.index), source.rig))
    const out = writeMotionGlb({
      rig: source.rig,
      clips,
      extras: { foliagePack: ref.id, foliagePackFile: ref.file },
    })
    await project.write(library, out)
    bytes = out.byteLength
  }
  let sidecarPath: string | null = null
  if (request.model) {
    sidecarPath = sidecarPathFor(request.model)
    const text = await project.read(sidecarPath)
    let sidecar: MotionSidecar = { libraries: [], map: {}, retarget: {} }
    if (text) {
      const parsed = parseSidecar(new TextDecoder().decode(text))
      if (!parsed.ok) throw new Error(`The clip was copied to ${library}, but "${sidecarPath}" can't be updated: ${parsed.error}. Fix it, or add "${library}" to its "libraries" list.`)
      sidecar = parsed.sidecar
    }
    const next = withLibrary(sidecar, library)
    if (next !== sidecar || !text) await project.write(sidecarPath, sidecarText(next))
  }
  return { library, clip: header.name, added, clips: clips.length, bytes, sidecar: sidecarPath }
}
