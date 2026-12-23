/**
 * The demos' files as they ship: `src/demos/<id>/`, copied beside the compiled
 * main process (electron.vite.config.ts) and read only when a demo is opened,
 * so their pictures and models cost the app's start nothing. Their music comes
 * rendered (`.foliage/music/`, made by scripts/render-demo-music.mjs), so the
 * first Play has it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DemoId } from '@shared/demos'
import { SONG_CACHE_FOLDER } from '@shared/music/rendered'
import { PROJECT_DATA_DIR } from '@shared/project'

/** The compiled app has them beside its code; tests read the sources. */
const PLACES = ['demos', '../demos', '../../demos']

/** In a demo's folder for the engine, not for the person's copy: its Welcome card picture. */
const NOT_COPIED = new Set(['preview.jpg'])

const MUSIC = `${PROJECT_DATA_DIR}/${SONG_CACHE_FOLDER}/`

const TEXT = /\.(ts|mjs|js|json|md|txt|chunk|glsl|py)$/i

/** Every file of a demo by its path in the project: text as a string, everything else as bytes. */
export function readDemoFiles(demo: DemoId): [string, string | Uint8Array][] {
  const root = PLACES.map((place) => join(import.meta.dirname, place, demo)).find((path) => existsSync(path))
  if (!root) throw new Error(`The files of the ${demo} demo are missing from this installation. Reinstall Foliage.`)
  const files: [string, string | Uint8Array][] = []
  const walk = (folder: string): void => {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path)
      else if (!NOT_COPIED.has(path)) files.push([path, TEXT.test(path) ? readFileSync(join(root, path), 'utf8') : new Uint8Array(readFileSync(join(root, path)))])
    }
  }
  walk('')
  // As where the editor keeps them (main/music/song-cache.ts): never part of the project's history.
  if (files.some(([path]) => path.startsWith(MUSIC))) files.push([`${MUSIC}.gitignore`, '*\n'])
  return files
}
