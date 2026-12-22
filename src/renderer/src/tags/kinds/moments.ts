/** Tags of a moment of a song or sound, marked on the Sounds page: its bars, the parts and notes heard there. */
import { AudioWaveform } from 'lucide-react'
import { isSongRef } from '@shared/music/rendered'
import { levelsOf, momentFacts, momentLabel, type MomentRef } from '@/sounds-page/moment-facts'
import { markMoment, openPart } from '@/sounds-page/moments'
import { soundFilesStore } from '@/sounds-page/store'
import { openSoundsPage } from '@/sounds-page/ui-store'
import { projectStore } from '@/store/project'
import { registerTagKind } from '../registry'
import { elementBox } from '../surfaces'
import { isGone } from './sounds'

/** How long a message waits for the parts to be measured; without them the rest is told. */
const PATIENCE = 3000

registerTagKind<MomentRef>({
  kind: 'moment',
  word: ({ sound }) => (isSongRef(sound) ? 'Moment of a song' : 'Moment of a sound'),
  icon: AudioWaveform,
  async look(ref) {
    if (isGone(ref.sound)) return { now: 'gone', why: 'The sound\u2019s file was renamed or deleted.' }
    await Promise.race([levelsOf(ref.sound), new Promise((done) => { setTimeout(done, PATIENCE) })])
    return { now: 'here', name: momentLabel(ref), facts: momentFacts(ref) }
  },
  state: ({ sound }) => (isGone(sound) ? { now: 'gone', why: 'This sound\u2019s file was renamed or deleted' } : { now: 'here' }),
  watch(changed) {
    const stops = [projectStore.subscribe((s, p) => { if (s.files !== p.files) changed() }), soundFilesStore.subscribe((s, p) => { if (s.files !== p.files) changed() })]
    return () => stops.forEach((stop) => stop())
  },
  where: (ref) => elementBox((kind, r) => kind === 'moment' && r.sound === ref.sound && r.from === ref.from && r.to === ref.to),
  open(ref) {
    openSoundsPage(ref.sound)
    markMoment(ref.sound, { from: ref.from, to: ref.to })
    openPart(ref.sound, ref.part ?? null)
  },
})
