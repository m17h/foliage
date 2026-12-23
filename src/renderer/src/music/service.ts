/**
 * Keeps every song of the open project, and every sound made by a program, rendered, so Play and exports only load audio. A song file
 * that appears or changes is rendered in the background; the game hears about it when the new audio
 * is there (a game that plays the song goes on with it from the same bar).
 */
import { create } from 'zustand'
import type { FileNode } from '@shared/project'
import { GAME_ORIGIN } from '@shared/play'
import { isSongRef as isSong, SONG_ROUTE, songRenderId } from '@shared/music/rendered'
import { isSoundPath } from '@shared/sound/format'
import { anyAudioKey, isRendered } from '@shared/program/any'
import { isPackage } from '@shared/program/packages'
import { isAnyRender, renderFiles, renderOf, type AnyRender } from '@shared/program/rendered'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { forgetSongCode, knownCode, loadSongCode, readCode, rememberCode, songNeeds } from './song-code'
import { songWorker } from './worker-client'

export { isSongRef as isSong } from '@shared/music/rendered'
/** For the editor: any version there is, also while the changed song is rendered again (the game gets only what is current). */
export const songAudioUrl = (file: string): string => `${GAME_ORIGIN}/${SONG_ROUTE}/${encodeURIComponent(file)}?any`

export interface SongStatus {
  /** What the game plays now (null: never rendered). */
  render: AnyRender | null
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
let opened = -1
/** Every song of the open project was looked at once and none is being rendered (scripts/render-demo-music.mjs). */
export const songsSettled = (): boolean => opened === session && !working
/** The code and sound files of each song, so it is rendered again when one changes. */
const needsOf = new Map<string, string[]>()
const queue: string[] = []
let working: Promise<void> | null = null

async function readRender(path: string): Promise<AnyRender | null> {
  try {
    const response = await fetch(songAudioUrl(`${songRenderId(path)}.json`), { cache: 'no-store' })
    if (response.ok) {
      const value: unknown = await response.json()
      return isAnyRender(value) ? value : null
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
  const forget = (): void => {
    needsOf.delete(path)
    if (useSongs.getState().songs[path]) useSongs.setState(({ songs: { [path]: _gone, ...songs } }) => ({ songs }))
  }
  if (text === null) return forget()
  let song: unknown
  try {
    song = JSON.parse(text)
  } catch (error) {
    // Other sounds say what is wrong with them where they are read (sounds-page/store).
    if (!isSong(path) && !useSongs.getState().songs[path]) return
    set(path, { rendering: false, error: `Not valid JSON: ${error instanceof Error ? error.message : String(error)}` })
    return
  }
  if (!isRendered(path, song)) return forget()
  song = await loadSongCode(song)
  if (mine !== session) return
  needsOf.set(path, songNeeds(song))
  const key = anyAudioKey(path, song)
  let known = useSongs.getState().songs[path]?.render ?? (await readRender(path))
  // Rendered before in another project (this one is a copy without its audio).
  if (known?.key !== key || renderOf(known) !== path) known = (await bridge.invoke('song:recallRender', path, key)) ?? known
  if (mine !== session) return
  if (known?.key === key && renderOf(known) === path) {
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

/**
 * The files the game plays of a song or sound as it is written now, once they are on disk (places
 * inside the project). Null when they cannot be made or are not there within `patience` ms.
 */
export function renderedFiles(path: string, key: string, patience = 60_000): Promise<string[] | null> {
  const look = (): string[] | null | undefined => {
    const now = useSongs.getState().songs[path]
    if (now?.render?.key === key && !now.rendering) return renderFiles(now.render).map((file) => `.foliage/music/${file}`)
    return now?.error && !now.rendering ? null : undefined
  }
  const here = look()
  // An error may be about the version before this one.
  if (here) return Promise.resolve(here)
  return new Promise((resolve) => {
    const done = (found: string[] | null): void => {
      clearTimeout(timer)
      stop()
      resolve(found)
    }
    const timer = setTimeout(() => done(null), patience)
    let busy = false
    const stop = useSongs.subscribe(() => {
      busy ||= !!useSongs.getState().songs[path]?.rendering
      const found = look()
      if (found || (found === null && busy)) done(found)
    })
  })
}

function songFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') songFiles(node.children ?? [], out)
    else if (isSong(node.path) || isSoundPath(node.path)) out.push(node.path.replaceAll('\\', '/'))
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
  if (mine === session) opened = mine
  if (mine === session) await bridge.invoke('song:prune', Object.keys(useSongs.getState().songs))
}

/** Reads a file songs and sounds are made with again. Versions note what its text was when it is another now. */
async function readAgain(file: string): Promise<void> {
  const known = knownCode(file)
  if (known === undefined) return forgetSongCode(file)
  const text = await readCode(file)
  if (text === known) return
  if (typeof known === 'string') for (const fn of codeListeners) fn([...needsOf].filter(([, files]) => files.includes(file)).map(([song]) => song), file, known)
  rememberCode(file, text)
}

/** Sounds that use npm packages, after the project's packages changed. */
async function readPackagesAgain(): Promise<void> {
  const used = new Set([...needsOf.values()].flat().filter(isPackage))
  const before = new Map([...used].map((file) => [file, knownCode(file)]))
  for (const file of used) await readAgain(file)
  const changed = [...used].filter((file) => knownCode(file) !== before.get(file))
  if (changed.length) enqueue([...needsOf].filter(([, files]) => files.some((f) => changed.includes(f))).map(([song]) => song))
}

/** The song or sound with its code and sounds as they are on disk now: word that a file changed may still be on its way. */
export async function songWithFiles<T>(song: T): Promise<T> {
  await loadSongCode(song)
  for (const file of songNeeds(song)) await readAgain(file)
  return loadSongCode(song)
}

export function startSongs(): void {
  void openProject(projectStore.getState().project?.path ?? null)
  projectStore.subscribe((state, before) => {
    if (state.project?.path !== before.project?.path) void openProject(state.project?.path ?? null)
  })
  bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    const path = event.path.replaceAll('\\', '/')
    if (isSong(path) || isSoundPath(path)) return enqueue([path])
    // Packages were installed, updated or removed.
    if (path === 'package.json' || path === 'package-lock.json') return void readPackagesAgain()
    const songs = [...needsOf].filter(([, files]) => files.includes(path)).map(([song]) => song)
    if (!songs.length) return
    void readAgain(path).then(() => enqueue(songs))
  })
}
