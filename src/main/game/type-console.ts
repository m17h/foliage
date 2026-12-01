/**
 * Type errors for the editor's Console (shown to the user, not just Claude).
 *
 * After each successful build of the game code, the project is type-checked
 * once (type-check.ts; about 0.1 s with the native compiler) and the result
 * is sent to the editor (`game:types`), which lists the errors as possible
 * mistakes in the Console with their file:line. Builds only run when code
 * changed, so this costs nothing while the user edits scenes. Checks never
 * overlap: builds that finish while one runs share the next check, which
 * reports the newest build. A failed build is not checked (its own errors are
 * what matters); a check that cannot run reports nothing.
 */
import type { BuildMessage } from '@shared/play'
import type { GameBuildInfo, GameTypesInfo } from '@shared/ipc'
import type { TypeCheckResult } from './type-check'

/** At most this many errors reach the Console; the rest are counted. */
export const CONSOLE_TYPE_ERRORS = 50

/** The Console's list from a check: errors at a place the build already warned about are left out. */
export function consoleTypes(projectPath: string, buildId: number, result: TypeCheckResult, buildWarnings: readonly BuildMessage[] = []): GameTypesInfo {
  if (!result.checked) return { projectPath, buildId, checked: false, errors: [], total: 0 }
  const seen = new Set(buildWarnings.filter((m) => m.file).map((m) => `${m.file}:${m.line}`))
  const errors = result.errors.filter((e) => !(e.file && seen.has(`${e.file}:${e.line}`)))
  return {
    projectPath,
    buildId,
    checked: true,
    errors: errors.slice(0, CONSOLE_TYPE_ERRORS).map(({ code: _code, ...message }) => message),
    total: errors.length,
  }
}

export interface ConsoleTypeChecker {
  /** A build finished: check it when it succeeded (or queue it behind a running check). */
  afterBuild(info: GameBuildInfo): void
  /** The newest result sent (for an editor that missed the event), or null. */
  latest(projectPath: string): GameTypesInfo | null
  dispose(): void
}

/**
 * `check`: runs the type check for a project (null when type checks are off);
 * `send`: hands a result to the editor.
 */
export function createConsoleTypeChecker(check: (projectPath: string) => Promise<TypeCheckResult | null>, send: (info: GameTypesInfo) => void): ConsoleTypeChecker {
  let running = false
  let next: GameBuildInfo | null = null
  let last: GameTypesInfo | null = null
  let disposed = false

  const run = async (info: GameBuildInfo): Promise<void> => {
    running = true
    try {
      const result = await check(info.projectPath).catch(() => null)
      if (disposed || !result) return
      // A newer build of the same project is waiting: its check will report.
      if (next && next.projectPath === info.projectPath) return
      const types = consoleTypes(info.projectPath, info.result.id, result, info.result.warnings)
      if (!types.checked) return
      last = types
      send(types)
    } finally {
      running = false
      const queued = next
      next = null
      if (queued && !disposed) void run(queued)
    }
  }

  return {
    afterBuild(info) {
      if (disposed || !info.result.ok) return
      if (running) next = info
      else void run(info)
    },
    latest: (projectPath) => (last && last.projectPath === projectPath ? last : null),
    dispose() {
      disposed = true
      next = null
    },
  }
}
