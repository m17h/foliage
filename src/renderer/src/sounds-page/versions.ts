/**
 * Earlier and offered versions of the project's songs and sounds, to compare by ear (Compare.tsx). The version
 * before a round of changes is noted by itself, whoever makes them; the AI offers others with
 * `compose_song`. Rules and file format: shared/music/versions. Choosing one is one undo step, and
 * undoing it brings the comparison back.
 */
import { create } from 'zustand'
import { PROJECT_DATA_DIR } from '@shared/project'
import { changeSong } from '@shared/music/edit'
import { isSongRef } from '@shared/music/rendered'
import { anyAudioKey } from '@shared/program/any'
import { isPackage } from '@shared/program/packages'
import { isSoundPath } from '@shared/sound/format'
import { beforeAfterChange, handLost, parseVersions, VERSIONS_FILE, VERSIONS_FOLDER, versionsText, type ChangedBy, type SongVersion, type VersionEntry, type Versions } from '@shared/music/versions'
import { bridge } from '@/lib/bridge'
import { codeFilesOf, codeIsRead, knownCode, songVersion, songWithCode } from '@/music/song-code'
import { soundName } from './names'
import { commitSoundFiles, holdCode, soundDocument, soundFilesStore, undoSounds, whenSoundsChange, type SoundChange, type SoundDocument } from './store'

export const useVersions = create<{ entries: Versions }>(() => ({ entries: {} }))

/** One version as it is listed. `version` null: the song as it is now. */
export interface VersionSide {
  id: string
  name: string
  about?: string
  version: SongVersion | null
}
/** The ids of the two sides that are always called the same. */
export const BEFORE = 'before'
export const NOW = 'now'

// --- the file -------------------------------------------------------------------------------------

let session = 0
let saving: Promise<void> | null = null
let unsaved = false

function save(): void {
  unsaved = true
  const mine = session
  saving ??= (async () => {
    await bridge.invoke('project:writeFile', `${PROJECT_DATA_DIR}/${VERSIONS_FOLDER}/.gitignore`, '*\n').catch(() => null)
    while (unsaved && mine === session) {
      unsaved = false
      await bridge.invoke('project:writeFile', `${PROJECT_DATA_DIR}/${VERSIONS_FILE}`, versionsText(useVersions.getState().entries)).catch(() => null)
    }
  })().finally(() => {
    saving = null
    if (unsaved) save()
  })
}

/** Resolves when what is known is on disk. */
export async function versionsSaved(): Promise<void> {
  while (saving) await saving
}

function set(ref: string, entry: VersionEntry): void {
  useVersions.setState(({ entries: { [ref]: _was, ...entries } }) => ({ entries: entry.before || entry.offer || entry.answer ? { ...entries, [ref]: entry } : entries }))
  save()
}

/** Files that have versions: songs and sound files. */
const hasVersions = (ref: string): boolean => isSongRef(ref) || isSoundPath(ref)

const entryOf = (ref: string): VersionEntry => useVersions.getState().entries[ref] ?? {}

/** Another project opened (null: none): its versions, without those of songs that are gone. */
export async function openVersions(project: string | null): Promise<void> {
  const mine = ++session
  unsaved = false
  choices.length = 0
  useVersions.setState({ entries: {} })
  if (!project) return
  const text = await bridge.invoke('project:readDataFile', VERSIONS_FILE).catch(() => null)
  if (mine !== session) return
  useVersions.setState(({ entries }) => ({ entries: { ...parseVersions(text), ...entries } }))
}

/** Versions of songs that are not in the project any more go. */
export function pruneVersions(): void {
  const { files, loading } = soundFilesStore.getState()
  if (loading) return
  const { entries } = useVersions.getState()
  const left = Object.entries(entries).filter(([ref]) => !hasVersions(ref) || files[ref])
  if (left.length === Object.keys(entries).length) return
  useVersions.setState({ entries: Object.fromEntries(left) })
  save()
}

// --- noting what was there before -----------------------------------------------------------------

/** A song as it is, with the code of its instruments as far as it has been read. */
function versionOf(song: SoundDocument, changed: Record<string, string> = {}): SongVersion {
  // Packages are the project's: a version keeps the code written for it.
  const code = Object.fromEntries(codeFilesOf(song).filter((file) => !isPackage(file)).flatMap((file) => {
    const text = changed[file] ?? knownCode(file)
    return typeof text === 'string' ? [[file, text]] : []
  }))
  return { song, code }
}

function noteChange(ref: string, was: SongVersion, by: ChangedBy, turn: string | null): void {
  const entry = entryOf(ref)
  const before = beforeAfterChange(entry.before, was, { by, turn, at: Date.now() })
  if (before !== entry.before) set(ref, { ...entry, before })
}

