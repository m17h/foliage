/**
 * Songs and sounds for the AI (`compose_song`, and `describe_sound` of what it makes): writes or
 * changes the file, then measures it, however it is made (a program, tracks, a recipe). A song with a mistake or without a real name is answered with what to fix, and
 * nothing is saved. What the person set by hand stays unless the call says otherwise.
 */
import { isFault } from '@shared/music/check'
import { changeSong, keepHand, songText, type SongChange } from '@shared/music/edit'
import { isSongPath, SONG_FILE_SUFFIX, SONG_FOLDER, SONG_FORMAT, validateSong } from '@shared/music/format'
import { anyAudioKey } from '@shared/program/any'
import { isProgram, TUNING } from '@shared/program/format'
import { followedBy } from '@shared/program/notes'
import { NOT_HEARD, type ProgramDrawing } from '@shared/program/report'
import { programCreditProblems } from '@shared/program/sources'
import { validateAnySong } from '@shared/program/song'
import { isSoundPath, SOUND_FILE_SUFFIX, SOUND_FORMAT, validateSound } from '@shared/sound/format'
import { creditProblems } from '@shared/music/sources'
import { choiceSong } from '@shared/music/versions'
import { soundNameProblem, soundSlug } from '@shared/sound/names'
import type { SoundRpcMethods } from '@shared/sound/rpc'
import { patchEnvironment } from '@shared/look/patch'
import type { EngineCapture } from '@shared/engine-rpc'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { flushSoundFiles, soundBook, soundDocument, soundFileChanged } from '@/sounds-page/store'
import { BEFORE, keepVersion, NOW, offerVersions, sideNamed, versionNotes } from '@/sounds-page/versions'
import { openSoundsPage, SOUNDS_VIEW } from '@/sounds-page/ui-store'
import { useDataUi } from '@/game-data/ui-store'
import { shellStore } from '@/shell/shell-store'
import { describeLoaded, loadFresh } from '@/sound/measure-sound'
import { toast } from '@/components/ui'
import { drawSong } from './picture'
import { drawProgram } from './program-picture'
import { renderedFiles, songWithFiles } from './service'
import { codeFilesOf, knownCode, loadSongCode } from './song-code'
import { songWorker } from './worker-client'

type Song = Record<string, unknown>

const suffixes = `${SONG_FILE_SUFFIX} or ${SOUND_FILE_SUFFIX}`
const kindOf = (path: string): 'song' | 'sound' => (isSoundPath(path) ? 'sound' : 'song')

/** Whether a file can be used as it is written. */
function validate(path: string, doc: unknown): { ok: true; warnings: string[] } | { ok: false; error: string } {
  const r = isSoundPath(path) ? validateSound(doc) : validateAnySong(doc)
  return r.ok ? { ok: true, warnings: r.warnings } : { ok: false, error: r.error }
}

/** A whole file as the AI gave it: what every file of its kind starts with goes first. */
const started = (path: string, doc: Song): Song => ({ format: isSoundPath(path) ? SOUND_FORMAT : SONG_FORMAT, version: 1, ...doc })

/** A new file made by a program has its recordings tuned by ear; one that was made before that keeps sounding as it does, however often it is written anew. */
function tuned(song: Song, before: Song | null): Song {
  if (!isProgram(song) || song.tuning !== undefined) return song
  if (!before || !isProgram(before)) return { ...song, tuning: TUNING }
  return before.tuning === undefined ? song : { ...song, tuning: before.tuning }
}

async function readSong(path: string): Promise<Song | null> {
  const text = await readProjectText(path)
  if (text === null) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error instanceof Error ? error.message : String(error)}): write it again with song.`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} is not a ${kindOf(path)}: write it again with song.`)
  return value as Song
}

interface Measured {
  summary: string
  picture: EngineCapture
  loudness: number
  seconds: number
  takes: number
  volume: number | null
  faults: string[]
  drawing?: ProgramDrawing
}

async function measure(path: string, song: Song): Promise<Measured> {
  const whole = await songWithFiles(song)
  const volume = typeof song.volume === 'number' ? song.volume : 0.8
  if (isProgram(song)) {
    const { summary, drawing, loudness, faults } = await songWorker.run({ kind: 'report', path, song: whole })
    return { summary, picture: drawProgram(drawing), loudness, seconds: drawing.sounds[0]!.seconds, takes: typeof song.takes === 'number' ? song.takes : 1, volume, faults, drawing }
  }
  if (isSoundPath(path)) {
    return { ...describeLoaded(path, await loadFresh(path, JSON.stringify(song))), takes: 1, volume, faults: [] }
  }
  const { summary, report, lanes } = await songWorker.run({ kind: 'check', path, song: whole })
  return { summary, picture: drawSong({ report, lanes }), loudness: report.analysis.loudness.integrated, seconds: report.seconds, takes: 1, volume, faults: report.findings.filter(isFault).map((f) => f.message) }
}

