/**
 * The project's conversations, kept on this computer so they are there again
 * after a restart (`<userData>/conversations/<project key>/<id>.json`, next to
 * the restore points: outside the project, so a shared or published project
 * never carries anyone's chats).
 *
 * The chat panel decides what a record holds (renderer store/agent-persist.ts);
 * here it is written whole, through a temp file, one write per conversation at
 * a time, the latest winning. The newest `MAX_KEPT` stay.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentConversationInfo, AgentConversationRecord } from '../../shared/agent'

export const MAX_KEPT = 200
/** A record larger than this is not kept (the panel trims long outputs well before). */
const MAX_BYTES = 24 * 1024 * 1024
const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/

function info(value: unknown): AgentConversationInfo | null {
  const r = value as Partial<AgentConversationRecord> | null
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !SAFE_ID.test(r.id) || typeof r.title !== 'string' || typeof r.updatedAt !== 'number') return null
  return { id: r.id, title: r.title.slice(0, 200), updatedAt: r.updatedAt, open: r.open === true, preview: typeof r.preview === 'string' ? r.preview.slice(0, 300) : '' }
}

export class ConversationStore {
  private index: Map<string, AgentConversationInfo> | null = null
  private loading: Promise<Map<string, AgentConversationInfo>> | null = null
  private readonly next = new Map<string, AgentConversationRecord | null>()
  private readonly writing = new Map<string, Promise<void>>()
  constructor(private readonly dir: string) {}

  private load(): Promise<Map<string, AgentConversationInfo>> {
    if (this.index) return Promise.resolve(this.index)
    this.loading ??= (async () => {
      const out = new Map<string, AgentConversationInfo>()
      const names = (await readdir(this.dir).catch(() => [] as string[]))
      for (const name of names) {
        // Left by a write the app did not finish.
        if (name.endsWith('.tmp')) await rm(join(this.dir, name), { force: true }).catch(() => undefined)
        if (!name.endsWith('.json')) continue
        try {
          const entry = info(JSON.parse(await readFile(join(this.dir, name), 'utf8')))
          if (entry && name === `${entry.id}.json`) out.set(entry.id, entry)
        } catch { /* unreadable: left where it is, not listed */ }
      }
      this.index = out
      return out
    })()
    return this.loading
  }

  async list(): Promise<AgentConversationInfo[]> {
    return [...(await this.load()).values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async read(id: string): Promise<AgentConversationRecord | null> {
    if (!SAFE_ID.test(id)) return null
    await this.writing.get(id)
    try {
      const value = JSON.parse(await readFile(join(this.dir, `${id}.json`), 'utf8')) as AgentConversationRecord
      const entry = info(value)
      return entry?.id === id ? { ...entry, data: value.data } : null
    } catch { return null }
  }

  async save(record: AgentConversationRecord): Promise<void> {
    const entry = info(record)
    if (!entry) return
    const index = await this.load()
    index.set(entry.id, entry)
    await this.write(entry.id, { ...entry, data: record.data })
    // Tabs are never dropped, however old.
    const extra = [...index.values()].filter((c) => !c.open).sort((a, b) => b.updatedAt - a.updatedAt).slice(MAX_KEPT)
    for (const old of extra) await this.delete(old.id)
  }

  async delete(id: string): Promise<void> {
    if (!SAFE_ID.test(id)) return
    ;(await this.load()).delete(id)
    await this.write(id, null)
  }

  /** Resolves once everything asked for is on disk. */
  async flush(): Promise<void> {
    while (this.writing.size) await Promise.all(this.writing.values())
  }

  private write(id: string, record: AgentConversationRecord | null): Promise<void> {
    this.next.set(id, record)
    const running = this.writing.get(id)
    if (running) return running
    const run = (async () => {
      const file = join(this.dir, `${id}.json`)
      while (this.next.has(id)) {
        const value = this.next.get(id)!
        this.next.delete(id)
        if (value === null) {
          await rm(file, { force: true }).catch(() => undefined)
          continue
        }
        const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
        try {
          const text = JSON.stringify(value)
          if (text.length > MAX_BYTES) continue
          await mkdir(this.dir, { recursive: true })
          await writeFile(temp, text)
          await rename(temp, file)
        } catch { await rm(temp, { force: true }).catch(() => undefined) }
      }
    })().finally(() => this.writing.delete(id))
    this.writing.set(id, run)
    return run
  }
}
