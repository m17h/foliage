/**
 * App settings in the main process (no Electron here, so the agent host can
 * read them): loaded once at startup from `<userData>/settings.json`, changed
 * through IPC (app-settings-ipc.ts). The agent reads them when each turn
 * starts, so a change applies from the next message to the AI.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_APP_SETTINGS, parseAppSettings, type AppSettings } from '../shared/app-settings'

let current: AppSettings = { ...DEFAULT_APP_SETTINGS }
let file: string | null = null

/** Reads the saved settings (defaults when there are none or the file is broken). */
export function loadAppSettings(dir: string): AppSettings {
  file = join(dir, 'settings.json')
  try {
    current = parseAppSettings(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    current = { ...DEFAULT_APP_SETTINGS }
  }
  return current
}

export function appSettings(): AppSettings {
  return current
}

/** Applies a change and saves it (atomically). Unknown fields are ignored. */
export function updateAppSettings(patch: Partial<AppSettings>): AppSettings {
  current = parseAppSettings({ ...current, ...patch })
  if (file) {
    try {
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(`${file}.tmp`, JSON.stringify(current, null, 2))
      renameSync(`${file}.tmp`, file)
    } catch { /* kept for this session; saving is tried again on the next change */ }
  }
  return current
}

/** For tests: back to the defaults, not saved anywhere. */
export function resetAppSettings(settings: Partial<AppSettings> = {}): void {
  file = null
  current = parseAppSettings({ ...DEFAULT_APP_SETTINGS, ...settings })
}
