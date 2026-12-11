/**
 * Saved progress of Play in the editor: the game's save (runtime/save.ts) as
 * the game sent it, kept per project in the editor's own storage. It is apart
 * from the saves of exported games (those live with the player), so testing
 * here never touches a player's save and the other way round.
 *
 * The game asks for it as it starts (the controller answers "ready" with
 * it), sends every save back, and Play menu › Clear saved progress forgets
 * it (a running game is told too).
 */
import { create } from 'zustand'

const PREFIX = 'foliage.playSave.v1:'
/** Largest save kept (the game refuses bigger ones anyway). */
export const MAX_PLAY_SAVE = 1_100_000

interface SavedProgressState {
  /** The open project has saved progress from Play. */
  has: boolean
}

export const useSavedProgress = create<SavedProgressState>(() => ({ has: false }))
export const savedProgressStore = useSavedProgress

let project: string | null = null

/**
 * Who started the game now running: the person (Play) or Claude (play_game). Claude's play tests keep
 * a save of their own, so they never leave the person's next Play continuing from where a test
 * stopped ("Continuing where you left off" in a game they have not played yet), and the person's
 * progress never makes Claude's tests start mid-level.
 */
export type PlaySaveOwner = 'player' | 'claude'
let owner: PlaySaveOwner = 'player'

/** Whose save the game that starts next reads and writes. */
export function setPlaySaveOwner(next: PlaySaveOwner): void {
  owner = next
}

export function playSaveOwner(): PlaySaveOwner {
  return owner
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

const keyOf = (projectPath: string, who: PlaySaveOwner = owner) => `${PREFIX}${projectPath.replace(/\\/g, '/').toLowerCase()}${who === 'claude' ? '#claude' : ''}`

/** The project now open (null: none): what the menu shows follows it (the person's own save). */
export function setSavedProgressProject(projectPath: string | null): void {
  project = projectPath
  useSavedProgress.setState({ has: projectPath ? readPlaySave(projectPath, 'player') !== null : false })
}

/** The saved progress of a project (of whoever plays now), or null. */
export function readPlaySave(projectPath: string, who: PlaySaveOwner = owner): string | null {
  try {
    return storage()?.getItem(keyOf(projectPath, who)) ?? null
  } catch {
    return null
  }
}

/** Keeps (or, with null, forgets) a project's saved progress. */
export function writePlaySave(projectPath: string, data: string | null): void {
  const s = storage()
  if (!s) return
  try {
    if (data === null || data === '') s.removeItem(keyOf(projectPath))
    else if (data.length <= MAX_PLAY_SAVE) s.setItem(keyOf(projectPath), data)
  } catch {
    // Storage full: the game plays on; its next save tries again.
  }
  if (projectPath === project) useSavedProgress.setState({ has: readPlaySave(projectPath, 'player') !== null })
}

/** Forgets the open project's saved progress (the person's and Claude's tests'). */
export function clearPlaySave(): void {
  if (!project) return
  try {
    storage()?.removeItem(keyOf(project, 'claude'))
  } catch {
    // Nothing to forget.
  }
  const saved = owner
  owner = 'player'
  writePlaySave(project, null)
  owner = saved
}

// --- the player's settings ------------------------------------------------------------------

/**
 * The player's settings from Play (runtime/settings.ts: volumes, their own keys), per project and
 * apart from the saved progress: Clear saved progress keeps them (the game's Settings screen has
 * "Reset to defaults" for the keys).
 */
const SETTINGS_PREFIX = 'foliage.playSettings.v1:'
/** Largest settings text kept (the game refuses bigger ones anyway). */
export const MAX_PLAY_SETTINGS = 210_000

const settingsKeyOf = (projectPath: string) => `${SETTINGS_PREFIX}${projectPath.replace(/\\/g, '/').toLowerCase()}`

/** A project's settings from Play, or null. */
export function readPlaySettings(projectPath: string): string | null {
  try {
    return storage()?.getItem(settingsKeyOf(projectPath)) ?? null
  } catch {
    return null
  }
}

/** Keeps (or, with null, forgets) a project's settings from Play. */
export function writePlaySettings(projectPath: string, data: string | null): void {
  const s = storage()
  if (!s) return
  try {
    if (data === null || data === '') s.removeItem(settingsKeyOf(projectPath))
    else if (data.length <= MAX_PLAY_SETTINGS) s.setItem(settingsKeyOf(projectPath), data)
  } catch {
    // Storage full: the game plays on with them; the next change tries again.
  }
}

/** A value kept with a project's settings from Play (`game.settings.get(key)`), or undefined. */
export function playSettingValue(projectPath: string, key: string): unknown {
  const text = readPlaySettings(projectPath)
  if (!text) return undefined
  try {
    const record = JSON.parse(text) as { values?: Record<string, unknown> }
    return record && typeof record === 'object' && record.values && typeof record.values === 'object' ? record.values[key] : undefined
  } catch {
    return undefined
  }
}

/**
 * Keeps a value with a project's settings from Play while no game runs (the editor's own choices for
 * Play, such as Play menu › Less shaking and flashing); a running game is told instead and keeps it itself.
 * Settings that cannot be read are left alone.
 */
export function setPlaySettingValue(projectPath: string, key: string, value: unknown): void {
  const text = readPlaySettings(projectPath)
  let record: { format: string; version: number; volumes: Record<string, unknown>; bindings: Record<string, unknown>; values: Record<string, unknown> }
  if (text) {
    try {
      record = JSON.parse(text)
    } catch {
      return
    }
    if (!record || typeof record !== 'object' || typeof record.values !== 'object' || record.values === null) return
  } else record = { format: 'foliage.settings', version: 1, volumes: {}, bindings: {}, values: {} }
  if (value === undefined) delete record.values[key]
  else record.values[key] = value
  writePlaySettings(projectPath, JSON.stringify(record))
}
