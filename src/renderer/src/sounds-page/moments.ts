/**
 * What a person points at in the sound on the Sounds page: a moment of it, whether that goes round,
 * and which parts are heard alone. For looking and listening only: nothing here is in a file.
 */
import { create } from 'zustand'
import type { Moment } from '@shared/program/moment'
import { projectStore } from '@/store/project'

interface MomentsState {
  /** The sound the rest belongs to. */
  ref: string | null
  moment: Moment | null
  /** The marked moment goes round while it plays. */
  loop: boolean
  /** Parts heard alone; none: all of them. */
  solo: readonly string[]
  /** The part looked at in the moment. */
  part: string | null
  /** The note chosen in it: its place among the line's notes. */
  note: { line: string; index: number } | null
}
const NONE: MomentsState = { ref: null, moment: null, loop: true, solo: [], part: null, note: null }
export const useMoments = create<MomentsState>(() => NONE)
projectStore.subscribe((state, before) => {
  if (state.project?.path !== before.project?.path) useMoments.setState(NONE)
})

const at = (ref: string): MomentsState => {
  const now = useMoments.getState()
  return now.ref === ref ? now : { ...NONE, ref }
}
const NOBODY: readonly string[] = []
export const soloOf = (ref: string, s = useMoments.getState()): readonly string[] => (s.ref === ref ? s.solo : NOBODY)
export const momentOf = (ref: string, s = useMoments.getState()): Moment | null => (s.ref === ref ? s.moment : null)
/** The stretch that goes round, if any. */
export const loopOf = (ref: string): Moment | null => (useMoments.getState().loop ? momentOf(ref) : null)

export const markMoment = (ref: string, moment: Moment, loop = true): void => useMoments.setState({ ...at(ref), moment, loop, note: null })
export const clearMoment = (): void => useMoments.setState({ moment: null, note: null, part: null })
export const setLoop = (ref: string, loop: boolean): void => useMoments.setState({ ...at(ref), loop })
export const openPart = (ref: string, part: string | null): void => useMoments.setState({ ...at(ref), part, note: null })
export const chooseNote = (ref: string, note: MomentsState['note']): void => useMoments.setState({ ...at(ref), note })

/** Hears this part alone, or everything again when it is the only one. `more`: beside those that are heard alone already. */
export function toggleSolo(ref: string, name: string, more = false): void {
  const { solo } = at(ref)
  const has = solo.includes(name)
  const next = more ? (has ? solo.filter((n) => n !== name) : [...solo, name]) : has && solo.length === 1 ? [] : [name]
  useMoments.setState({ ...at(ref), solo: next })
}
export const hearAll = (ref: string): void => useMoments.setState({ ...at(ref), solo: [] })
