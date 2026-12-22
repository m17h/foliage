/**
 * Advisory checks for the actual web build. Inspect the same bounded corpus
 * used by the export planner, never execute scripts, follow a path on disk or
 * request a URL. Only look at fields the runtime interprets as file names.
 */
import { posix } from 'node:path'
import { checkCode } from '../project/script-references'
import { effectFileRefs } from '@shared/effects/package'
import { TEXTURE_SLOTS, type MaterialFields } from '@shared/material'
import { readRig, rigSources, sourcePath } from '@shared/rig/format'
import type { SceneDoc } from '@shared/scene'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import type { TerrainDoc } from '@shared/terrain/format'
import type { TilemapDoc } from '@shared/tilemap/format'
import { sheetsOf, tilesetImagePath } from '@shared/tilemap/imported'
import { actionList, readUiDoc, screenPath, walkNodes, type UiActions } from '@shared/ui-doc/format'
import type { CorpusInspector } from './collect'
import type { ProjectFile } from './plan'
import type { ZipSource } from './zip-writer'

const DOCUMENT = /\.(?:(scene|object|sprite|rig|effect|material|motion|sound|tilemap|tileset|terrain|ui)\.json|gltf)$|^sounds\/sounds\.json$/i
/** A behavior's setting that names a file, like a picture it shows (`game.url(params.picture)`). */
const SETTING_FILE = /^[^\s:]+\/[^\s:]*\.(?:png|jpe?g|webp|gif|svg|glb|gltf|wav|mp3|ogg|ttf|otf|woff2?|json|mp4|webm)$/i
const MAX_REFERENCES = 50_000
const MIB = 1024 * 1024
const label = (path: string) => path.length > 130 ? path.slice(0, 63) + '…' + path.slice(-63) : path

/**
 * Compare the complete site, including generated chunks and motion packs, to
 * https://itch.io/docs/creators/html5#zip-file-requirements. Advisory only.
 * Use decimal MB for a conservative warning where the host just says "MB".
 */
export function measureWebUpload(entries: readonly Pick<ZipSource, 'name' | 'size'>[]): { bytes: number; notes: string[] } {
  let count = 0
  let bytes = 0
  let longest = ''
  let length = 0
  let largest = ''
  let size = 0
  for (const entry of entries) {
    if (entry.name.endsWith('/')) continue
    count++
    bytes += entry.size
    if (entry.size > size) {
      largest = entry.name
      size = entry.size
    }
    const chars = Array.from(entry.name).length
    if (chars > length) {
      longest = entry.name
      length = chars
    }
  }
  const notes: string[] = []
  const mb = (n: number) => Math.ceil(n / 1_000_000) + ' MB'
  if (count > 1000) notes.push(`The web build has ${count} files. For itch.io, reduce it to 1,000 files or fewer.`)
  if (length > 240) notes.push(`For itch.io, shorten the longest web path to 240 characters or fewer. “${label(longest)}” has ${length}.`)
  if (bytes > 500_000_000) notes.push(`The web build takes ${mb(bytes)} unpacked. For itch.io, trim it to 500 MB or less.`)
  if (size > 200_000_000) notes.push(`For itch.io, reduce “${label(largest)}” from ${mb(size)} to 200 MB or less.`)
  return { bytes, notes }
}

type Add = (value: unknown, relative?: boolean) => void

function checkUi(raw: unknown, add: Add, dynamic: () => void): boolean {
  const parsed = readUiDoc(raw)
  if (!parsed.ok) return false
  function actions(value: UiActions | undefined) {
    for (const action of actionList(value)) {
      if (action.do === 'open' && !action.screen.startsWith('builtin:')) add(screenPath(action.screen))
      if (action.do === 'scene') add(action.path.endsWith('.scene.json') ? action.path : action.path + '.scene.json')
    }
  }
  add(parsed.doc.style?.fontFile)
  actions(parsed.doc.back)
  walkNodes(parsed.doc.nodes, (node) => {
    add(node.style?.fontFile)
    actions(node.action)
    for (const image of [node.image, node.icon]) {
      if (image?.includes('{')) dynamic()
      else if (image && (image === node.image || image.includes('.') || image.includes('/'))) add(image)
    }
  })
  return true
}

