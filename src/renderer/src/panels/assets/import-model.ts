/**
 * Pure helpers for importing files from the user's computer (unit tested):
 * where an import goes, which drags carry files from the file manager, and
 * what to tell the user afterwards.
 */
import type { ImportResult } from '@shared/project'

/** Folder files go to by default: images belong in `assets/`, not loose at the project root. */
export const DEFAULT_IMPORT_FOLDER = 'assets'

/** Where an import into the folder shown in Assets lands: the folder itself, or `assets/` at the project root. */
export function importDestination(folder: string): string {
  return folder === '' ? DEFAULT_IMPORT_FOLDER : folder
}

/**
 * Development seam: synthetic drag events (automation cannot drive a real
 * drop from the file manager) carry absolute paths as JSON under this type.
 * Only honored in builds with the development hooks.
 */
export const TEST_PATHS_TYPE = 'application/x-folifoliage-test-paths'

/** The drag carries files from the operating system's file manager (or, with dev hooks, test paths). */
export function isOsFileDrag(types: readonly string[] | null | undefined, devHooks: boolean): boolean {
  if (!types) return false
  return types.includes('Files') || (devHooks && types.includes(TEST_PATHS_TYPE))
}

export interface ImportSummary {
  kind: 'success' | 'info' | 'warning' | 'error'
  title: string
  description?: string
  /** Project paths to show and select in Assets (copies, and files that were already in the project). */
  paths: string[]
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What to say after an import: "Imported 3 files", which ones failed and why. */
export function summarizeImport(result: ImportResult): ImportSummary {
  const copied = result.files.filter((f) => f.ok && !f.alreadyInProject)
  const existing = result.files.filter((f) => f.ok && f.alreadyInProject)
  const failed = result.files.flatMap((f) => (f.ok ? [] : [f]))
  const paths = result.files.flatMap((f) => (f.ok ? [f.path] : []))
  const reasons = failed.slice(0, 3).map((f) => `${f.name}: ${f.error}`)
  if (failed.length > 3) reasons.push(`and ${plural(failed.length - 3, 'more file')}`)
  const where = `Copied into ${result.folder || 'the project folder'}`

  if (failed.length === 0) {
    if (copied.length === 0) {
      return {
        kind: 'info',
        title: existing.length === 1 ? `${existing[0]!.name} is already in the project` : `These ${existing.length} files are already in the project`,
        description: 'Nothing was copied.',
        paths,
      }
    }
    const title = copied.length === 1 ? `Imported ${copied[0]!.name}` : `Imported ${plural(copied.length, 'file')}`
    const extra = existing.length ? ` ${plural(existing.length, 'file')} already in the project stayed where ${existing.length === 1 ? 'it was' : 'they were'}.` : ''
    return { kind: 'success', title, description: `${where}.${extra}`, paths }
  }
  if (paths.length === 0) {
    return {
      kind: 'error',
      title: failed.length === 1 ? `Could not import ${failed[0]!.name}` : `Could not import ${plural(failed.length, 'file')}`,
      description: failed.length === 1 ? failed[0]!.error : reasons.join('\n'),
      paths,
    }
  }
  return {
    kind: 'warning',
    title: `Imported ${copied.length + existing.length} of ${plural(result.files.length, 'file')}`,
    description: reasons.join('\n'),
    paths,
  }
}