/** What the file promises the person and the code does not follow. */
function notFollowed(path: string, song: Song): string[] {
  if (isSoundPath(path) || !isProgram(song) || !song.code) return []
  const by = followedBy(codeFilesOf(song).map((file) => knownCode(file) ?? ''), Array.isArray(song.score) && song.score.length > 0)
  const idle = [song.tempo && !by.tempo ? 'tempo' : '', Array.isArray(song.sections) && song.sections.length > 1 && !by.sections ? 'sections' : ''].filter(Boolean)
  return idle.length ? [`The code does not go by the file's ${idle.join(' and ')}, so the person cannot change ${idle.length > 1 || idle[0] === 'sections' ? 'them' : 'it'} by hand: read audio.song.beat, audio.song.bar and audio.song.sections instead of numbers of your own.`] : []
}

/** Where the game's audio of a file is, once it is there. */
async function audioLine(path: string, song: Song): Promise<string[]> {
  if (!isProgram(song)) return []
  const files = await renderedFiles(path, anyAudioKey(path, await loadSongCode(song)))
  if (!files) return []
  const some = files.length > 6 ? `${files.slice(0, 6).join(', ')} and ${files.length - 6} more` : files.join(', ')
  return [`What the game plays (Ogg Opus, 48 kHz; made for you, never write there): ${some}.${song.loop === false || (isSoundPath(path) && song.loop !== true) ? '' : ' The file starts 0.25 s before the loop does and goes on 0.25 s after its end.'}`]
}

/** What a song (or a sound made by a program) sounds like, in words and a picture. */
export async function describeSongFile(path: string): Promise<Measured> {
  const song = await readSong(path)
  if (!song) throw new Error(`There is no ${path}.`)
  const valid = validate(path, song)
  if (!valid.ok) throw new Error(`${path} has mistakes:\n${valid.error}`)
  const measured = await measure(path, song)
  return { ...measured, summary: [...versionNotes(path), measured.summary, ...(await audioLine(path, song))].join('\n') }
}

/** Whole songs that were refused, by path: a slip in one field is corrected with `changes`, not by writing everything again. */
const drafts = new Map<string, Song>()

/** Places that say how loud, where or how wet, not what is played or on what. */
const MIX_ONLY = /^(tracks\/[^/]+\/(gain|levels|pan|sends|effects|mute|out)|buses|master|volume)(\/|$)/

