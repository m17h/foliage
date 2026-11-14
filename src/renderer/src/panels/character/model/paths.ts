/** Project paths around a character file. */
import { resolveFrom } from '@shared/rig/load'

/** A path for `file` relative to the folder of `base` (both project-relative). */
export function relativeTo(base: string, file: string): string {
  const from = base.split('/').slice(0, -1)
  const to = file.split('/')
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/')
}

/** Project path of a source path written in a character file. */
export function projectPathOf(rigPath: string, relative: string): string | null {
  return resolveFrom(rigPath, relative)
}

/** File name without folders and the `.rig.json` suffix. */
export function characterStem(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.rig\.json$/i, '')
}

/** A part name from an image file name ("arm-front.png" -> "armFront"). */
export function partNameFromFile(path: string): string {
  const stem = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  const words = stem.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const name = words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w[0]!.toLowerCase() + w.slice(1))).join('')
  return /^[A-Za-z]/.test(name) ? name.slice(0, 40) : `part${name}`.slice(0, 40)
}
