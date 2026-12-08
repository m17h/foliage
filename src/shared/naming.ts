/**
 * The product's names on disk, now and before.
 *
 * The engine is called Foliage. Until November 2026 it was called "Agentic
 * Game Engine", and projects, settings and files written then use that name
 * ("agentic.project.json", `.agentic/`, `"format": "agentic.scene"`...).
 * The rule everywhere: write the new names, read both forever. Projects are
 * migrated in place when opened (src/main/project/migrate.ts), the user-data
 * folder on the first start under the new name (src/main/user-data-migration.ts),
 * and `format` ids as each file is next saved (`formatField` below turns the
 * old id into the new one when a file is read).
 *
 * This file (and the migration code) is where the old names live; a test
 * (src/main/naming.test.ts) fails if they show up anywhere else.
 */
import { z } from 'zod'

export const PRODUCT_NAME = 'Foliage'

/** Prefix of every engine file format id: `foliage.scene`, `foliage.sprite`... */
export const FORMAT_PREFIX = 'foliage.'

/** The names used before the rename to Foliage: read (and migrated), never written. */
export const LEGACY = {
  /** The product's old name: the old user-data folder is `<appData>/Agentic Game Engine`. */
  productName: 'Agentic Game Engine',
  /** Prefix of the old format ids (`agentic.scene`). */
  formatPrefix: 'agentic.',
  /** The old project manifest file. */
  manifestFile: 'agentic.project.json',
  /** The old engine folder inside a project (engine reference, Blender run records). */
  projectDataDir: '.agentic',
  /** The old default projects folder in Documents. */
  projectsFolder: 'Agentic Projects',
  /** Prefix of the editor's old localStorage keys (`age.shell.layout.v1`). */
  storagePrefix: 'age.',
} as const

/** `foliage.scene` -> `agentic.scene` (the id files had before the rename). */
export function legacyFormat(format: string): string {
  return format.startsWith(FORMAT_PREFIX) ? LEGACY.formatPrefix + format.slice(FORMAT_PREFIX.length) : format
}

/** True when `value` is the format id `format` or its pre-rename form. */
export function isFormat(value: unknown, format: string): boolean {
  return value === format || value === legacyFormat(format)
}

/**
 * The `format` field of an engine file: accepts the id, its pre-rename form
 * or nothing, and always gives the current id, so the next save writes it.
 */
export function formatField<F extends string>(format: F) {
  return z
    .union([z.literal(format), z.literal(legacyFormat(format))])
    .default(format)
    .transform((): F => format)
}

/**
 * A code name in plain words, sentence case: "TriggerArea" -> "Trigger area", "FollowCamera2D" ->
 * "Follow camera 2D", "HUDBar" -> "HUD bar", "player_stats" -> "Player stats". Acronyms and 2D/3D
 * keep their capitals.
 */
export function plainWords(name: string): string {
  const tokens = name.match(/\d+[dD](?![a-z])|[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []
  const kept = (t: string) => /^\d+[dD]$/.test(t) || (t.length > 1 && t === t.toUpperCase() && /[A-Z]/.test(t))
  const words = tokens.map((t, i) => (kept(t) ? t.toUpperCase() : i === 0 ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : t.toLowerCase()))
  return words.join(' ')
}
