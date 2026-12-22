/**
 * Saved progress: one save per game, as JSON text in a place that outlives
 * the game window.
 *
 *   exported game (.exe)   the browser storage of the game's own window, kept in
 *                          the player's app data folder (%APPDATA%\<Game> on
 *                          Windows, set by the export's shell)
 *   web export (itch.io)   the browser's storage for the page (localStorage),
 *                          one key per game so games on one site don't mix
 *   the editor's Play      kept by the editor, per project, apart from exports
 *                          (Play menu › Clear saved progress); the game asks
 *                          for it when it starts and sends every save back.
 *                          Claude's play tests keep one of their own, so the
 *                          person's next Play starts fresh
 *   tests, no page         in memory
 *
 * What a save holds is written by the gameplay kit (gameplay/progress.ts):
 * where the player is, lives, the inventory, what was collected or opened,
 * and values game code keeps with `game.save.set`. Reading never throws: a
 * broken, foreign or newer save reads as "no save" with a reason, so the game
 * starts fresh and says so in a short message.
 */
import { readSavedGameData, type SavedGameData } from './data'

export const SAVE_FORMAT = 'foliage.save'
export const SAVE_VERSION = 1
/** Longest save kept (characters of JSON); a game that keeps more gets a console warning and the save isn't written. */
export const MAX_SAVE_CHARS = 1_000_000

/** A counter or item of the inventory, as saved. */
export interface SavedItem {
  name: string
  count: number
  icon?: string
}

/** Where the player is and what they have: the gameplay kit's part of a save. */
export interface ProgressRecord {
  /** Project-relative scene to continue in ("scenes/level2.scene.json"). */
  scene: string
  /** Where the player comes back in that scene (its checkpoint), or null: where the scene starts the player. */
  checkpoint: [number, number, number] | null
  /** An object of that scene the player arrived at through a Teleport (when there is no checkpoint). */
  arrive?: string
  /** Lives left (null: not counted). */
  lives: number | null
  /** The inventory now. */
  inventory: SavedItem[]
  /** The inventory when that scene began (starting the level over puts it back). */
  entry: SavedItem[]
  /** One-time things already done, by scene and object id: coins taken, chests and doors opened. */
  done: Record<string, Record<string, unknown>>
  /** Game data now (what inventories hold, values game code set; runtime/data), and as that scene began. */
  data?: SavedGameData
  dataEntry?: SavedGameData
}

export interface SaveRecord {
  format: typeof SAVE_FORMAT
  version: number
  /** When it was written (ms since 1970). */
  savedAt: number
  /** The gameplay kit's progress, or null (only values were kept). */
  progress: ProgressRecord | null
  /** Values game code keeps (`game.save.set`). */
  values: Record<string, unknown>
}

/** Why a save could not be used. */
export type SaveProblem = 'broken' | 'newer' | 'unavailable'

export type ParsedSave = { ok: true; record: SaveRecord } | { ok: false; problem: Exclude<SaveProblem, 'unavailable'> }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A project-relative scene path, or null when it isn't one (a save from somewhere else, or tampered with). */
function scenePath(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 400 || !v.endsWith('.scene.json')) return null
  const clean = v.replace(/\\/g, '/').replace(/^\.?\//, '')
  if (clean.startsWith('/') || clean.split('/').includes('..') || /[\u0000-\u001f]/.test(clean)) return null
  return clean
}

function items(v: unknown): SavedItem[] {
  if (!Array.isArray(v)) return []
  const out: SavedItem[] = []
  for (const raw of v.slice(0, 5000)) {
    if (!isRecord(raw) || typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 120) continue
    const count = Number(raw.count)
    if (!Number.isFinite(count) || count < 0) continue
    out.push({ name: raw.name, count: Math.min(1e9, count), ...(typeof raw.icon === 'string' && raw.icon.length <= 400 ? { icon: raw.icon } : {}) })
  }
  return out
}

function progress(v: unknown): ProgressRecord | null {
  if (!isRecord(v)) return null
  const scene = scenePath(v.scene)
  if (!scene) return null
  const c = v.checkpoint
  const checkpoint = Array.isArray(c) && c.length === 3 && c.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e7) ? ([c[0], c[1], c[2]] as [number, number, number]) : null
  const lives = typeof v.lives === 'number' && Number.isFinite(v.lives) ? Math.max(0, Math.min(1e6, Math.round(v.lives))) : null
  const done: ProgressRecord['done'] = {}
  if (isRecord(v.done)) {
    for (const [path, map] of Object.entries(v.done).slice(0, 2000)) {
      const p = scenePath(path)
      if (!p || !isRecord(map)) continue
      const kept: Record<string, unknown> = {}
      for (const [id, value] of Object.entries(map).slice(0, 5000)) if (id.length <= 200) kept[id] = value
      done[p] = kept
    }
  }
  const arrive = typeof v.arrive === 'string' && v.arrive && v.arrive.length <= 200 ? v.arrive : undefined
  const data = readSavedGameData(v.data)
  const dataEntry = readSavedGameData(v.dataEntry)
  return { scene, checkpoint, ...(arrive ? { arrive } : {}), lives, inventory: items(v.inventory), entry: items(v.entry), done, ...(data ? { data } : {}), ...(dataEntry ? { dataEntry } : {}) }
}