function checkDocument(kind: string, path: string, doc: Record<string, unknown>, add: Add, dynamic: () => void): boolean {
  switch (kind) {
    case 'scene':
    case 'object': {
      const { entities } = doc as Partial<SceneDoc>
      if (!Array.isArray(entities)) return false
      add((doc as Partial<SceneDoc>).environment?.sound?.music)
      for (const entity of entities) {
        const c = entity?.components
        if (!c) continue
        add(c.sprite?.image)
        for (const layer of c.sprite?.stack ?? []) add(layer?.image)
        add(c.model?.file)
        add(c.mesh?.material)
        add(c.terrain?.file)
        add(c.tilemap?.file)
        add(c.decal?.image)
        add(c.effect?.effect)
        add(c.effect?.sound)
        add(c.sound?.sound)
        add(c.surface?.paint?.file)
        for (const material of Object.values(c.surface?.materials ?? {})) add(material)
        add((c.copyOf as { file?: unknown } | undefined)?.file)
        for (const params of Object.values(c.behaviors ?? {})) {
          for (const value of Object.values(params ?? {})) if (typeof value === 'string' && SETTING_FILE.test(value)) add(value)
        }
      }
      break
    }
    case 'sprite':
      add(doc.image, true)
      add(doc.normalMap, true)
      break
    case 'gltf':
      for (const list of [doc.buffers, doc.images]) {
        if (!Array.isArray(list)) continue
        for (const entry of list) {
          // Match ModelAssets.manager, including percent-encoded spaces.
          let uri = entry?.uri
          if (typeof uri !== 'string' || /^(data|blob):/i.test(uri)) continue
          try { uri = decodeURIComponent(uri) } catch { /* The loader also uses the original URI. */ }
          add(uri, true)
        }
      }
      break
    case 'material': {
      for (const slot of Object.keys(TEXTURE_SLOTS)) add(doc[slot])
      for (const layer of (doc as MaterialFields).layers ?? []) add(layer?.material)
      break
    }
    case 'tilemap': {
      const map = doc as Partial<TilemapDoc>
      for (const sheet of sheetsOf(map.terrains ?? [], map.tiles ?? [])) add(sheet)
      break
    }
    case 'tileset':
      if (typeof doc.image !== 'string') return false
      add(tilesetImagePath(path, doc.image))
      break
    case 'terrain': {
      const terrain = doc as Partial<TerrainDoc>
      for (const layer of terrain.layers ?? []) if (layer?.material?.includes('.')) add(layer.material)
      for (const item of terrain.scatter ?? []) if (item?.source?.includes('.')) add(item.source)
      break
    }
    case 'effect':
      for (const ref of effectFileRefs(doc)) add(ref)
      break
    case 'motion':
      if (Array.isArray(doc.libraries)) for (const file of doc.libraries) add(file)
      break
    case 'sound':
      if (Array.isArray(doc.files)) for (const file of doc.files) add(file)
      break
    case 'sound book':
      for (const swap of Object.values((doc.swaps ?? {}) as Record<string, { to?: unknown } | null>)) add(swap?.to)
      break
    case 'rig': {
      const parsed = readRig(doc)
      if (!parsed.ok) return false
      for (const source of rigSources(parsed.rig)) add(sourcePath(source), true)
      for (const set of parsed.rig.use) add(set.file, true)
      break
    }
    case 'ui':
      return checkUi(doc, add, dynamic)
  }
  return true
}

export class WebChecks implements CorpusInspector {
  private readonly code: Set<string>
  private readonly refs = new Map<string, Set<string>>()
  private readonly unchecked = new Set<string>()
  private readonly dynamic = new Set<string>()
  private readonly external = new Set<string>()
  private count = 0

