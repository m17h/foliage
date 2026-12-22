/** Tags of the game's songs and sounds, as the Sounds page lists them (built-in ones and replaced ones too). */
import { AudioLines, Music2 } from 'lucide-react'
import { isSongRef } from '@shared/music/rendered'
import { isBuiltinSound } from '@shared/sound/format'
import { swapFor } from '@shared/sound/book'
import { getFileIndex } from '@/panels/assets/file-index'
import { useSongs } from '@/music/service'
import { textOfUse } from '@/sounds-page/list'
import { soundName } from '@/sounds-page/names'
import { soundBook, soundDocument, soundFilesStore } from '@/sounds-page/store'
import { openSoundsPage } from '@/sounds-page/ui-store'
import { useSoundUses } from '@/sounds-page/uses'
import { projectStore } from '@/store/project'
import { registerTagKind } from '../registry'
import { elementBox } from '../surfaces'

/** `sound`: what the game asks for, `builtin:<id>` or a project path. */
export type SoundRef = { sound: string }

/** A deleted file; one that was replaced is still what the game asks for. */
export function isGone(sound: string): boolean {
  const { files } = projectStore.getState()
  return !isBuiltinSound(sound) && files.length > 0 && !getFileIndex(files).byPath.has(sound) && !swapFor(soundBook(), sound)
}

export function soundTagFacts(sound: string): Record<string, unknown> {
  const song = isSongRef(sound)
  const swap = swapFor(soundBook(), sound)
  const known = useSoundUses.getState().uses
  const uses = known && (known[sound] ?? [])
  const seconds = song ? useSongs.getState().songs[sound]?.render?.seconds : undefined
  const doc = song ? soundDocument(sound) : null
  const names = (list: unknown) => (Array.isArray(list) ? list.flatMap((x: { name?: unknown } | null) => (typeof x?.name === 'string' ? [x.name] : [])) : undefined)
  return {
    is: song ? 'a song of the game (change it with compose_song)' : isBuiltinSound(sound) ? 'a sound that comes with Foliage' : 'a sound of the game',
    name: soundName(sound),
    ...(isBuiltinSound(sound) ? { sound } : { file: sound }),
    ...(seconds ? { seconds: Math.round(seconds * 10) / 10 } : {}),
    ...(doc ? { tempo: doc.tempo, key: doc.key, sections: names(doc.sections), instruments: names(doc.tracks), setByTheUser: doc.hand } : {}),
    ...(swap ? { replacedByTheUserWith: { name: soundName(swap.to), sound: swap.to } } : {}),
    ...(uses ? { usedIn: uses.length ? uses.slice(0, 8).map(textOfUse) : 'nothing found that uses it' } : {}),
  }
}

registerTagKind<SoundRef>({
  kind: 'sound',
  word: ({ sound }) => (isSongRef(sound) ? 'Song' : 'Sound'),
  icon: AudioLines,
  iconFor: ({ sound }) => (isSongRef(sound) ? Music2 : AudioLines),
  look: ({ sound }) => (isGone(sound) ? { now: 'gone', why: 'The sound’s file was renamed or deleted.' } : { now: 'here', name: soundName(sound), facts: soundTagFacts(sound) }),
  state: ({ sound }) => (isGone(sound) ? { now: 'gone', why: 'This sound’s file was renamed or deleted' } : { now: 'here', name: soundName(sound) }),
  watch(changed) {
    const stops = [projectStore.subscribe((s, p) => { if (s.files !== p.files) changed() }), soundFilesStore.subscribe((s, p) => { if (s.files !== p.files) changed() })]
    return () => stops.forEach((stop) => stop())
  },
  where: ({ sound }) => elementBox((kind, ref) => kind === 'sound' && ref.sound === sound),
  open: ({ sound }) => openSoundsPage(sound),
})
