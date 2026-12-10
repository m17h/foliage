/**
 * Copies assets so the copy is truly its own (what belongs to what:
 * `rules.ts`). Pure: it reads the project through `ProjectReader` and answers
 * which files to make; nothing is written here.
 *
 *   const plan = new DuplicatePlan(reader)
 *   const copy = await plan.copy('art/bat.sprite.json')     // "art/bat-2.sprite.json"
 *   plan.files()     bat-2.pixel.json, bat-2.png, bat-2_n.png, bat-2.sprite.json
 *   plan.repoint(components)                                // the same settings, naming the copies
 *
 * Each original is copied once per plan, however often it is named. Copies
 * sit next to their originals under a name that is free for all of their
 * files; nothing existing is ever a target.
 */
import { resolveDocRelative } from '../pixel/compose'
import { generateObjectId, slugify } from '../objects/format'
import { FILTER_ID_PATTERN } from '../filters/format'
import { mapJsonStrings, mapStrings, type JsonPath } from './json-text'
import { assetKind, companionsOf, isCopyLink, isMadeOf, ruleFor, splitAssetPath, type AssetKind } from './rules'

export interface ProjectReader {
  /** Every file of the project (project-relative, "/" separators). */
  paths: Iterable<string>
  readText(path: string): Promise<string | null>
  /** Where the original of a copy is when its file was moved or renamed (found by its id). */
  objectPath?(file: string, id: string | undefined): string | null
  newObjectId?(): string
}

/** A file to make: `text` when it names the copy's own files, else the bytes of `from`. */
export interface NewFile {
  path: string
  from: string
  text?: string
}

/** Names as people see them: "Bat" -> "Ice bat". Files named after the first get the second. */
export interface Rename {
  from: string
  to: string
  /** `to` only adds the next number: names people see keep their words and get that number ("Bat death" -> "Bat death 2"). */
  numbered?: boolean
  /** Somebody chose the name: the main original and the main picture or model get it even when they were not named after the old one ("hero" of the object "Player" -> "ember"). */
  chosen?: boolean
}

export interface CopyOptions {
  /** Name of the copy. Omitted: the original's with the next free number. */
  rename?: Rename
  /** Use `rename.to` for the file name exactly as typed. */
  literal?: boolean
  /** Folder for the copy (default: next to the original). */
  folder?: string
}

interface Family {
  root: string
  kind: AssetKind
  /** Files that exist and are copied, the root last. */
  members: string[]
  rename: Rename
  /** The name people see, when it is the chosen one itself. */
  label?: string
}

/** Kinds that can be the picture or model something is known by. */
const MAIN_LOOK: readonly AssetKind[] = ['character', 'bake', 'pixel', 'sprite', 'image', 'model']

// --- names ----------------------------------------------------------------------------------------

const join = (folder: string, file: string) => (folder ? `${folder}/${file}` : file)
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** "Bat 2" -> "Bat", "bat-2" -> "bat". */
const withoutNumber = (name: string) => name.replace(/[-_ ]\d{1,3}$/, '') || name

/** What goes between the words of a file name, read off the original's. */
function separator(stem: string, kind: AssetKind): string {
  if (kind === 'filter') return '-'
  if (kind === 'code') return ''
  if (/[ A-Z]/.test(stem)) return ' '
  return stem.includes('_') && !stem.includes('-') ? '_' : '-'
}

/** "bat" -> "bat-2", "Bat" -> "Bat 2", "cave_bat_3" -> "cave_bat_4", "Gem" (code) -> "Gem2". */
export function* numberedStems(stem: string, kind: AssetKind): Generator<string> {
  const match = kind === 'code' ? /^(.*?[A-Za-z_])()(\d{1,3})$/.exec(stem) : /^(.+?)([-_ ])(\d{1,3})$/.exec(stem)
  const base = match?.[1] ?? stem
  const sep = match ? match[2]! : separator(stem, kind)
  for (let n = match ? Number(match[3]) + 1 : 2; ; n++) yield `${base}${sep}${n}`
}