const clean = (path: string): string => path.replaceAll('\\', '/').replace(/^\.\//, '')

/** What stands in the way of a project that wants no credits. */
async function creditTrouble(song: Song): Promise<string[]> {
  if (!soundBook().creditFree) return []
  const full = await loadSongCode(song)
  if (isProgram(song)) return programCreditProblems(full)
  const whole = validateSong(full)
  return whole.ok ? creditProblems(whole.doc) : []
}
const NO_CREDITS = 'The user wants only instruments that need no credit (the switch on the Sounds page).'

async function save(path: string, song: Song): Promise<void> {
  const wrote = await bridge.invoke('project:writeFile', path, songText(song))
  if (!wrote.ok) throw new Error(`${path} could not be written: ${wrote.error}`)
}

type Compose = SoundRpcMethods['song.compose']

/** Offers versions of a song: the user hears them side by side and keeps one (sounds-page/Compare). A new song starts as the first. */
async function offer(p: Compose['params']): Promise<Compose['result']> {
  const versions = p.versions!
  for (const v of versions) if (v.song) v.song = started(p.path ?? '', v.song)
  const path = clean(p.path ?? `${SONG_FOLDER}/${soundSlug(String(versions[0]!.song?.name))}${SONG_FILE_SUFFIX}`)
  const now = await readSong(path)
  if (now && !p.path) throw new Error(`Nothing was offered: ${path} exists already ("${String(now.name)}"). Give path to offer versions of it, or another name.`)
  if (!now && versions.length < 2) throw new Error('A new song needs at least two versions to choose from; write a single one with song.')
  const names = versions.map((v) => v.name.trim().toLowerCase())
  if (new Set(names).size < names.length || names.some((n) => n === BEFORE || n === NOW)) throw new Error('Every version needs a name of its own that says what is different ("Rising line", "Slow and low"), not "before" or "now".')
  const problems: string[] = []
  const kept = new Set<string>()
  const offered: { name: string; about?: string; song: Song }[] = []
  for (const v of versions) {
    try {
      let song: Song = tuned(choiceSong(now, v), now)
      if (now && !p.force) {
        const merged = keepHand(now, song)
        song = merged.song
        for (const at of merged.kept) kept.add(at)
      }
      const checked = validate(path, song)
      const wrong = [soundNameProblem(song.name, kindOf(path)), checked.ok ? null : checked.error, ...(checked.ok ? await creditTrouble(song) : [])].filter(Boolean)
      if (wrong.length) problems.push(`Version "${v.name}":\n${wrong.join('\n')}`)
      offered.push({ name: v.name.trim(), ...(v.about ? { about: v.about } : {}), song })
    } catch (error) {
      problems.push(`Version "${v.name}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (problems.length) throw new Error(`Nothing was offered. Send all versions again with these places corrected.\n${problems.join('\n')}`)
  const heard: Awaited<ReturnType<typeof measure>>[] = []
  for (const v of offered) heard.push(await measure(path, v.song))
  if (!now) {
    await save(path, offered[0]!.song)
    await soundFileChanged(path)
  }
  offerVersions(path, p.ask, offered)
  // Shown there already when the Sounds page is open.
  if (shellStore.getState().screen !== 'data' || useDataUi.getState().selected !== SOUNDS_VIEW) toast.info(`${offered.length === 1 ? 'A new version' : `${offered.length} versions`} of ${String(offered[0]!.song.name)} to listen to`, { description: 'Hear them side by side and keep the one you like.', action: { label: 'Listen', onClick: () => openSoundsPage(path) } })
  const summary = [
    now ? `Offered; ${path} stays as it is until the user picks one.` : `Offered; ${path} holds "${offered[0]!.name}" until the user picks one.`,
    'They hear the versions side by side, equally loud, on the Sounds page (Data, Music and sounds). Tell them what to listen for, then stop: which one they kept and their note come with their next message. If they tell you in the conversation, use keep. The others go by themselves.',
    ...(kept.size ? [`In every version, as the user set them by hand: ${[...kept].join(', ')}.`] : []),
    ...(p.scene ? [playInScene(path)] : []),
    ...heard.map((h, i) => `\n## ${offered[i]!.name}\n${h.summary}`),
    '\nPictures in the same order.',
  ].join('\n')
  return { path, summary, picture: heard[0]!.picture, more: heard.slice(1).map((h) => h.picture) }
}

/** Settles a comparison for the user, who said in the conversation which version they want. */
async function keep(p: Compose['params']): Promise<Compose['result']> {
  if (!p.path) throw new Error('Say of which file: path.')
  const path = clean(p.path)
  if (!soundDocument(path)) throw new Error(`There is no ${path}.`)
  const { side, sides } = sideNamed(path, p.keep!)
  const { lost } = keepVersion(path, side, sides, { by: 'ai' })
  await flushSoundFiles()
  const { summary, picture } = await measure(path, soundDocument(path)!)
  return {
    path,
    summary: [
      side.version ? `${path} is ${side.id === BEFORE ? 'the version from before the last changes' : `"${side.name}"`} now (one undo step).` : `${path} stays as it is now.`,
      ...(lost.length ? [`The user had set these by hand since, and they are not in it: ${lost.join(', ')}. Tell the user; Undo on the Sounds page brings them back.`] : []),
      summary,
    ].join('\n'),
    picture,
  }
}

export async function composeSong(p: Compose['params']): Promise<Compose['result']> {
  if ([p.song, p.changes, p.versions, p.keep].filter((x) => x !== undefined).length > 1) throw new Error('Give one of song (the whole song), changes (parts of it), versions (to choose from) or keep.')
  if (p.path && !isSongPath(p.path) && !isSoundPath(p.path)) throw new Error(`path is the file of the song or sound and ends in ${suffixes}: "${SONG_FOLDER}/lantern-street${SONG_FILE_SUFFIX}", "sounds/gate-creak${SOUND_FILE_SUFFIX}".${/\.(?:m?js|ts)$/i.test(p.path) ? ' The program itself is named in it: "code".' : ''}`)
  if (p.versions) return offer(p)
  if (p.keep) return keep(p)
  if (!p.path && !p.song) throw new Error('Say which song: path ("music/lantern-street.song.json"), or song to write a new one.')
  if (p.song) {
    const problem = soundNameProblem(p.song.name, kindOf(p.path ?? ''))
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
  const kind = kindOf(path)
  let song: Song = tuned(p.song ? started(path, p.song) : changeSong(draft ?? before!, (p.changes ?? []) as SongChange[]), before)
  const writes = !!p.song || !!p.changes
  if (before && writes && !p.force) {
    const { song: merged, kept, lost } = keepHand(before, song)
    song = merged
    if (kept.length) notes.push(`Kept as the user set them by hand: ${kept.join(', ')}. The rest is as you wrote it (force: true only when the user asked to change exactly these).`)
    if (lost.length) notes.push(`The user had set these by hand, and they are gone from the ${kind}: ${lost.join(', ')}. Tell the user.`)
  }
  if (writes) {
    const problem = soundNameProblem(song.name, kind)
    if (problem) throw new Error(`Nothing was saved. ${problem}`)
  }
  const whole = !!p.song || !!draft
  const checked = validate(path, song)
  if (!checked.ok) {
    if (whole) drafts.set(path, song)
    throw new Error(`${writes ? 'Nothing was saved. ' : ''}${path} has mistakes:\n${checked.error}\n${whole ? `It is kept as a draft: send only path "${path}" and changes that correct these places, not all of it again.` : `Fields: engine_reference("${isProgram(song) ? 'sound-as-code' : isSoundPath(path) ? 'sound' : 'music'}").`}`)
  }
  drafts.delete(path)
  notes.push(...checked.warnings)
  const problems = await creditTrouble(song)
  if (problems.length && writes) throw new Error(`Nothing was saved. ${NO_CREDITS}\n${problems.join('\n')}`)
  notes.push(...problems)
  const byProgram = isProgram(song)
  if (writes && JSON.stringify(song) !== JSON.stringify(before)) {
    await save(path, song)
    notes.push(byProgram ? `Saved ${path}.` : `Saved ${path}; the game's audio of it is being made now.`)
  }
  if (p.scene) notes.push(playInScene(path))
  notes.push(...versionNotes(path, !writes))
  const { summary, picture: drawn } = await measure(path, song).catch((error: unknown) => {
    throw new Error([...notes, `${path} makes no sound yet:`, error instanceof Error ? error.message : String(error)].join('\n'))
  })
  const mixOnly = !!p.changes?.length && (p.changes as SongChange[]).every((c) => MIX_ONLY.test(c.at))
  if (byProgram || isSoundPath(path)) {
    const files = [...notFollowed(path, song), ...(await audioLine(path, song))]
    const picture = byProgram && kind === 'song' ? 'Picture: sections, loudness, notes of the score, the level of every part, the spectrum of the whole.' : byProgram ? 'Picture: spectrum and level of every take or step.' : ''
    const after = 'The numbers say it is clean, not that it is good. Hold it against your idea of it: which part of it is the weakest? Rework that, not only its level.'
    return { path, summary: [...notes, summary, ...files, picture, ...(writes ? [after] : []), NOT_HEARD].filter(Boolean).join('\n'), picture: drawn }
  }
  const next = [
    'Picture: loudness per bar, the notes of every track (time across, pitch up), sections above.',
    'Read the lines above as if someone else wrote this song. Which part of your brief is not in them? What is the weakest thing in it: the tune, a sound, an accompaniment, a change between sections? Change that next, not only volumes.',
    ...(mixOnly ? ['This call changed only the mix. The notes and sounds are what they were.'] : []),
    'Nobody has listened to it yet: when you are done, say so, and what to listen for.',
  ]
  return { path, summary: [...notes, summary, ...(writes ? next : next.slice(0, 1))].join('\n'), picture: drawn }
}

/** Makes a song the open scene's music (one undo step). */
export function playInScene(path: string): string {
  const { doc } = sceneStore.getState()
  if (!doc) return 'No scene is open, so it is not set as scene music yet.'
  if (doc.environment.sound?.music === path) return `It is already the music of "${doc.name}".`
  sceneStore.getState().commit('Set scene music', () => patchEnvironment(doc, { sound: { music: path } }))
  return `It is now the music of the scene "${doc.name}".`
}
