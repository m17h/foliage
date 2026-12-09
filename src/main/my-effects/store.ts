/**
 * My effects on this computer: effects the person saved to use in any of
 * their projects, kept in the app's user data (`my-effects/<id>/`), never in
 * a project. Each is a folder in the shape of an effect package
 * (shared/effects/package.ts):
 *
 *   my-effects/coin-burst/
 *     manifest.json        name, when, where from, plays once, ...
 *     effect.json          the effect, naming its files "files/<name>"
 *     files/coin.pixel.json
 *     thumbnail.png        a still of it (when known)
 *
 *   const store = new MyEffectsStore(dir)
 *   await store.save(pkg, { source, onClash: 'ask' })   // { saved } or { clash } (same name)
 *   await store.list()
 *   await store.read(id)                                 // the package again (checked like an imported one)
 *   await store.rename(id, 'Gold burst'); const undo = await store.remove(id); await store.restore(undo)
 *
 * Writes are whole or nothing: a folder is written beside the others and
 * renamed into place. Removed effects wait in `.removed/` for an undo (kept
 * 30 days).
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { effectSlug } from '../../shared/effects/edit'
import { validateEffect } from '../../shared/effects/format'
import { checkEffectPackage, effectFileText, PACKAGE_FILES_DIR, safePackagePath, type EffectPackage, type MyEffectInfo, type PackageFile } from '../../shared/effects/package'

export const MY_EFFECT_FORMAT = 'foliage.my-effect'
const MANIFEST = 'manifest.json'
const EFFECT = 'effect.json'
const THUMBNAIL = 'thumbnail.png'
const REMOVED = '.removed'
const KEEP_REMOVED_MS = 30 * 24 * 3600 * 1000
export const MY_EFFECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

const ManifestSchema = z.object({
  format: z.literal(MY_EFFECT_FORMAT),
  version: z.literal(1),
  id: z.string().regex(MY_EFFECT_ID),
  name: z.string().min(1).max(80),
  savedAt: z.string().max(40),
  source: z.object({ project: z.string().max(200), path: z.string().max(500) }).nullable().default(null),
  files: z.array(z.string().max(200)).max(64).default([]),
})
type Manifest = z.infer<typeof ManifestSchema>

export type ClashChoice = 'ask' | 'replace' | 'keep-both'
export type SaveOutcome = { saved: MyEffectInfo; replaced: boolean } | { clash: MyEffectInfo }

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export class MyEffectsStore {
  constructor(readonly dir: string) {}

  folder(id: string): string {
    if (!MY_EFFECT_ID.test(id)) throw new Error(`"${id}" is not one of my effects.`)
    return join(this.dir, id)
  }

  private async manifest(id: string): Promise<Manifest | null> {
    try {
      const manifest = ManifestSchema.parse(JSON.parse(await readFile(join(this.folder(id), MANIFEST), 'utf8')))
      return manifest.id === id ? manifest : null
    } catch {
      return null
    }
  }

  private async infoOf(manifest: Manifest): Promise<MyEffectInfo | null> {
    const folder = this.folder(manifest.id)
    let effect: Record<string, unknown>
    try {
      effect = JSON.parse(await readFile(join(folder, EFFECT), 'utf8')) as Record<string, unknown>
    } catch {
      return null
    }
    const checked = validateEffect(effect)
    const thumbnail = await stat(join(folder, THUMBNAIL)).then((s) => s.isFile(), () => false)
    return {
      id: manifest.id,
      name: manifest.name,
      description: checked.ok ? checked.doc.description : '',
      category: checked.ok ? checked.doc.category : 'other',
      tags: checked.ok ? (checked.doc.tags ?? []) : [],
      family: checked.ok ? (checked.doc.family ?? null) : null,
      once: checked.ok ? !checked.doc.loop : false,
      savedAt: manifest.savedAt,
      source: manifest.source,
      files: manifest.files.length,
      thumbnail,
    }
  }

  async info(id: string): Promise<MyEffectInfo | null> {
    const manifest = await this.manifest(id)
    return manifest ? this.infoOf(manifest) : null
  }

  /** Every saved effect, newest first. */
  async list(): Promise<MyEffectInfo[]> {
    const names = await readdir(this.dir).catch(() => [] as string[])
    const out: MyEffectInfo[] = []
    for (const id of names) {
      if (!MY_EFFECT_ID.test(id)) continue
      const info = await this.info(id).catch(() => null)
      if (info) out.push(info)
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.name.localeCompare(b.name))
  }

  /** One that has this name (any case), if any. */
  async named(name: string): Promise<MyEffectInfo | null> {
    return (await this.list()).find((e) => sameName(e.name, name)) ?? null
  }

  /** The saved effect as a package, checked as strictly as an imported file (the folder may have been edited by hand). */
  async read(id: string): Promise<EffectPackage> {
    const manifest = await this.manifest(id)
    if (!manifest) throw new Error(`"${id}" is not in my effects.`)
    const folder = this.folder(id)
    let effect: unknown
    try {
      effect = JSON.parse(await readFile(join(folder, EFFECT), 'utf8'))
    } catch (error) {
      throw new Error(`"${manifest.name}" in my effects cannot be read: ${error instanceof Error ? error.message : String(error)}`)
    }
    const files: PackageFile[] = []
    for (const path of manifest.files) {
      if (!safePackagePath(path)) throw new Error(`"${manifest.name}" in my effects names a file that is not allowed (${path}).`)
      const data = await readFile(join(folder, ...path.split('/')))
      files.push({ path, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) })
    }
    const thumb = await readFile(join(folder, THUMBNAIL)).catch(() => null)
    const checked = checkEffectPackage({ name: manifest.name, effect, files, thumbnail: thumb ? new Uint8Array(thumb.buffer, thumb.byteOffset, thumb.byteLength) : null, savedAt: manifest.savedAt })
    if (!checked.ok) throw new Error(`"${manifest.name}" in my effects cannot be used: ${checked.error}`)
    return checked.pkg
  }

  private async freeId(name: string): Promise<string> {
    const base = effectSlug(name).slice(0, 56) || 'effect'
    const taken = new Set((await readdir(this.dir).catch(() => [] as string[])).map((n) => n.toLowerCase()))
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`
      if (!taken.has(id)) return id
    }
  }

  /** A name not used yet: "Coin burst" -> "Coin burst 2". */
  async freeName(name: string): Promise<string> {
    const names = (await this.list()).map((e) => e.name.toLowerCase())
    if (!names.includes(name.toLowerCase())) return name
    for (let n = 2; ; n++) {
      const next = `${name.slice(0, 74)} ${n}`
      if (!names.includes(next.toLowerCase())) return next
    }
  }

  /** Writes a package's folder beside the others (not listed while it is written), then returns where it is. */
  private async writeTemp(pkg: EffectPackage, manifest: Omit<Manifest, 'id' | 'format' | 'version'>):Promise<{ temp: string; write(id: string): Promise<void> }> {
    await mkdir(this.dir, { recursive: true })
    const temp = join(this.dir, `.saving-${randomBytes(6).toString('hex')}`)
    await mkdir(join(temp, PACKAGE_FILES_DIR), { recursive: true })
    for (const file of pkg.files) {
      if (!safePackagePath(file.path)) throw new Error(`A file name is not allowed: ${file.path}`)
      await writeFile(join(temp, ...file.path.split('/')), file.bytes)
    }
    await writeFile(join(temp, EFFECT), effectFileText({ ...pkg.effect }))
    if (pkg.thumbnail) await writeFile(join(temp, THUMBNAIL), pkg.thumbnail)
    return {
      temp,
      write: async (id) => {
        await writeFile(join(temp, MANIFEST), `${JSON.stringify({ format: MY_EFFECT_FORMAT, version: 1, id, ...manifest }, null, 2)}\n`)
      },
    }
  }

  /**
   * Saves a package. Another one with the same name: `ask` answers with it
   * (`clash`) and saves nothing; `replace` puts this one in its place (same
   * id); `keep-both` saves this one as "<name> 2".
   */
  async save(pkg: EffectPackage, options: { source?: { project: string; path: string } | null; onClash?: ClashChoice } = {}): Promise<SaveOutcome> {
    const checked = checkEffectPackage(pkg)
    if (!checked.ok) throw new Error(checked.error)
    const onClash = options.onClash ?? 'ask'
    const existing = await this.named(pkg.name)
    if (existing && onClash === 'ask') return { clash: existing }
    const name = existing && onClash === 'keep-both' ? await this.freeName(pkg.name) : pkg.name
    const effect = { ...checked.pkg.effect, name }
    const manifest = { name, savedAt: new Date().toISOString(), source: options.source ?? null, files: checked.pkg.files.map((f) => f.path) }
    const { temp, write } = await this.writeTemp({ ...checked.pkg, name, effect }, manifest)
    try {
      if (existing && onClash === 'replace') {
        const id = existing.id
        await write(id)
        const old = join(this.dir, REMOVED, `${id}~${Date.now()}`)
        await mkdir(join(this.dir, REMOVED), { recursive: true })
        await rename(this.folder(id), old)
        await rename(temp, this.folder(id))
        await rm(old, { recursive: true, force: true }).catch(() => undefined)
        return { saved: (await this.info(id))!, replaced: true }
      }
      const id = await this.freeId(name)
      await write(id)
      await rename(temp, this.folder(id))
      return { saved: (await this.info(id))!, replaced: false }
    } catch (error) {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  /** Gives one a new name (the effect's own name too). Another one with that name: refused. */
  async rename(id: string, name: string): Promise<MyEffectInfo> {
    const clean = name.trim().slice(0, 80)
    if (!clean) throw new Error('Give it a name.')
    const manifest = await this.manifest(id)
    if (!manifest) throw new Error(`"${id}" is not in my effects.`)
    const other = await this.named(clean)
    if (other && other.id !== id) throw new Error(`There is already “${other.name}” in my effects.`)
    const folder = this.folder(id)
    const effect = JSON.parse(await readFile(join(folder, EFFECT), 'utf8')) as Record<string, unknown>
    await writeFile(join(folder, EFFECT), effectFileText({ ...effect, name: clean }))
    await writeFile(join(folder, MANIFEST), `${JSON.stringify({ ...manifest, name: clean }, null, 2)}\n`)
    return (await this.info(id))!
  }

  /** Takes one away; returns what `restore` brings back (for 30 days). */
  async remove(id: string): Promise<string> {
    if (!(await this.manifest(id))) throw new Error(`"${id}" is not in my effects.`)
    await mkdir(join(this.dir, REMOVED), { recursive: true })
    const token = `${id}~${Date.now()}`
    await rename(this.folder(id), join(this.dir, REMOVED, token))
    void this.pruneRemoved()
    return token
  }

  /** Brings a removed one back (under a free id if its id was taken meanwhile). */
  async restore(token: string): Promise<MyEffectInfo> {
    const match = /^([a-z0-9][a-z0-9-]{0,63})~\d+$/.exec(token)
    if (!match) throw new Error('Nothing to bring back.')
    const from = join(this.dir, REMOVED, token)
    const manifest = ManifestSchema.parse(JSON.parse(await readFile(join(from, MANIFEST), 'utf8')))
    let id = match[1]!
    if (await stat(this.folder(id)).then(() => true, () => false)) {
      id = await this.freeId(manifest.name)
      await writeFile(join(from, MANIFEST), `${JSON.stringify({ ...manifest, id }, null, 2)}\n`)
    }
    await rename(from, this.folder(id))
    return (await this.info(id))!
  }

  /** Sets its still picture (made by the editor when it first shows one that has none). */
  async setThumbnail(id: string, png: Uint8Array): Promise<void> {
    if (!(await this.manifest(id))) throw new Error(`"${id}" is not in my effects.`)
    if (png.byteLength > 2 * 1024 * 1024 || png[0] !== 137 || png[1] !== 80) throw new Error('The picture is not a PNG.')
    await writeFile(join(this.folder(id), THUMBNAIL), png)
  }

  private async pruneRemoved(): Promise<void> {
    const dir = join(this.dir, REMOVED)
    const now = Date.now()
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const at = Number(name.split('~')[1])
      if (Number.isFinite(at) && now - at > KEEP_REMOVED_MS) await rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