/** The code of these songs' instruments is about to be read again: `text` is what it was. */
export function noteCodeChange(songs: readonly string[], file: string, text: string, by: ChangedBy, turn: string | null): void {
  for (const ref of songs) {
    const song = soundDocument(ref)
    if (song) noteChange(ref, versionOf(song, { [file]: text }), by, turn)
  }
}

const songsWith = (file: string): string[] =>
  Object.values(soundFilesStore.getState().files).flatMap((f) => (hasVersions(f.path) && f.doc && codeFilesOf(f.doc).includes(file) ? [f.path] : []))

/** Follows every change of a song. `turn` names the AI replies running now (null: none). */
export function followVersions(whoChanged: () => { by: ChangedBy; turn: string | null }): () => void {
  return whenSoundsChange((change, byHand) => {
    if (!change.before) return
    const { by, turn } = byHand ? { by: 'you' as const, turn: null } : whoChanged()
    if (hasVersions(change.path)) {
      if (change.after && anyAudioKey(change.path, change.before) !== anyAudioKey(change.path, change.after)) noteChange(change.path, versionOf(change.before), by, turn)
    } else if (typeof change.before.text === 'string') noteCodeChange(songsWith(change.path), change.path, change.before.text, by, turn)
  })
}

// --- what there is to compare ---------------------------------------------------------------------

/** The versions of a song worth comparing: nothing when all sound the same. */
export function sidesOf(ref: string, entry: VersionEntry | undefined, song: SoundDocument | null): VersionSide[] {
  if (!entry || !song || !codeIsRead(song)) return []
  const key = (version: SongVersion): string => anyAudioKey(ref, songVersion(version.song, version.code))
  const nowKey = anyAudioKey(ref, songWithCode(song))
  const now: VersionSide = { id: NOW, name: 'As it is now', version: null }
  if (entry.offer) {
    const { choices: offered } = entry.offer
    const sides = offered.map((c, i): VersionSide => ({ id: String(i + 1), name: c.name, ...(c.about ? { about: c.about } : {}), version: c }))
    return offered.some((c) => key(c) === nowKey) ? sides : [now, ...sides]
  }
  if (!entry.before || key(entry.before) === nowKey) return []
  return [{ id: BEFORE, name: 'Before', about: 'As it was before the change', version: entry.before }, { ...now, name: 'Now', about: 'As it is in the game' }]
}

/** "at 14:05", "yesterday at 9:30", "on 3 May". */
export function whenWords(at: number, now = Date.now()): string {
  const then = new Date(at)
  const day = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(new Date(now)) - day(then)) / 86_400_000)
  const time = then.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return days <= 0 ? `at ${time}` : days === 1 ? `yesterday at ${time}` : `on ${then.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`
}

// --- choosing one ---------------------------------------------------------------------------------

/** Choices of this session, so undo and redo take the comparison along. */
const choices: { ref: string; changes: SoundChange[]; open: VersionEntry; chosen: VersionEntry; done: boolean }[] = []
soundFilesStore.subscribe(({ past }, before) => {
  if (past === before.past) return
  for (const c of choices) {
    const done = past.some((step) => step.changes === c.changes)
    if (done === c.done) continue
    c.done = done
    set(c.ref, done ? c.chosen : c.open)
  }
})

/** The person's own name and volume of a song stay: a comparison plays every version equally loud. */
function withOwnLabels(now: SoundDocument, song: SoundDocument): SoundDocument {
  const own = ['name', 'volume'].filter((at) => Array.isArray(now.hand) && now.hand.includes(at) && now[at] !== undefined)
  if (!own.length) return song
  return { ...changeSong(song, own.map((at) => ({ at, to: now[at] }))), hand: [...new Set([...(Array.isArray(song.hand) ? (song.hand as string[]) : []), ...own])] }
}

/** What the person set by hand since that this version does not have. */
export function lostWith(ref: string, version: SongVersion | null): string[] {
  const now = soundDocument(ref)
  return version && now ? handLost(now, withOwnLabels(now, version.song)) : []
}

/** Undoes the newest step, as long as it is still the newest. */
export function undoLast(): () => boolean {
  const mine = soundFilesStore.getState().past.at(-1)
  return () => {
    if (!mine || soundFilesStore.getState().past.at(-1) !== mine) return false
    undoSounds()
    return true
  }
}

export interface Kept {
  /** What was set by hand and is not in it, in plain words. */
  lost: string[]
  /** Takes the choice back, comparison included; false when something else was changed since. */
  undo: () => boolean
}

/**
 * Keeps one version of a song: the file becomes it (one undo step; nothing changes when it is the
 * one there is), the others go, and the AI is told with the next message.
 */
