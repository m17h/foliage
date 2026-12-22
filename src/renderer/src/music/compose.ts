/**
 * Songs for the AI (`compose_song`, and `describe_sound` of a song): writes or changes the file,
 * then measures it. A song with a mistake or without a real name is answered with what to fix, and
 * nothing is saved. What the person set by hand stays unless the call says otherwise.
 */
import { changeSong, keepHand, songText, type SongChange } from '@shared/music/edit'
import { isSongPath, SONG_FILE_SUFFIX, SONG_FOLDER, SONG_FORMAT, validateSong } from '@shared/music/format'
import { creditProblems } from '@shared/music/sources'
import { soundNameProblem, soundSlug } from '@shared/sound/names'
import type { SoundRpcMethods } from '@shared/sound/rpc'
import { patchEnvironment } from '@shared/look/patch'
import type { EngineCapture } from '@shared/engine-rpc'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { soundBook } from '@/sounds-page/store'
import { drawSong } from './picture'
import { loadSongCode } from './song-code'
import { songWorker } from './worker-client'

type Song = Record<string, unknown>

async function readSong(path: string): Promise<Song | null> {
  const text = await readProjectText(path)
  if (text === null) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error instanceof Error ? error.message : String(error)}): write it again with song.`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} is not a song: write it again with song.`)
  return value as Song
}

async function measure(path: string, song: Song): Promise<{ summary: string; picture: EngineCapture }> {
  const { summary, report, lanes } = await songWorker.run({ kind: 'check', path, song: await loadSongCode(song) })
  return { summary, picture: drawSong({ report, lanes }) }
}

/** What a song file sounds like, in words and a picture. */
export async function describeSongFile(path: string): Promise<{ summary: string; picture: EngineCapture }> {
  const song = await readSong(path)
  if (!song) throw new Error(`There is no ${path}.`)
  return measure(path, song)
}

/** Whole songs that were refused, by path: a slip in one field is corrected with `changes`, not by writing everything again. */
const drafts = new Map<string, Song>()

/** Places that say how loud, where or how wet, not what is played or on what. */
const MIX_ONLY = /^(tracks\/[^/]+\/(gain|levels|pan|sends|effects|mute|out)|buses|master|volume)(\/|$)/

const clean = (path: string): string => path.replaceAll('\\', '/').replace(/^\.\//, '')

export async function composeSong(p: SoundRpcMethods['song.compose']['params']): Promise<SoundRpcMethods['song.compose']['result']> {
  if (p.song && p.changes) throw new Error('Give song (the whole song) or changes (parts of it), not both.')
  if (!p.path && !p.song) throw new Error('Say which song: path ("music/lantern-street.song.json"), or song to write a new one.')
  if (p.path && !isSongPath(p.path)) throw new Error(`A song file ends in ${SONG_FILE_SUFFIX}: "${SONG_FOLDER}/lantern-street${SONG_FILE_SUFFIX}".`)
  if (p.song) {
    const problem = soundNameProblem(p.song.name, 'song')
    if (problem) throw new Error(`Nothing was saved. ${problem}`)
  }
  const path = clean(p.path ?? `${SONG_FOLDER}/${soundSlug(String(p.song?.name))}${SONG_FILE_SUFFIX}`)
  const before = await readSong(path).catch((error: unknown) => {
    // A broken file can be written anew, not changed in part.
    if (p.song) return null
    throw error
  })
  const draft = p.changes ? drafts.get(path) : undefined
  if (!p.changes) drafts.delete(path)
  if (!before && !p.song && !draft) throw new Error(`There is no ${path}. Write it with song.`)
  if (before && p.song && !p.path) throw new Error(`Nothing was saved: ${path} exists already ("${String(before.name)}"). Give path to write over it, or another name.`)

  const notes: string[] = []
  let song: Song = p.song ? { format: SONG_FORMAT, version: 1, ...p.song } : changeSong(draft ?? before!, (p.changes ?? []) as SongChange[])
  const writes = !!p.song || !!p.changes
  if (before && writes && !p.force) {
    const { song: merged, kept, lost } = keepHand(before, song)
    song = merged
    if (kept.length) notes.push(`Kept as the user set them by hand: ${kept.join(', ')}. The rest is as you wrote it (force: true only when the user asked to change exactly these).`)
    if (lost.length) notes.push(`The user had set these by hand, and they are gone from the song: ${lost.join(', ')}. Tell the user.`)
  }
  if (writes) {
    const problem = soundNameProblem(song.name, 'song')
    if (problem) throw new Error(`Nothing was saved. ${problem}`)
  }
  const whole = !!p.song || !!draft
  const checked = validateSong(song)
  if (!checked.ok) {
    if (whole) drafts.set(path, song)
    throw new Error(`${writes ? 'Nothing was saved. ' : ''}${path} has mistakes:\n${checked.error}\n${whole ? `Your song is kept as a draft: send only path "${path}" and changes that correct these places, not the whole song again.` : 'Fields: engine_reference("music").'}`)
  }
  drafts.delete(path)
  notes.push(...checked.warnings)
  if (soundBook().creditFree) {
    const whole = validateSong(await loadSongCode(song))
    const problems = whole.ok ? creditProblems(whole.doc) : []
    if (problems.length && writes) throw new Error(`Nothing was saved. The user wants only instruments that need no credit (the switch on the Sounds page).\n${problems.join('\n')}`)
    notes.push(...problems)
  }
  if (writes && JSON.stringify(song) !== JSON.stringify(before)) {
    const wrote = await bridge.invoke('project:writeFile', path, songText(song))
    if (!wrote.ok) throw new Error(`${path} could not be written: ${wrote.error}`)
    notes.push(`Saved ${path}; the game's audio of it is being made now.`)
  }
  if (p.scene) notes.push(playInScene(path))
  const { summary, picture } = await measure(path, song)
  const mixOnly = !!p.changes?.length && (p.changes as SongChange[]).every((c) => MIX_ONLY.test(c.at))
  const next = [
    'Picture: loudness per bar, the notes of every track (time across, pitch up), sections above.',
    'Read the lines above as if someone else wrote this song. Which part of your brief is not in them? What is the weakest thing in it: the tune, a sound, an accompaniment, a change between sections? Change that next, not only volumes.',
    ...(mixOnly ? ['This call changed only the mix. The notes and sounds are what they were.'] : []),
    'Nobody has listened to it yet: when you are done, say so, and what to listen for.',
  ]
  return { path, summary: [...notes, summary, ...(writes ? next : next.slice(0, 1))].join('\n'), picture }
}

/** Makes a song the open scene's music (one undo step). */
export function playInScene(path: string): string {
  const { doc } = sceneStore.getState()
  if (!doc) return 'No scene is open, so it is not set as scene music yet.'
  if (doc.environment.sound?.music === path) return `It is already the music of "${doc.name}".`
  sceneStore.getState().commit('Set scene music', () => patchEnvironment(doc, { sound: { music: path } }))
  return `It is now the music of the scene "${doc.name}".`
}
