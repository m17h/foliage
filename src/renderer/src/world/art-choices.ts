/**
 * What the person chose for dropped art, remembered per file for the whole project
 * (`.foliage/art.json`, the engine's own folder: not part of the game, not in Assets):
 * after "Make it scenery" on a dropped ledge, the next drop of the same file is scenery
 * too (placed-art.ts `guessSolid`, the strongest signal there is).
 *
 * ```json
 * { "format": "foliage.art", "version": 1, "solid": { "art/ledge.sprite.json": true, "art/cloud.png": false } }
 * ```
 *
 * Keys are the file the object shows (a sprite's image or sheet, a model's file). The file
 * is small, read once per project and written after each choice.
 */
import { z } from 'zod'
import { PROJECT_DATA_DIR } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { projectStore } from '@/store/project'

export const ART_CHOICES_FILE = 'art.json'
const PATH = `${PROJECT_DATA_DIR}/${ART_CHOICES_FILE}`
/** Files remembered at most (the oldest choices go first). */
const MAX_FILES = 2000

const ArtChoicesSchema = z.object({
  format: z.literal('foliage.art'),
  version: z.literal(1),
  solid: z.record(z.string(), z.boolean()).default({}),
})

interface Loaded {
  project: string
  solid: Map<string, boolean>
}

let loaded: Loaded | null = null
let loading: Promise<Loaded> | null = null
let writing: Promise<unknown> = Promise.resolve()

const projectPath = () => projectStore.getState().project?.path ?? ''
const key = (path: string) => path.replaceAll('\\', '/')

/** Parses the file's text (null or broken: nothing remembered). */
export function parseArtChoices(text: string | null): Map<string, boolean> {
  if (!text) return new Map()
  try {
    const parsed = ArtChoicesSchema.safeParse(JSON.parse(text))
    return parsed.success ? new Map(Object.entries(parsed.data.solid)) : new Map()
  } catch {
    return new Map()
  }
}

export function serializeArtChoices(solid: ReadonlyMap<string, boolean>): string {
  const entries = [...solid].slice(-MAX_FILES)
  return `${JSON.stringify({ format: 'foliage.art', version: 1, solid: Object.fromEntries(entries) }, null, 2)}\n`
}

/** Reads the project's choices (once per project; later calls wait for the same read). */
export function loadArtChoices(): Promise<ReadonlyMap<string, boolean>> {
  const project = projectPath()
  if (loaded?.project === project) return Promise.resolve(loaded.solid)
  if (!loading) {
    loading = (async () => {
      const text = project ? await bridge.invoke('project:readDataFile', ART_CHOICES_FILE).catch(() => null) : null
      const next = { project, solid: parseArtChoices(typeof text === 'string' ? text : null) }
      if (projectPath() === project) loaded = next
      return next
    })().finally(() => {
      loading = null
    })
  }
  return loading.then((l) => l.solid)
}

/** The person's choice for a file: true solid, false scenery, undefined never chosen (or not read yet). */
export function rememberedSolid(path: string): boolean | undefined {
  if (!loaded || loaded.project !== projectPath()) return undefined
  return loaded.solid.get(key(path))
}

/** Remembers a choice for these files and writes the file (in order with earlier writes). */
export async function rememberSolid(paths: readonly string[], solid: boolean): Promise<void> {
  const map = new Map(await loadArtChoices())
  let changed = false
  for (const path of paths) {
    if (!path || path.startsWith('builtin:')) continue
    const k = key(path)
    if (map.get(k) === solid) continue
    // Newest last (the cap drops the oldest).
    map.delete(k)
    map.set(k, solid)
    changed = true
  }
  if (!changed) return
  const project = projectPath()
  loaded = { project, solid: map }
  const text = serializeArtChoices(map)
  writing = writing.then(() => (projectPath() === project ? bridge.invoke('project:writeFile', PATH, text) : null)).catch(() => null)
  await writing
}

/** For tests: forget what was read. */
export function resetArtChoices(): void {
  loaded = null
  loading = null
}
