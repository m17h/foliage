/**
 * The editor's thumbnail cache on disk, in the user's app data
 * (`<userData>/thumbs/<kind>/<key>.png`), shared by every project: the
 * effect picker's moving thumbnails (strips of frames) are drawn once and
 * read back in later sessions. A key names exactly what was drawn (the
 * renderer makes it from the effect's content and how it is drawn), so an
 * entry never goes stale; old entries are pruned, least recently used first.
 */
import { mkdir, readdir, readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const THUMB_KINDS = ['effects'] as const
export type ThumbKind = (typeof THUMB_KINDS)[number]

/** Keys are short lowercase names (hex hashes and dashes): never a path. */
const KEY = /^[a-z0-9-]{8,96}$/
/** Entries kept per kind; above it the least recently used go. */
const KEEP = 600
/** Pruning looks at the folder once every this many writes. */
const PRUNE_EVERY = 25
/** A thumbnail larger than this is not kept (bytes of base64). */
const MAX_SIZE = 6_000_000

export class ThumbCache {
  private writes = 0

  constructor(private readonly root: string, private readonly keep = KEEP) {}

  private file(kind: ThumbKind, key: string): string | null {
    if (!THUMB_KINDS.includes(kind) || !KEY.test(key)) return null
    return join(this.root, kind, `${key}.png`)
  }

  /** The PNG as base64, or null when it is not cached. Reading marks it as recently used. */
  async read(kind: ThumbKind, key: string): Promise<string | null> {
    const file = this.file(kind, key)
    if (!file) return null
    try {
      const bytes = await readFile(file)
      const now = new Date()
      void utimes(file, now, now).catch(() => undefined)
      return bytes.toString('base64')
    } catch {
      return null
    }
  }

  /** Keeps a PNG (base64). Never throws: a cache that cannot write just draws again next time. */
  async write(kind: ThumbKind, key: string, base64: string): Promise<void> {
    const file = this.file(kind, key)
    if (!file || typeof base64 !== 'string' || base64.length > MAX_SIZE) return
    try {
      await mkdir(join(this.root, kind), { recursive: true })
      await writeFile(file, Buffer.from(base64, 'base64'))
      if (++this.writes % PRUNE_EVERY === 1) await this.prune(kind)
    } catch {
      // Full disk, no rights: the thumbnail is drawn again next time.
    }
  }

  /** Removes the least recently used entries above the limit. */
  async prune(kind: ThumbKind): Promise<number> {
    const dir = join(this.root, kind)
    let names: string[]
    try {
      names = (await readdir(dir)).filter((n) => n.endsWith('.png'))
    } catch {
      return 0
    }
    if (names.length <= this.keep) return 0
    const dated = await Promise.all(names.map(async (name) => ({ name, at: await stat(join(dir, name)).then((s) => s.mtimeMs, () => 0) })))
    dated.sort((a, b) => a.at - b.at)
    const gone = dated.slice(0, dated.length - Math.floor(this.keep * 0.8))
    await Promise.all(gone.map((d) => unlink(join(dir, d.name)).catch(() => undefined)))
    return gone.length
  }
}
