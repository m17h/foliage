/** Where the recordings a program plays are from, for the Sources on the Sounds page and the credits of an export. */
import { recordingSources, type SoundSource, type SongSources } from '../music/sources'
import { programSoundFiles, programSounds, type Supplied } from './code'
import { packageSources } from './packages'
import { RECORDINGS } from './recordings'

/** The rest are from the Red Library (scripts/sound-recordings/sources.json has every take). */
const FROM_VCSL = new Set(['anvil', 'metal-hit', 'metal-creak', 'ratchet', 'snap', 'clap', 'boom', 'box-hit', 'wood-click', 'chimes', 'flexatone'])

export const effectRecordingSource = (name: string): string => (FROM_VCSL.has(name) ? 'vcsl' : 'red-library')

/** `doc`: the frame with its code in it (./code.ts `supply`). The npm packages it uses are named too. */
export function programSources(doc: unknown): SoundSource[] {
  const { recordings } = programSounds((doc as Supplied | null)?.$code)
  return [...recordingSources(recordings, (name) => (Object.hasOwn(RECORDINGS, name) ? [effectRecordingSource(name)] : null)), ...packageSources((doc as Supplied | null)?.$code)]
}

export const programSongSources = (doc: unknown): SongSources => ({ sources: programSources(doc), files: programSoundFiles(doc) })

/** What in a program needs a credit, in words that say what to do about it. */
export function programCreditProblems(doc: unknown): string[] {
  const { recordings } = programSounds((doc as Supplied | null)?.$code)
  const asking = recordings.filter((name) => !Object.hasOwn(RECORDINGS, name) && recordingSources([name]).some((s) => s.credit))
  return asking.length ? [`The program plays the recording ${asking.join(', ')}, which needs a credit. Use one that needs none${asking.some((n) => /kit/.test(n)) ? ' (garage-kit, drum-kit)' : ''}.`] : []
}
