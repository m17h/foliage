/**
 * Every reusable object (`*.object.json`) of a project, for the game build:
 * the game reads them all when it starts, so `game.spawn("assets/objects/crate")`
 * works synchronously and a renamed object is still found by its id.
 */
import { readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { OBJECT_FILE_SUFFIX } from '@shared/objects/format'

const MAX_FILES = 5000
const MAX_DEPTH = 16

export async function scanObjectFiles(projectRoot: string): Promise<string[]> {
  const found: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || found.length >= MAX_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (found.length >= MAX_FILES) return
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, depth + 1)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(OBJECT_FILE_SUFFIX)) found.push(relative(projectRoot, full).split(sep).join('/'))
    }
  }
  await walk(projectRoot, 0)
  return found.sort()
}

/** The project's game data files (`data/*.data.json` tables, `data/*.inventory.json` inventories), sorted; the game reads them before its code runs. */
export async function scanDataFiles(projectRoot: string): Promise<string[]> {
  let entries
  try {
    entries = await readdir(join(projectRoot, 'data'), { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && /\.(?:data|inventory)\.json$/i.test(e.name))
    .map((e) => `data/${e.name}`)
    .sort()
    .slice(0, 200)
}

/** The project's screen filter files (`filters/*.filter.json`), sorted; the game reads them when it starts. */
export async function scanFilterFiles(projectRoot: string): Promise<string[]> {
  let entries
  try {
    entries = await readdir(join(projectRoot, 'filters'), { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.filter.json') && !e.name.startsWith('.'))
    .map((e) => `filters/${e.name}`)
    .sort()
    .slice(0, 64)
}