/** Characters no file system here takes, or that would make it another kind of file. */
export function cleanStem(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim()
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean} file` : clean
}

/** A name written the way `like` is: "Ice bat" is "ice-bat" beside "cave-bat", "ice_bat" beside "cave_bat", "IceBat" in code. */
function stemLike(name: string, like: string, kind: AssetKind): string {
  if (kind === 'code') {
    const pascal = name.replace(/[^A-Za-z0-9_$]+(.)?/g, (_, c: string | undefined) => c?.toUpperCase() ?? '')
    return /^[A-Za-z_$]/.test(pascal) ? pascal.charAt(0).toUpperCase() + pascal.slice(1) : `Copy${pascal}`
  }
  const sep = separator(like, kind)
  if (sep === ' ') return cleanStem(name) || 'Copy'
  const slug = slugify(name, 'copy')
  if (kind === 'filter' && !FILTER_ID_PATTERN.test(slug)) return `filter-${slug}`.slice(0, 40)
  return sep === '_' ? slug.replaceAll('-', '_') : slug
}

/** `stem` with the old name in it replaced by the new one ("bat-wing" -> "ice-bat-wing"); null when it does not contain it. */
function renamedStem(stem: string, rename: Rename, kind: AssetKind): string | null {
  const to = stemLike(rename.to, stem, kind)
  for (const name of [rename.from, withoutNumber(rename.from)]) {
    const from = stemLike(name, stem, kind)
    const match = new RegExp(`(^|[^A-Za-z0-9])${escape(from)}(?![A-Za-z0-9])`, 'i').exec(stem)
    if (!match) continue
    const head = stem.slice(0, match.index) + match[1]
    const tail = stem.slice(match.index + match[0].length)
    // "bat-2" named after "Bat": the number goes with the old name.
    return head + to + (/^[-_ ]\d{1,3}$/.test(tail) ? '' : tail)
  }
  return null
}

/** The name people see, for a copy: "Bat death" -> "Ice bat death"; one that says nothing of the old name gets the file's number. */
function relabel(label: string, rename: Rename, newStem: string): string {
  const count = rename.numbered ? /(\d{1,3})$/.exec(rename.to)?.[1] : undefined
  if (count) return `${withoutNumber(label)} ${count}`
  for (const from of [rename.from, withoutNumber(rename.from)]) {
    const match = new RegExp(`(^|[^A-Za-z0-9])${escape(from)}(?![A-Za-z0-9])`, 'i').exec(label)
    if (!match) continue
    const head = label.slice(0, match.index) + match[1]
    const tail = label.slice(match.index + match[0].length)
    const to = head ? rename.to.charAt(0).toLowerCase() + rename.to.slice(1) : rename.to
    return head + to + (/^[-_ ]\d{1,3}$/.test(tail) ? '' : tail)
  }
  const number = /(\d{1,3})$/.exec(newStem)?.[1]
  return number ? `${withoutNumber(label)} ${number}` : label
}

// --- code -----------------------------------------------------------------------------------------

const BEHAVIOR_NAME = /(\bdefineBehavior\s*(?:<[^()]*>)?\(\s*\{(?:(?!\bsetup\b)[\s\S])*?\bname\s*:\s*)(['"`])([^'"`\n]+)\2/

/** A behavior's code under another name: two behaviors of one name would be the same one to the engine. */
export function renameBehavior(source: string, from: string, to: string): string {
  return source.replace(BEHAVIOR_NAME, (all, head: string, quote: string, name: string) => {
    const number = /(\d{1,3})$/.exec(to)?.[1]
    return name === from || !number ? `${head}${quote}${to}${quote}` : `${head}${quote}${name}${number}${quote}`
  })
}

// --- the plan -------------------------------------------------------------------------------------

export class DuplicatePlan {
  private readonly existing: Map<string, string>
  private readonly texts = new Map<string, Promise<string | null>>()
  private readonly json = new Map<string, Promise<unknown>>()
  private readonly families = new Map<string, Family>()
  /** Original -> copy, for every file copied and every file a copy will write. */
  private readonly made = new Map<string, string>()
  private readonly ids = new Map<string, string>()
  /** Names taken by this plan, lower case. */
  private readonly taken = new Set<string>()
  private readonly replaced = new Map<string, string>()
  /** What has the chosen name already: one original, one picture or model. */
  private readonly named = new Set<'object' | 'look'>()

  constructor(private readonly reader: ProjectReader) {
    this.existing = new Map([...reader.paths].map((p) => [p.toLowerCase(), p]))
  }

  /** Copies from `text` instead of what is in the file (an original with one copy's own changes in it). */
  useText(path: string, text: string): void {
    this.replaced.set(path, text)
  }

  /** The copy of a file, once made. */
  copyOf(path: string): string | undefined {
    return this.made.get(path)
  }

  /** The id of an original's copy, once made. */
  idOf(id: string): string | undefined {
    return this.ids.get(id)
  }

  /** Copies the asset `path` belongs to, with everything it is made of. Resolves the copy of `path`. */
  async copy(path: string, options: CopyOptions = {}): Promise<string> {
    const clean = this.exists(path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, ''))
    if (!clean) throw new Error(`There is no file "${path}" in the project.`)
    const done = this.made.get(clean)
    if (done) return done
    const root = await this.ownerOf(clean)
    if (!this.families.has(root)) await this.addFamily(root, options)
    return this.made.get(clean) ?? this.made.get(root)!
  }

  /** Copies every file objects in the world are made of (their originals too). */
  async copyUsed(value: unknown, options: Pick<CopyOptions, 'rename'> = {}): Promise<void> {
    for (const ref of this.refs('object', value, (v) => v)) await this.copy(ref, options)
  }

  /** Settings (a component, an object, `copyOf.changes`) naming the copies instead of the originals. */
  repoint<T>(value: T): T {
    return mapStrings(value, (text, path) => {
      if (isCopyLink(path, 'id')) return this.ids.get(text)
      const target = this.resolveLink(value, text, path) ?? text
      return this.made.get(target)
    })
  }

  /** Files to make, the ones others name first. */
  async files(): Promise<NewFile[]> {
    const out: NewFile[] = []
    for (const family of [...this.families.values()].reverse()) {
      for (const from of family.members) out.push(await this.newFile(from, family))
    }
    return out
  }

  // --- what belongs together ----------------------------------------------------------------------

  private exists(path: string | null): string | null {
    return path ? (this.existing.get(path.toLowerCase()) ?? null) : null
  }

  private text(path: string): Promise<string | null> {
    let text = this.texts.get(path)
    if (!text) this.texts.set(path, (text = this.replaced.has(path) ? Promise.resolve(this.replaced.get(path)!) : this.reader.readText(path)))
    return text
  }

  private parsed(path: string): Promise<unknown> {
    let value = this.json.get(path)
    if (!value) {
      value = this.text(path).then((text) => {
        try {
          return text === null ? null : (JSON.parse(text) as unknown)
        } catch {
          return null
        }
      })
      this.json.set(path, value)
    }
    return value
  }

  /** Project path of a file named in `owner`'s JSON; null when it names none. */
  private resolve(owner: string, value: string): string | null {
    const rule = ruleFor(owner)
    if (!value || value.startsWith('builtin:') || value.startsWith('data:')) return null
    if (rule.names === 'project' || value.startsWith('/')) return value.replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '')
    let relative = value
    // glTF names files as URIs.
    if (rule.kind === 'model') {
      try {
        relative = decodeURIComponent(value)
      } catch {
        return null
      }
    }
    return resolveDocRelative(owner, relative)
  }

  /** Files a document writes (they may not exist yet), as project paths. */
  private async writesOf(path: string): Promise<string[]> {
    const rule = ruleFor(path)
    if (!rule.writes) return []
    const doc = (await this.parsed(path)) as Record<string, Record<string, unknown>> | null
    const { folder, stem } = splitAssetPath(path)
    const [section] = rule.writes[0]!
    // Not recorded yet: the names it would use.
    if (!doc?.[section]) return [`${stem}.png`, `${stem}.sprite.json`, ...(rule.kind === 'bake' ? [`${stem}.normal.png`] : [])].map((f) => join(folder, f))
    return rule.writes
      .map(([s, field]) => doc[s]?.[field])
      .filter((v): v is string => typeof v === 'string' && v !== '')
      .map((v) => this.resolve(path, v))
      .filter((v): v is string => v !== null)
  }

  private sameFolder(path: string, kinds: readonly AssetKind[]): string[] {
    const { folder, stem } = splitAssetPath(path)
    const prefix = folder ? `${folder.toLowerCase()}/` : ''
    const own = stem.toLowerCase()
    return [...this.existing.entries()]
      .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/') && kinds.includes(assetKind(key)))
      .map(([, p]) => p)
      // The likely one first ("bat.pixel.json" for "bat_n.png").
      .sort((a, b) => Number(own.startsWith(splitAssetPath(b).stem.toLowerCase())) - Number(own.startsWith(splitAssetPath(a).stem.toLowerCase())))
  }

  /** The pixel art or the recipe that writes a picture or sheet. */
  private async makerOf(path: string): Promise<string | null> {
    for (const maker of this.sameFolder(path, ['bake', 'pixel'])) {
      if ((await this.writesOf(maker)).some((w) => w.toLowerCase() === path.toLowerCase())) return maker
    }
    return null
  }

  /** The pictures of a sheet that nothing else makes: they go with it, under its name. */
  private async picturesOf(sheet: string): Promise<string[]> {
    if (assetKind(sheet) !== 'sprite') return []
    const out: string[] = []
    for (const ref of this.refs('sprite', await this.parsed(sheet), (v) => this.resolve(sheet, v), ruleFor(sheet).fields)) {
      if (!this.made.has(ref) && !(await this.makerOf(ref))) out.push(ref)
    }
    return out
  }

  /** The document a file belongs to: a picture's pixel art or recipe, a sidecar's model, a chunk's map. Itself when it stands alone. */
  private async ownerOf(path: string): Promise<string> {
    const data = /^(.+\.(?:tilemap|terrain))\/[^/]+$/i.exec(path)
    if (data) return this.exists(`${data[1]}.json`) ?? path
    const kind = assetKind(path)
    if (kind === 'model-part') {
      const base = path.replace(/\.(motion|animator)\.json$|\.blender\.py$|\.blend$/i, '')
      return this.exists(`${base}.glb`) ?? this.exists(`${base}.gltf`) ?? path
    }
    if (kind !== 'image' && kind !== 'sprite') return path
    const maker = await this.makerOf(path)
    if (maker) return maker
    if (kind === 'image') {
      // Its frames and animations: the sheet of the same name that cuts it.
      const { folder, stem } = splitAssetPath(path)
      const sheet = this.exists(join(folder, `${stem}.sprite.json`))
      const doc = sheet ? ((await this.parsed(sheet)) as { image?: unknown } | null) : null
      if (sheet && typeof doc?.image === 'string' && this.exists(this.resolve(sheet, doc.image)) === path) return sheet
    }
    return path
  }

  /** Files named in a JSON value that `kind` is made of. `resolve` turns a name into a project path. */
  private refs(kind: AssetKind, value: unknown, resolve: (value: string) => string | null, fields?: readonly string[]): string[] {
    const found = new Set<string>()
    mapStrings(value, (text, path) => {
      if (fields && !fields.includes(String(path[0]))) return undefined
      const target = this.exists(this.resolveLink(value, text, path) ?? resolve(text))
      if (target && isMadeOf(kind, target, path)) found.add(target)
      return undefined
    })
    return [...found]
  }

  /** Where the original of a copy link is, also when it moved since (by its id). Null for anything else. */
  private resolveLink(value: unknown, text: string, path: JsonPath): string | null {
    if (!isCopyLink(path) || this.exists(text)) return null
    let link: unknown = value
    for (const key of path.slice(0, -1)) link = (link as Record<string | number, unknown>)[key]
    const id = (link as { id?: unknown }).id
    return this.reader.objectPath?.(text, typeof id === 'string' ? id : undefined) ?? null
  }

  // --- adding a family ----------------------------------------------------------------------------

  private async addFamily(root: string, options: CopyOptions & { home?: (folder: string) => string | null }): Promise<void> {
    const rule = ruleFor(root)
    const { folder, stem } = splitAssetPath(root)
    const writes = await this.writesOf(root)
    const inData = rule.dataFolder ? `${root.slice(0, -'.json'.length).toLowerCase()}/` : null
    const members = [
      ...new Set([
        ...(inData ? [...this.existing.entries()].filter(([key]) => key.startsWith(inData)).map(([, p]) => p) : []),
        ...[...writes, ...companionsOf(root), ...(await this.picturesOf(root))].map((p) => this.exists(p)).filter((p): p is string => p !== null),
        root,
      ]),
    ].sort((a, b) => Number(a === root) - Number(b === root))
    // Files it will write count too: the copy must never export over the original's.
    const named = [...new Set([...members, ...writes])]

    const newFolder = options.folder ?? options.home?.(folder) ?? folder
    const target = (path: string, newStem: string): string => {
      if (path === root) return join(newFolder, newStem + splitAssetPath(path).ending)
      if (inData && path.toLowerCase().startsWith(inData)) return join(newFolder, `${newStem}${root.slice(join(folder, stem).length, -'.json'.length)}/${path.slice(inData.length)}`)
      const at = path.lastIndexOf('/')
      const own = at < 0 ? '' : path.slice(0, at)
      const file = path.slice(at + 1)
      const into = own === folder ? newFolder : (options.home?.(own) ?? own)
      if (file.toLowerCase().startsWith(stem.toLowerCase())) return join(into, newStem + file.slice(stem.length))
      const { ending } = splitAssetPath(path)
      // Named differently: the copy's name alone when that says which file it is.
      const alone = named.filter((p) => splitAssetPath(p).ending.toLowerCase() === ending.toLowerCase()).length === 1
      return join(into, alone ? newStem + ending : `${newStem}-${file}`)
    }
    const free = (newStem: string) => {
      const targets = named.map((p) => target(p, newStem).toLowerCase())
      return new Set(targets).size === targets.length && targets.every((t) => !this.existing.has(t) && !this.taken.has(t)) && !this.folderExists(join(newFolder, newStem))
    }
    const moved = newFolder !== folder && !options.folder
    const role = rule.kind === 'object' ? 'object' : MAIN_LOOK.includes(rule.kind) ? 'look' : null
    const main = !!options.rename?.chosen && !moved && role !== null && !this.named.has(role)
    if (main) this.named.add(role)
    const candidates = this.stems(stem, rule.kind, options, moved, main)
    const newStem = candidates.find(free) ?? this.firstFree(candidates[0] ?? stem, rule.kind, free)
    for (const path of named) {
      const to = target(path, newStem)
      this.made.set(path, to)
      this.taken.add(to.toLowerCase())
    }
    const rename = options.rename ?? { from: stem, to: newStem, numbered: true }
    const family: Family = { root, kind: rule.kind, members, rename, ...(main ? { label: rename.to } : {}) }
    this.families.set(root, family)
    if (rule.kind === 'object') {
      const id = ((await this.parsed(root)) as { id?: unknown } | null)?.id
      if (typeof id === 'string') this.ids.set(id, (this.reader.newObjectId ?? generateObjectId)())
    }

    // Files named after this one follow it when it was not named after the object itself.
    const inner: Rename = options.rename && renamedStem(stem, options.rename, rule.kind) === null && rule.kind !== 'object' ? { from: stem, to: newStem, numbered: !main } : rename
    // What it is made of. Files in a folder of its own name go to one of the copy's name.
    const ownFolder = join(folder, stem).toLowerCase()
    const home = (from: string): string | null => {
      const lower = from.toLowerCase()
      if (lower === ownFolder || lower.startsWith(`${ownFolder}/`)) return join(newFolder, newStem) + from.slice(ownFolder.length)
      // A character's parts stay together, whatever folder the original keeps them in.
      return rule.kind === 'character' ? join(newFolder, newStem) : null
    }
    for (const member of members) {
      const own = ruleFor(member)
      if (!own.madeOf || !own.names) continue
      for (const ref of this.refs(own.kind, await this.parsed(member), (v) => this.resolve(member, v), own.fields)) {
        if (this.made.has(ref)) continue
        const owner = await this.ownerOf(ref)
        if (!this.families.has(owner)) await this.addFamily(owner, { rename: inner, home })
        else if (!this.made.has(ref)) this.made.set(ref, this.made.get(owner)!)
      }
    }
  }

  private folderExists(path: string): boolean {
    const prefix = `${path.toLowerCase()}/`
    for (const key of this.existing.keys()) if (key.startsWith(prefix)) return true
    return false
  }

  /** Names to try, best first. `moved`: it goes to a folder of the copy's, where its own name is free. `main`: it is known by the chosen name. */
  private stems(stem: string, kind: AssetKind, { rename, literal }: CopyOptions, moved: boolean, main: boolean): string[] {
    const out: string[] = []
    if (rename && literal) out.push(kind === 'filter' || kind === 'code' ? stemLike(rename.to, stem, kind) : cleanStem(rename.to))
    const renamed = rename ? renamedStem(stem, rename, kind) : null
    if (renamed && renamed.toLowerCase() !== stem.toLowerCase()) out.push(renamed)
    else if (rename && main) out.push(stemLike(rename.to, stem, kind))
    if (moved) out.push(stem)
    return out.filter(Boolean)
  }

  private firstFree(stem: string, kind: AssetKind, free: (stem: string) => boolean): string {
    let tries = 0
    for (const candidate of numberedStems(stem, kind)) {
      if (free(candidate)) return candidate
      if (++tries > 9999) break
    }
    throw new Error(`No free name was found for a copy of "${stem}".`)
  }

  // --- the copies' texts --------------------------------------------------------------------------

  private async newFile(from: string, family: Family): Promise<NewFile> {
    const path = this.made.get(from)!
    const rule = ruleFor(from)
    const newStem = splitAssetPath(this.made.get(family.root)!).stem
    const isJson = /\.json$|\.gltf$/i.test(from)
    if (!isJson && rule.kind !== 'code' && !/\.blender\.py$/i.test(from)) return { path, from }
    const text = await this.text(from)
    if (text === null) return { path, from }
    let next = text
    if (rule.kind === 'code') next = renameBehavior(text, splitAssetPath(from).stem, newStem)
    else if (!isJson) next = this.renameInScript(text, family)
    else if (rule.names || rule.label) {
      // A file that cannot be read is copied as it is.
      const value = await this.parsed(from)
      if (value === null) return { path, from }
      next = mapJsonStrings(text, (current, at) => this.newValue(from, path, value, current, at, family, newStem))
    }
    return next === text && !this.replaced.has(from) ? { path, from } : { path, from, text: next }
  }

  /** What a string of a copied file becomes: the copy's name, id and files; undefined keeps it. */
  private newValue(from: string, to: string, doc: unknown, value: string, at: JsonPath, family: Family, newStem: string): string | undefined {
    const rule = ruleFor(from)
    if (at.length === 1 && rule.label && at[0] === rule.label) return value ? (family.label ?? relabel(value, family.rename, newStem)) : undefined
    if (rule.kind === 'object' && at.length === 1 && at[0] === 'id') return this.ids.get(value)
    if (!rule.names) return undefined
    if (isCopyLink(at, 'id')) return this.ids.get(value)
    if (rule.fields && !rule.fields.includes(String(at[0]))) return undefined
    const named = this.resolveLink(doc, value, at) ?? this.resolve(from, value)
    const target = named === null ? undefined : this.made.get(this.exists(named) ?? named)
    if (rule.names === 'project' || value.startsWith('/')) return target && (value.startsWith('/') ? `/${target}` : target)
    // Named from its own folder: also files that stay shared, when the copy sits in another folder.
    const keep = target ?? (splitAssetPath(from).folder === splitAssetPath(to).folder ? null : this.exists(named))
    if (!keep) return undefined
    const relative = relativePath(splitAssetPath(to).folder, keep)
    return rule.kind === 'model' ? relative.split('/').map(encodeURIComponent).join('/') : relative
  }

  /** A model's script makes the copy's files, not the original's. */
  private renameInScript(text: string, family: Family): string {
    let next = text
    const pairs = family.members.map((m) => [m, this.made.get(m)!] as const)
    for (const [from, to] of [...pairs, ...pairs.map(([f, t]) => [f.split('/').pop()!, t.split('/').pop()!] as const)]) {
      next = next.replace(new RegExp(`(^|[^A-Za-z0-9_.-])${escape(from)}(?![A-Za-z0-9_-])`, 'g'), (_, before: string) => before + to)
    }
    return next
  }
}

/** Path of `target` as named from `folder`: ("art/bat-2", "art/wing.png") -> "../wing.png". */
function relativePath(folder: string, target: string): string {
  const from = folder.split('/').filter(Boolean)
  const to = target.split('/')
  let same = 0
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/')
}
