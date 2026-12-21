/** Reads every document and script of a project for the sounds it uses (shared/sound/usage). */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { documentSounds, isSoundFile, type SoundUses } from '@shared/sound/usage'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import { codeSounds } from './code-uses'

const SKIP = new Set(['node_modules', 'dist', 'build', 'boards', 'tests'])
const CODE = /\.(?:ts|tsx|js|jsx|mjs)$/i
/** Files that name no sound and can be big. */
const NOT_READ = /(?:^|\/)(?:package-lock|tsconfig)[^/]*\.json$|\.(?:pixel|terrain|bake|motion|anims)\.json$|\.d\.ts$/i
const MAX_BYTES = 12 * 1024 * 1024

async function walk(root: string, folder: string, out: string[]): Promise<void> {
  for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])) {
    const path = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isFile()) out.push(path)
    else if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.')) await walk(root, path, out)
  }
}

export async function projectSoundUses(root: string): Promise<SoundUses> {
  const paths: string[] = []
  await walk(root, '', paths)
  const sounds = paths.filter(isSoundFile)
  const result: SoundUses = { uses: [], behaviors: [], unclear: [] }
  for (const path of paths) {
    const code = CODE.test(path)
    if ((!code && !/\.json$/i.test(path)) || NOT_READ.test(path) || path === SOUND_BOOK_FILE) continue
    try {
      if ((await stat(join(root, path))).size > MAX_BYTES) continue
      const text = await readFile(join(root, path), 'utf8')
      if (code) {
        const { uses, unclear } = codeSounds(path, text, sounds)
        result.uses.push(...uses)
        result.unclear.push(...unclear)
      } else {
        const { uses, behaviors } = documentSounds(path, JSON.parse(text))
        result.uses.push(...uses)
        result.behaviors.push(...behaviors)
      }
    } catch {
      // Broken or gone: the editor says so where the file is shown.
    }
  }
  return result
}
