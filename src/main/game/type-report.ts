/**
 * Where the type check (type-check.ts) reaches Claude: `check_game_code`
 * (with the build's own messages), the check after Claude writes code files
 * or runs a command that changes them, a line in `play_game`'s report, and
 * the project's types being refreshed when it opens. None of these ever
 * fails because of the type check: a check that cannot run says so or stays
 * quiet.
 */
import type { BuildMessage } from '@shared/play'
import { getCurrentProject } from '../project/state'
import { apiIndex } from './api-lookup'
import { getEnginePaths } from './engine-paths'
import { engineTypesFolder, formatTypeErrors, isGameCodePath, prepareProjectTypes, typeCheckProject, type TypeCheckResult, type TypesOptions } from './type-check'

let enabled = false
let cacheRoot: string | undefined

/**
 * Turns the type check on for the running app (game/index.ts `registerGame`); off, everything here
 * does nothing (tests of other modules). `cache`: where engine type packs are kept (default: temp folder).
 */
export function enableGameTypeChecks(on = true, cache?: string): void {
  enabled = on
  cacheRoot = cache
}

function typesOptions(): TypesOptions | null {
  if (!enabled) return null
  const engine = getEnginePaths()
  return engine ? { engine, ...(cacheRoot ? { cacheRoot } : {}) } : null
}

/** What the engine's types say about these names, and names near to those not found; null when the types cannot be read. */
export async function lookUpApi(names: readonly string[]): Promise<{ found: Map<string, string>; near: Map<string, string[]> } | null> {
  const options = typesOptions()
  if (!options) return null
  try {
    const index = await apiIndex(await engineTypesFolder(options))
    const found = new Map<string, string>()
    const near = new Map<string, string[]>()
    for (const name of names) {
      const text = index.find(name)
      if (text) found.set(name, text)
      else near.set(name, index.near(name))
    }
    return { found, near }
  } catch {
    return null
  }
}

/** Rewrites the project's copy of the engine types when the engine changed (project open). Never blocks or fails the open. */
export function refreshProjectTypes(root: string): void {
  const options = typesOptions()
  if (!options) return
  void prepareProjectTypes(root, { ...options, refresh: true }).catch((error: unknown) => {
    console.warn(`The engine's types could not be written into the project: ${error instanceof Error ? error.message : String(error)}`)
  })
}

/** After Claude changed files (a write, or a command): type errors when any of them is game code; null when clean or not checkable. */
export async function typeReportAfterChange(root: string, files: readonly string[]): Promise<string | null> {
  const code = files.filter(isGameCodePath)
  const options = typesOptions()
  if (!code.length || !options) return null
  try {
    const result = await typeCheckProject(root, { ...options, focus: code })
    return formatTypeErrors(result, { focus: code })
  } catch {
    return null
  }
}

/** The whole project's type check for the editor's Console (type-console.ts); null when type checks are off or it could not run. */
export async function typeCheckForConsole(root: string): Promise<TypeCheckResult | null> {
  const options = typesOptions()
  if (!options) return null
  return typeCheckProject(root, options).catch(() => null)
}

/** What `check_game_code` reports about types (at most `max` errors, with a count). */
export interface TypesSummary {
  checked: boolean
  count: number
  errors: BuildMessage[]
  note?: string
}

const MAX_LISTED = 10

/**
 * The type check for `check_game_code`. Errors where the build already
 * reported something (same file and line) are left out, and so are syntax
 * errors when the build failed: the build's messages say it.
 */
export async function checkTypesForBuild(root: string, build: { ok: boolean; errors: readonly BuildMessage[]; warnings: readonly BuildMessage[] }): Promise<TypesSummary> {
  const options = typesOptions()
  if (!options) return { checked: false, count: 0, errors: [], note: 'Types were not checked: the engine files were not found.' }
  let result: TypeCheckResult
  try {
    result = await typeCheckProject(root, options)
  } catch (error) {
    return { checked: false, count: 0, errors: [], note: `Types were not checked (${error instanceof Error ? error.message : String(error)}).` }
  }
  return summarizeTypes(result, build)
}

export function summarizeTypes(result: TypeCheckResult, build: { ok: boolean; errors: readonly BuildMessage[]; warnings: readonly BuildMessage[] }): TypesSummary {
  if (!result.checked) return { checked: false, count: 0, errors: [], ...(result.note ? { note: result.note } : {}) }
  const seen = new Set([...build.errors, ...build.warnings].filter((m) => m.file).map((m) => `${m.file}:${m.line}`))
  const errors = result.errors.filter((e) => !(e.file && seen.has(`${e.file}:${e.line}`)) && !(!build.ok && e.code >= 1000 && e.code < 2000))
  return {
    checked: true,
    count: errors.length,
    errors: errors.slice(0, MAX_LISTED).map(({ code: _code, ...message }) => message),
    ...(errors.length ? { note: 'Type errors do not stop the game from running, but are usually real mistakes (a misspelled name, a wrong argument): fix them.' } : {}),
  }
}

/** A line for `play_game`'s report when the game code has type errors; null when it has none (or no project is open). */
export async function playTypeNote(): Promise<string | null> {
  const project = getCurrentProject()
  const options = typesOptions()
  if (!project || !options) return null
  try {
    const result = await typeCheckProject(project.path, options)
    if (!result.checked || !result.errors.length) return null
    const first = result.errors[0]!
    const where = first.file ? `${first.file}${first.line ? `:${first.line}` : ''} ` : ''
    const n = result.errors.length
    return `Type check: ${n} error${n === 1 ? '' : 's'} in game code (they don't stop Play), first: ${where}${first.text} check_game_code lists them.`
  } catch {
    return null
  }
}