/** Reads a save's text. Never throws: anything that isn't a usable save says why. */
export function parseSave(text: string): ParsedSave {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, problem: 'broken' }
  }
  if (!isRecord(raw) || raw.format !== SAVE_FORMAT) return { ok: false, problem: 'broken' }
  const version = Number(raw.version)
  if (!Number.isInteger(version) || version < 1) return { ok: false, problem: 'broken' }
  if (version > SAVE_VERSION) return { ok: false, problem: 'newer' }
  return {
    ok: true,
    record: {
      format: SAVE_FORMAT,
      version: SAVE_VERSION,
      savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
      progress: progress(raw.progress),
      values: isRecord(raw.values) ? { ...raw.values } : {},
    },
  }
}

// --- where saves live ---------------------------------------------------------------------

export interface SaveBackend {
  /** The saved text, or null when there is none. Throws when the storage can't be read. */
  read(): string | null
  /** Writes (null: removes) the save. False when it could not be kept. */
  write(text: string | null): boolean
}

/** In memory (tests, pages without storage). */
export function memoryBackend(initial: string | null = null): SaveBackend & { text: string | null } {
  const b = {
    text: initial,
    read: () => b.text,
    write: (text: string | null) => {
      b.text = text
      return true
    },
  }
  return b
}

/**
 * The page's localStorage under `key` (exported games, web builds). Storage a browser refuses (some embeds)
 * fails soft. `olderKey`: where an earlier export of the same game kept its save; read while `key` has none.
 */
export function localBackend(key: string, storage: () => Storage | null = () => (typeof localStorage === 'undefined' ? null : localStorage), olderKey?: string): SaveBackend {
  return {
    read() {
      const s = storage()
      if (!s) throw new Error('no storage')
      return s.getItem(key) ?? (olderKey && olderKey !== key ? s.getItem(olderKey) : null)
    },
    write(text) {
      try {
        const s = storage()
        if (!s) return false
        if (text === null) s.removeItem(key)
        else s.setItem(key, text)
        return true
      } catch {
        return false
      }
    },
  }
}

/** Kept by the editor (Play): starts from what it sent; every write goes back to it. */
export function hostBackend(initial: string | null, send: (text: string | null) => void): SaveBackend {
  let text = initial
  return {
    read: () => text,
    write(next) {
      text = next
      send(next)
      return true
    },
  }
}

/**
 * The localStorage key of a game's save: by its game id (exported games; one per game, so games on one
 * site don't mix), else by the project's name (how exports made before game ids kept it).
 */
export function saveKey(projectName: string, gameId?: string): string {
  return gameId ? `foliage.save:id:${gameId}` : `foliage.save:${projectName.trim() || 'game'}`
}

// --- the store ----------------------------------------------------------------------------

/**
 * The game's save: the last record read or written, the values game code
 * keeps, and why an earlier save couldn't be used (`problem`, said once).
 */
export class SaveStore {
  /** The saved record (null: no save). */
  record: SaveRecord | null = null
  /** Values game code keeps (`game.save.set`): written with the next save. */
  readonly values: Record<string, unknown> = {}
  /** Why the save found at start couldn't be used, until someone says so (then null). */
  problem: SaveProblem | null = null
  /** A write failed (storage full or refused): said once. */
  writeFailed = false

  constructor(
    private readonly backend: SaveBackend,
    private readonly warn: (message: string) => void = (m) => console.warn(m),
  ) {
    let text: string | null = null
    try {
      text = backend.read()
    } catch {
      this.problem = 'unavailable'
      return
    }
    if (text === null || text === '') return
    const parsed = parseSave(text)
    if (!parsed.ok) {
      this.problem = parsed.problem
      this.warn(parsed.problem === 'newer' ? 'The saved game was made by a newer version of this game; starting fresh.' : 'The saved game could not be read; starting fresh.')
      return
    }
    this.record = parsed.record
    Object.assign(this.values, parsed.record.values)
  }

  /** Saved progress the gameplay kit can continue from. */
  get progress(): ProgressRecord | null {
    return this.record?.progress ?? null
  }

  /** Writes a save: the progress given (undefined: keep the saved progress) and the values kept now. */
  write(progress: ProgressRecord | null | undefined): boolean {
    const record: SaveRecord = {
      format: SAVE_FORMAT,
      version: SAVE_VERSION,
      savedAt: Date.now(),
      progress: progress === undefined ? (this.record?.progress ?? null) : progress,
      values: { ...this.values },
    }
    let text: string
    try {
      text = JSON.stringify(record)
    } catch (error) {
      this.warn(`The game could not be saved: a value kept with game.save.set is not plain data (${error instanceof Error ? error.message : String(error)}).`)
      return false
    }
    if (text.length > MAX_SAVE_CHARS) {
      this.warn(`The game could not be saved: it is ${Math.round(text.length / 1000)} kB, more than the ${MAX_SAVE_CHARS / 1000} kB a save may be. Keep less with game.save.set.`)
      return false
    }
    const ok = this.backend.write(text)
    if (!ok) {
      if (!this.writeFailed) this.warn('The game could not be saved here (the browser refused to keep it).')
      this.writeFailed = true
      return false
    }
    this.record = record
    this.writeFailed = false
    return true
  }

  /** Forgets the save and every kept value (a new game). */
  clear(): void {
    this.record = null
    for (const key of Object.keys(this.values)) delete this.values[key]
    this.backend.write(null)
  }

  /** The editor replaced (or cleared) the save while the game runs (Play menu › Clear saved progress). */
  replace(text: string | null): void {
    for (const key of Object.keys(this.values)) delete this.values[key]
    this.record = null
    this.problem = null
    if (!text) return
    const parsed = parseSave(text)
    if (!parsed.ok) return
    this.record = parsed.record
    Object.assign(this.values, parsed.record.values)
  }
}