export function keepVersion(ref: string, side: VersionSide, others: readonly VersionSide[], options: { note?: string; by?: 'you' | 'ai' } = {}): Kept {
  const open = entryOf(ref)
  const now = soundDocument(ref)
  const lost = lostWith(ref, side.version)
  const note = options.note?.trim()
  const what = open.offer
    ? `chose ${side.version ? `"${side.name}"` : `to keep the ${isSongRef(ref) ? 'song' : 'sound'} as it was`} from the versions you offered (${others.map((o) => (o.version ? `"${o.name}"` : 'as it was')).join(', ')})`
    : `compared the ${isSongRef(ref) ? 'song' : 'sound'} before and after the last changes and kept ${side.version ? 'the one from BEFORE them' : 'it as it is NOW'}`
  const answer = {
    at: Date.now(),
    told: false,
    text: [
      `${ref} (${JSON.stringify(String(now?.name ?? soundName(ref)))}): the user listened and ${what}.`,
      side.version ? 'The file is that version now; go on from it.' : '',
      lost.length ? `Set by hand before and gone with it: ${lost.join(', ')}.` : '',
      note ? `Their note: ${JSON.stringify(note)}` : '',
    ].filter(Boolean).join(' '),
  }
  // The AI knows what it chose itself.
  const chosen: VersionEntry = options.by === 'ai' ? {} : { answer }
  if (side.version && now) {
    const { song, code } = side.version
    const changed = Object.entries(code).filter(([file, text]) => knownCode(file) !== text)
    for (const [file] of changed) holdCode(file, knownCode(file) ?? null)
    const kept = commitSoundFiles(`Keep ${open.offer ? `“${side.name}”` : 'the version from before'}`, [{ path: ref, doc: withOwnLabels(now, song) }, ...changed.map(([path, text]) => ({ path, doc: { text } }))], { chosen: true })
    if (kept) choices.push({ ref, changes: soundFilesStore.getState().past.at(-1)!.changes, open, chosen, done: true })
    set(ref, chosen)
    if (kept) return { lost, undo: undoLast() }
  }
  set(ref, chosen)
  return { lost, undo: () => (set(ref, open), true) }
}

/** Notes for the AI what the person chose between a sound and its replacement. */
export function noteAnswer(ref: string, text: string): void {
  set(ref, { ...entryOf(ref), answer: { at: Date.now(), told: false, text: `${ref} (${JSON.stringify(soundName(ref))}): ${text}` } })
}

/** The AI offers versions of a song to choose from; an earlier offer goes. */
export function offerVersions(ref: string, ask: string | undefined, offered: readonly { name: string; about?: string; song: SoundDocument }[]): void {
  const { before } = entryOf(ref)
  set(ref, { ...(before ? { before } : {}), offer: { at: Date.now(), ...(ask ? { ask } : {}), choices: offered.map(({ name, about, song }) => ({ name, ...(about ? { about } : {}), ...versionOf(song) })) } })
}

// --- telling the AI -------------------------------------------------------------------------------

/**
 * What the person chose that no message has said yet, or since `since` (a conversation's last
 * message). They count as told; `giveBack` when the message was not sent.
 */
export function takeAnswers(since: number | null): { lines: string[]; giveBack(): void } {
  const { entries } = useVersions.getState()
  const taken = Object.entries(entries).filter(([, e]) => e.answer && (!e.answer.told || (since !== null && e.answer.at >= since)))
  const fresh = taken.filter(([, e]) => !e.answer!.told).map(([ref]) => ref)
  const mark = (told: boolean): void => {
    for (const ref of fresh) {
      const entry = entryOf(ref)
      if (entry.answer) set(ref, { ...entry, answer: { ...entry.answer, told } })
    }
  }
  mark(true)
  return { lines: taken.map(([, e]) => e.answer!.text), giveBack: () => mark(false) }
}

/** Where a comparison of a song stands, for the AI's answers about it. `last`: also what was chosen before. */
export function versionNotes(ref: string, last = true): string[] {
  const { offer, answer } = entryOf(ref)
  return [
    ...(offer ? [`Offered to the user and not chosen yet: ${offer.choices.map((c) => `"${c.name}"`).join(', ')}. The file is what the game plays until they choose on the Sounds page (or tell you: keep).`] : []),
    ...(answer && last ? [`Last comparison, ${new Date(answer.at).toISOString().slice(0, 10)}: ${answer.text}`] : []),
  ]
}

/** For the AI's `keep`: the version of that name ("before", "now", or one it offered). */
export function sideNamed(ref: string, name: string): { side: VersionSide; sides: VersionSide[] } {
  const entry = entryOf(ref)
  const sides = sidesOf(ref, entry, soundDocument(ref))
  const wanted = name.trim().toLowerCase()
  const before: VersionSide[] = entry.before ? [{ id: BEFORE, name: 'Before', version: entry.before }] : []
  const side = [...sides, ...before].find((s) => s.id === wanted || s.name.toLowerCase() === wanted)
  if (!side) throw new Error(`There is no version "${name}" of ${ref} to keep. There is: ${[...new Set([...sides, ...before].map((s) => (s.id === NOW || s.id === BEFORE ? s.id : s.name)))].join(', ') || 'only the file as it is'}.`)
  return { side, sides }
}

