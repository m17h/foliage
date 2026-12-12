/**
 * Export game: a standalone build of the open project that runs on another
 * computer with no Foliage installed (main process: src/main/export).
 *
 * The desktop build is for the operating system Foliage runs on: a folder with
 * `<Game Name>.exe` on Windows, `<Game Name>.app` on macOS, `<Game Name>` on
 * Linux, each also offered as a .zip. A web build can be made alone or alongside desktop.
 */

/** Folder (inside Documents) where exports go by default. */
export const EXPORTS_FOLDER = 'Foliage Exports'

export type ExportPlatform = 'win32' | 'darwin' | 'linux'

export interface ExportOptions {
  /** Name of the game: the window title and the program's name. Defaults to the project name. */
  name?: string
  /** Absolute folder the export is written to (created; its old contents are replaced). Defaults to `<Documents>/Foliage Exports/<name>`. */
  folder?: string
  /** Make a separate .zip for each selected build (default true). */
  zip?: boolean
  /** Also make a web version: a folder to put on a web host (default false). */
  web?: boolean
  /** Build only the web version, skipping desktop packaging. Takes precedence over web. */
  webOnly?: boolean
}

export function exportFolderName(name: string, webOnly: boolean): string {
  return webOnly ? `${name} (Web)` : name
}

export type ExportStep = 'saving' | 'checking' | 'building' | 'collecting' | 'copying' | 'zipping' | 'web' | 'done'

export interface ExportProgress {
  step: ExportStep
  /** Plain words for the person waiting. */
  message: string
  /** 0..1 for the whole export. */
  fraction: number
}

export interface ExportSummary {
  name: string
  platform: ExportPlatform
  /** "Windows", "macOS", "Linux". */
  platformLabel: string
  /** Folder that holds everything the export made. */
  folder: string
  /** The program to double-click (the .exe, the .app, or the Linux executable). */
  program: string | null
  /** The desktop build's folder (or the .app). */
  appPath: string | null
  zipPath: string | null
  webFolder: string | null
  webBytes: number | null
  webZipPath: string | null
  webZipBytes: number | null
  /** Bytes of the desktop build on disk, and of the .zip. */
  appBytes: number
  zipBytes: number | null
  /** Project files the game carries, and their bytes. */
  projectFiles: number
  projectBytes: number
  /** Bytes of the game's code (the bundle). */
  codeBytes: number
  /** Notes worth telling the person (left-out files, missing motion packs...). */
  notes: string[]
  durationMs: number
}

export type ExportResult = { ok: true; summary: ExportSummary } | { ok: false; error: string }

/** What the dialog shows before exporting. */
export interface ExportDefaults {
  name: string
  folder: string
  platform: ExportPlatform
  platformLabel: string
  /** The folder the default folder is in (`<Documents>/Foliage Exports`). */
  exportsRoot: string
}

/** Engine RPC (`game.export`), run by the main process: the agent's `export_game` tool. */
export interface ExportRpcMethods {
  'game.export': {
    params: ExportOptions
    result: ExportResult
  }
}

export const PLATFORM_LABELS: Record<ExportPlatform, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

export function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform as ExportPlatform] ?? platform
}

const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i
export const MAX_GAME_NAME = 80

/** Why a game name cannot be used as a program and folder name, or null when it can. */
export function gameNameProblem(raw: string): string | null {
  const name = raw.trim()
  if (!name) return 'Enter a name for the game.'
  if (INVALID_NAME_CHARS.test(name)) return 'The name cannot contain < > : " / \\ | ? *'
  if (/[. ]$/.test(name) || name.startsWith('.')) return 'The name cannot start or end with a period.'
  if (RESERVED_NAMES.test(name)) return 'This name is reserved by the system.'
  if (name.length > MAX_GAME_NAME) return `The name is too long (at most ${MAX_GAME_NAME} characters).`
  return null
}
