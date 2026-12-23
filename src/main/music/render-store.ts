/**
 * Rendered songs and sounds of every project, kept once more in the app's own data folder by what their audio
 * depends on (`key`). A project that is copied without its `.foliage` folder (from git, or a song file taken
 * into another project) has its music at once instead of rendering it again. The key covers the notes, the
 * instruments, their code and the recordings they play, so nothing old can be taken for new.
 *
 * A cache: what was used longest ago goes first when there is too much, and deleting the folder only means
 * rendering again.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { songRenderId } from '@shared/music/rendered'
import { isAnyRender, renderFiles, type AnyRender } from '@shared/program/rendered'
import type { SongAudioFile } from './song-cache'

const KEY = /^[0-9a-f]{16}$/
const NUMBERED = /[0-9]{1,3}\.ogg$/

export const RENDER_LIMITS = { bytes: 300 * 2 ** 20, days: 90 }

/** The same render for the song at another place: its files are named after where the song is. */
export function renderFor(render: AnyRender, path: string): { render: AnyRender; names: Map<string, string> } | null {
  const names = new Map<string, string>()
  for (const file of renderFiles(render)) {
    const number = NUMBERED.exec(file)?.[0]
    if (!number) return null
    names.set(file, `${songRenderId(path)}.${render.key}-${number}`)
  }
  const named = (file: string): string => names.get(file)!
  return {
    names,
    render: 'sound' in render
      ? { ...render, sound: path, takes: render.takes.map((steps) => steps.map(named)) }
      : { ...render, song: path, stems: render.stems.map((stem) => ({ ...stem, file: named(stem.file) })) },
  }
}

export interface RenderStore {
  keep(render: AnyRender, files: readonly SongAudioFile[]): Promise<void>
  /** The kept audio with this key, for the song at `path`; null when there is none. */
  recall(path: string, key: string): Promise<{ render: AnyRender; files: SongAudioFile[] } | null>
  tidy(): Promise<void>
}

export function openRenderStore(folder: string, limits = RENDER_LIMITS): RenderStore {
  const drop = (path: string): Promise<void> => rm(path, { recursive: true, force: true }).catch(() => undefined)

  async function tidy(): Promise<void> {
    const kept: { path: string; bytes: number; unused: number }[] = []
    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name)
      const info = await stat(path).catch(() => null)
      if (!info) continue
      const unused = Date.now() - info.mtimeMs
      // Being written now has another name for a moment.
      if (!KEY.test(name)) {
        if (unused > 60_000) await drop(path)
        continue
      }
      let bytes = 0
      for (const file of await readdir(path).catch(() => [])) bytes += (await stat(join(path, file)).catch(() => null))?.size ?? 0
      kept.push({ path, bytes, unused })
    }
    let total = 0
    for (const { path, bytes, unused } of kept.sort((a, b) => a.unused - b.unused)) {
      total += bytes
      if (total > limits.bytes || unused > limits.days * 86_400_000) await drop(path)
    }
  }

  return {
    tidy,
    async keep(render, files) {
      if (!isAnyRender(render) || !KEY.test(render.key)) return
      const place = join(folder, render.key)
      if (await stat(place).catch(() => null)) return
      const temp = join(folder, `.${randomBytes(6).toString('hex')}.tmp`)
      try {
        await mkdir(temp, { recursive: true })
        for (const name of renderFiles(render)) await writeFile(join(temp, NUMBERED.exec(name)![0]), files.find((f) => f.name === name)!.data)
        await writeFile(join(temp, 'render.json'), JSON.stringify(render))
        await rename(temp, place)
      } finally {
        await drop(temp)
      }
      await tidy()
    },
    async recall(path, key) {
      if (!KEY.test(key)) return null
      const place = join(folder, key)
      try {
        const render: unknown = JSON.parse(await readFile(join(place, 'render.json'), 'utf8'))
        const its = isAnyRender(render) && render.key === key && 'sound' in render === !path.toLowerCase().endsWith('.song.json') ? renderFor(render, path) : null
        if (!its) return null
        const files: SongAudioFile[] = []
        for (const [, name] of its.names) files.push({ name, data: new Uint8Array(await readFile(join(place, NUMBERED.exec(name)![0]))) })
        await utimes(place, new Date(), new Date()).catch(() => undefined)
        return { render: its.render, files }
      } catch {
        return null
      }
    },
  }
}