  constructor(codeFiles: readonly string[]) {
    this.code = new Set(codeFiles.filter((file) => /\.[cm]?[jt]sx?$/i.test(file)))
  }

  skip(path: string): void {
    if (this.code.has(path) || DOCUMENT.test(path)) this.unchecked.add(path)
  }

  visit(path: string, text: string): void {
    const match = DOCUMENT.exec(path)
    if (!match && !this.code.has(path)) return
    if (this.count >= MAX_REFERENCES) return this.skip(path)
    const dynamic = () => this.dynamic.add(path)
    const add: Add = (value, relative = false) => {
      if (typeof value !== 'string' || !value || /^(builtin|pack|data|blob):/i.test(value)) return
      if (value.length > 8192) return this.skip(path)
      const file = value.replaceAll('\\', '/')
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(file)) {
        // Never repeat remote URLs, credentials or local absolute paths in the report.
        this.external.add(path)
        return
      }
      if (this.count >= MAX_REFERENCES) return this.skip(path)
      const ref = relative && !file.startsWith('/') ? posix.join(posix.dirname(path), file) : file.replace(/^\.?\//, '')
      const normalized = relative ? posix.normalize(ref) : ref
      if (normalized.split('/').includes('..')) {
        this.external.add(path)
        return
      }
      const refs = this.refs.get(path) ?? new Set<string>()
      if (!refs.has(normalized)) this.count++
      refs.add(normalized)
      this.refs.set(path, refs)
    }
    try {
      const checked = match
        ? checkDocument(match[1]?.toLowerCase() ?? (path === SOUND_BOOK_FILE ? 'sound book' : 'gltf'), path, JSON.parse(text), add, dynamic)
        : checkCode(path, text, add, dynamic)
      if (!checked) this.skip(path)
    } catch {
      // An incomplete, unsupported or malformed input must never block an export.
      this.skip(path)
    }
  }

  notes(included: readonly ProjectFile[]): string[] {
    const files = new Set(included.map((file) => file.path))
    const shipped = (path: string) => files.has(path) || this.code.has(path)
    const missing = new Map<string, string>()
    for (const [owner, refs] of this.refs) {
      if (!shipped(owner)) continue
      for (const ref of refs) if (!files.has(ref) && !missing.has(ref)) missing.set(ref, owner)
    }
    const notes: string[] = []
    if (missing.size) {
      const byCase = new Map(included.map((file) => [file.path.toLowerCase(), file.path]))
      const examples = [...missing].slice(0, 3).map(([file, owner]) => {
        const actual = byCase.get(file.toLowerCase())
        return '“' + label(file) + '” in ' + label(owner) + (actual ? ' (use “' + label(actual) + '”)' : '')
      })
      notes.push('The web build is missing ' + missing.size + ' referenced file' + (missing.size === 1 ? '' : 's') +
        '. Check ' + examples.join(', ') + '. Match the spelling and capitalization in the project, then export again.')
    }
    const warn = (owners: Set<string>, message: string) => {
      const examples = [...owners].filter(shipped).slice(0, 3)
      if (examples.length) notes.push(message + ' Check ' + examples.map(label).join(', ') + '.')
    }
    warn(this.external, 'Some references point outside the project. Use project files so the game can load them on a web host.')
    warn(this.dynamic, 'Some paths depend on the running game. Try those screens and levels in the web preview and confirm the files are in the web folder.')
    warn(this.unchecked, 'The export could not check every reference. Review large or invalid files and test them in the web preview.')
    const large = included.filter((file) => file.size >= 16 * MIB).sort((a, b) => b.size - a.size)
    if (large.length) {
      const examples = large.slice(0, 3).map((file) => label(file.path) + ' (' + (file.size / MIB).toFixed(1) + ' MiB)')
      notes.push('Large files may slow web loading. Consider compressing or resizing ' + examples.join(', ') + '.')
    }
    return notes
  }
}
