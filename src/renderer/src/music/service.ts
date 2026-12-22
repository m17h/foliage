/**
 * Keeps every song of the open project rendered, so Play and exports only load audio. A song file
 * that appears or changes is rendered in the background; the game hears about it when the new audio
 * is there (a game that plays the song goes on with it from the same bar).
 */
import { create } from 'zustand'
import type { FileNode } from '@shared/project'
import { GAME_ORIGIN } from '@shared/play'
import { isSongRef as isSong, isSongRender, SONG_ROUTE, songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { forgetSongCode, knownCode, loadSongCode, songNeeds } from './song-code'
import { songWorker } from './worker-client'

export { isSongRef as isSong } from '@shared/music/rendered'
export const songAudioUrl = (file: string): string => `${GAME_ORIGIN}/${SONG_ROUTE}/${encodeURIComponent(file)}`

export interface SongStatus {
  /** What the game plays now (null: never rendered). */
  render: SongRender | null
  rendering: boolean
  /** Why it cannot be rendered. */
  error: string | null
  /** What the last render took, in milliseconds. */
  ms: { render: number; encode: number } | null
}

export const useSongs = create<{ songs: Record<string, SongStatus> }>(() => ({ songs: {} }))

const listeners = new Set<(path: string) => void>()
/** Calls `fn` when a song can be heard in its new version (or its volume or name changed). */
export function whenSongReady(fn: (path: string) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

type CodeListener = (songs: string[], file: string, text: string) => void
const codeListeners = new Set<CodeListener>()
/** Calls `fn` with the text a code file had when it changes, and the songs whose instruments it plays. */
export function whenSongCodeChanges(fn: CodeListener): () => void {
  codeListeners.add(fn)
  return () => codeListeners.delete(fn)
}

function set(path: string, change: Partial<SongStatus>): void {
  useSongs.setState(({ songs }) => ({ songs: { ...songs, [path]: { ...(songs[path] ?? { render: null, rendering: false, error: null, ms: null }), ...change } } }))
}

let session = 0
/** The code and sound files of each song, so it is rendered again when one changes. */
const needsOf = new Map<string, string[]>()
const queue: string[] = []
let working: Promise<void> | null = null

async function readRender(path: string): Promise<SongRender | null> {
  try {
    const response = await fetch(songAudioUrl(`${songRenderId(path)}.json`), { cache: 'no-store' })
    if (response.ok) {
      const value: unknown = await response.json()
      return isSongRender(value) ? value : null
    }
    await response.body?.cancel()
  } catch {
    // Not rendered yet.
  }
  return null
}

async function refresh(path: string, mine: number): Promise<void> {
  const text = await readProjectText(path)
  if (mine !== session) return
  if (text === null) {
    useSongs.setState(({ songs: { [path]: _gone, ...songs } }) => ({ songs }))
    return
  }
  let song: unknown
  try {
    song = JSON.parse(text)
  } catch (error) {
    set(path, { rendering: false, error: `Not valid JSON: ${error instanceof Error ? error.message : String(error)}` })
    return
  }
  song = await loadSongCode(song)
  if (mine !== session) return
  needsOf.set(path, songNeeds(song))
  const known = useSongs.getState().songs[path]?.render ?? (await readRender(path))
  if (mine !== session) return
  if (known?.key === songAudioKey(song) && known.song === path) {
    set(path, { render: known, rendering: false, error: null })
  } else {
    set(path, { render: known, rendering: true, error: null })
    try {
      await songWorker.checked()
      if (mine !== session) return
      const { render, files, ms } = await songWorker.run({ kind: 'files', path, song })
      if (mine !== session) return
      const saved = await bridge.invoke('song:saveRender', render, files)
      if (mine !== session) return
      if (!saved.ok) throw new Error(saved.error)
      set(path, { render, rendering: false, error: null, ms })
    } catch (error) {
      if (mine === session) set(path, { rendering: false, error: error instanceof Error ? error.message : String(error) })
      return
    }
  }
  for (const fn of listeners) fn(path)
}

async function work(): Promise<void> {
  const mine = session
  while (queue.length && mine === session) await refresh(queue.shift()!, mine)
}

function enqueue(paths: readonly string[]): void {
  for (const path of paths) if (!queue.includes(path)) queue.push(path)
  // After the current turn, so several files written together are one round of work.
  working ??= Promise.resolve().then(work).finally(() => {
    working = null
    if (queue.length) enqueue([])
  })
}

/** Resolves when every song of the project is rendered, or cannot be (an export waits for this). */
export async function songsReady(): Promise<void> {
  while (working) await working
}

function songFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') songFiles(node.children ?? [], out)
    else if (isSong(node.path)) out.push(node.path.replaceAll('\\', '/'))
  }
  return out
}

async function openProject(path: string | null): Promise<void> {
  const mine = ++session
  queue.length = 0
  needsOf.clear()
  forgetSongCode(null)
  useSongs.setState({ songs: {} })
  if (!path) return
  const songs = songFiles(await bridge.invoke('project:listFiles'))
  if (mine !== session) return
  enqueue(songs)
  await songsReady()
  if (mine === session) await bridge.invoke('song:prune', Object.keys(useSongs.getState().songs))
}

export function startSongs(): void {
  void openProject(projectStore.getState().project?.path ?? null)
  projectStore.subscribe((state, before) => {
    if (state.project?.path !== before.project?.path) void openProject(state.project?.path ?? null)
  })
  bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    const path = event.path.replaceAll('\\', '/')
    if (isSong(path)) return enqueue([path])
    const songs = [...needsOf].filter(([, files]) => files.includes(path)).map(([song]) => song)
    if (!songs.length) return
    const text = knownCode(path)
    if (typeof text === 'string') for (const fn of codeListeners) fn(songs, path, text)
    forgetSongCode(path)
    enqueue(songs)
  })
}
