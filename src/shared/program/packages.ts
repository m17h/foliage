/**
 * npm packages in a program: `import { Note } from "tonal"`, installed in the project (`npm install tonal`).
 * Each is one file in the program's own files, under a name no project file can have (`npm:tonal`): the
 * whole package as one script (main/music/packages.ts), with a first line that says what is in it. So a
 * program stays complete without the project, is made again when a package changes, and says whose work it uses.
 */
import type { SoundSource } from '../music/sources'

const PREFIX = 'npm:'
const NAME = /^(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~][\w.~-]*(?:\/[\w.~-]+)*$/i
const FIRST_LINE = /^\/\*foliage-package (\[.*\])\*\/\n/

export interface PackageInfo {
  name: string
  version: string
  licence: string
  by: string
  url: string
}

export const isPackage = (file: string): boolean => file.startsWith(PREFIX)
/** The file a package has in a program (null: not a package's name). */
export const packageFile = (name: string): string | null => (NAME.test(name) && !name.split('/').includes('..') ? PREFIX + name : null)
export const packageName = (file: string): string => file.slice(PREFIX.length)

/** The text of a package's file: what is in it, then its script. */
export const packageText = (infos: readonly PackageInfo[], code: string): string => `/*foliage-package ${JSON.stringify(infos).replaceAll('*/', '*\\/')}*/\n${code}`

/** Every package (and what those use themselves) in a program's files. */
export function packagesIn(files: Record<string, string> | undefined): PackageInfo[] {
  const found = new Map<string, PackageInfo>()
  for (const [file, text] of Object.entries(files ?? {})) {
    if (!isPackage(file)) continue
    try {
      for (const p of JSON.parse(FIRST_LINE.exec(text)?.[1] ?? '[]') as PackageInfo[]) found.set(`${p.name}@${p.version}`, p)
    } catch { /* not one of ours */ }
  }
  return [...found.values()]
}

/** The same for the Sources of a sound and the credits of an export. The sound carries no code of theirs, so none asks for a credit. */
export const packageSources = (files: Record<string, string> | undefined): SoundSource[] =>
  packagesIn(files).map((p) => ({ id: `${PREFIX}${p.name}`, name: `${p.name} ${p.version}`, by: p.by || 'its authors', licence: p.licence || 'not stated by the package', licenceUrl: '', url: p.url, credit: null }))
