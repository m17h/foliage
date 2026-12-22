/** What a person does on the Sounds page. Every change is one undo step (store.ts). */
import { changeSongByHand, type SongChange } from '@shared/music/edit'
import { isSongRef } from '@shared/music/rendered'
import { isAudioPath, isSoundPath } from '@shared/sound/format'
import type { SoundUse } from '@shared/sound/usage'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { importPaths } from '@/panels/assets/import'
import { openCodeView } from '@/panels/code/code-store'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { shellStore } from '@/shell/shell-store'
import { editorStore } from '@/store/editor'
import { projectStore } from '@/store/project'
import { tagForAi } from '@/tags/draft'
import { sceneStore } from '@/store/scene'
import { matchLoudness } from './facts'
import type { SoundItem } from './list'
import { soundName } from './names'
import { stopPlayer } from './player'
import { beginSoundGesture, changeSoundBook, commitSoundFiles, endSoundGesture, soundBook, soundDocument, updateSoundGesture } from './store'

/** The person's own sound files go here. */
export const OWN_SOUNDS = 'assets/sounds'

// --- replacing ----------------------------------------------------------------------------------

/** Plays `to` wherever the game asks for `ref`, as loud as the original was. One undo step. */
export async function replaceSound(ref: string, to: string): Promise<void> {
  if (to === ref) return putBack(ref)
  const project = projectStore.getState().project?.path
  const gain = await matchLoudness(ref, to)
  if (projectStore.getState().project?.path !== project) return
  stopPlayer()
  const name = soundName(ref)
  changeSoundBook(`Replace ${name}`, (book) => ({ ...book, swaps: { ...book.swaps, [ref]: { to, gain, volume: 1 } } }))
  toast.success(`${name} now plays ${soundName(to)}`, { description: 'Everywhere it is used, as loud as before. “Put back” brings the old sound back.' })
}

/** The original plays again. */
export function putBack(ref: string): void {
  if (!soundBook().swaps[ref]) return
  stopPlayer()
  changeSoundBook(`Put back ${soundName(ref)}`, (book) => {
    const { [ref]: _gone, ...swaps } = book.swaps
    return { ...book, swaps }
  })
}

/** How loud a replacement is next to the original (1: the same). `live` while a slider is dragged. */
export function setSwapVolume(ref: string, volume: number): void {
  changeSoundBook(`Volume of ${soundName(ref)}`, (book) => {
    const swap = book.swaps[ref]
    return swap ? { ...book, swaps: { ...book.swaps, [ref]: { ...swap, volume: Math.round(volume * 100) / 100 } } } : book
  })
}

/** Brings the person's own sound files into the project; says so when none of them is a sound. */
async function bringIn(paths: string[]): Promise<string[]> {
  const sounds = paths.filter(isAudioPath)
  if (!sounds.length) {
    toast.info('That is not a sound file', { description: 'Use wav, mp3, ogg, flac or m4a.' })
    return []
  }
  return (await importPaths(sounds, OWN_SOUNDS, { reveal: false, offerNextStep: false, quiet: true })).filter(isAudioPath)
}

export async function replaceWithFiles(ref: string, paths: string[]): Promise<void> {
  const [first] = await bringIn(paths.slice(0, 1))
  if (first) await replaceSound(ref, first)
}

export async function pickReplacement(ref: string): Promise<void> {
  const paths = await bridge.invoke('project:pickFilesToImport', 'sound').catch(() => [])
  if (paths.length) await replaceWithFiles(ref, paths)
}

/** Adds the person's own files to the project. The path of the first. */
export async function addSounds(paths?: string[]): Promise<string | null> {
  const picked = paths ?? (await bridge.invoke('project:pickFilesToImport', 'sound').catch(() => []))
  if (!picked.length) return null
  const added = await bringIn(picked)
  if (added.length) toast.success(added.length === 1 ? `${soundName(added[0]!)} is in the project` : `${added.length} sounds are in the project`, { description: 'Use it in place of another sound, as scene music, or on an object.' })
  return added[0] ?? null
}

/** Whether instruments that need a credit are offered in this project, here and to the AI. */
export function setCreditFree(on: boolean): void {
  changeSoundBook(on ? 'Only instruments that need no credit' : 'All instruments', ({ creditFree: _was, ...book }) => (on ? { ...book, creditFree: true } : book))
}

// --- names and use --------------------------------------------------------------------------------

export function renameSound(ref: string, name: string): void {
  const label = `Rename ${soundName(ref)}`
  const doc = isSongRef(ref) || isSoundPath(ref) ? soundDocument(ref) : null
  if (doc) commitSoundFiles(label, [{ path: ref, doc: isSongRef(ref) ? changeSongByHand(doc, [{ at: 'name', to: name }]) : { ...doc, name } }])
  else changeSoundBook(label, (book) => ({ ...book, names: { ...book.names, [ref]: name.slice(0, 80) } }))
}

/** Shows the place a sound is used in: the object, or the line of code. */
export async function showUse(use: SoundUse): Promise<void> {
  if (use.kind === 'code') {
    shellStore.getState().setScreen('world')
    openCodeView(use.file, use.line ? { line: use.line } : undefined)
    return
  }
  if (!/\.scene\.json$/i.test(use.file)) return
  if (sceneStore.getState().path !== use.file && !(await projectStore.getState().openScene(use.file))) return
  shellStore.getState().setScreen('world')
  if (use.entity) sceneStore.getState().select([use.entity])
  editorStore.getState().setPanelVisible('inspector', true)
}

export const canShowUse = (use: SoundUse): boolean => use.kind === 'code' || /\.scene\.json$/i.test(use.file)

// --- asking the AI --------------------------------------------------------------------------------

/** Puts a sound into the next message to the AI. The one place this page hands anything to it. */
export function askAboutSound(item: SoundItem | null, request = ''): void {
  if (!item) return draftAgentRequest(request)
  // The tag tells the agent the file, where it is used and what it was replaced with.
  tagForAi({ kind: 'sound', ref: { sound: item.ref }, name: item.name }, request ? { after: `: ${request}` } : {})
}

// --- songs ---------------------------------------------------------------------------------------

/** Changes a song by hand: one undo step, and the AI keeps what was set. */
export function changeSong(path: string, label: string, changes: SongChange[]): void {
  const doc = soundDocument(path)
  if (doc) commitSoundFiles(label, [{ path, doc: changeSongByHand(doc, changes) }])
}

/** The callbacks of a slider that changes one place of a song: live while dragged, one step at the end. `made`: what the file gets for a value. */
export function songGesture(path: string, label: string, at: string, made: (value: number) => unknown = (value) => value): { onChangeStart(): void; onChange(value: number): void; onChangeEnd(value: number): void; onCommit(value: number): void } {
  const change = (value: number): void => updateSoundGesture((base) => changeSongByHand(base, [{ at, to: made(value) }]))
  return {
    onChangeStart: () => {
      if (!beginSoundGesture(path, label)) return
      // Let go without moving: the slider says nothing then, and the drag must still end.
      window.addEventListener('pointerup', () => setTimeout(endSoundGesture), { once: true })
    },
    onChange: change,
    onChangeEnd: (value) => {
      change(value)
      endSoundGesture()
    },
    onCommit: (value) => changeSong(path, label, [{ at, to: made(value) }]),
  }
}

