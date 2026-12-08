/**
 * The guess made for dropped art, shown and one click to change (BUILD-PLAN 4g, "Rough edges,
 * round 2"): after a drop the note says what the editor decided and offers the other way,
 * "Ledge is solid · Make it scenery" or "Cloud is scenery · Make it solid". It shows in the
 * viewport (WorldOverlays `ArtGuessNote`) and in the paused game's toolbar notes
 * (`PlayToolbarNotes`). Changing it is one undo step on the scene and is remembered for the file
 * (art-choices.ts), so the next drop of the same art follows it.
 */
import { create } from 'zustand'
import { sceneStore } from '@/store/scene'
import { rememberSolid } from './art-choices'
import { artReasonText, solidModelCollider, solidSpriteCollider, type ArtGuess, type ArtReason } from './placed-art'

/** One dropped object and what was decided for it. */
export interface GuessedArt {
  id: string
  name: string
  /** The file it shows (sprite image or sheet, model file): what the choice is remembered for. */
  file: string
  kind: 'sprite' | 'model'
  /** Models: has a skeleton (a solid one gets the automatic capsule). */
  skinned?: boolean
  solid: boolean
  reason: ArtReason
}

export interface ArtGuessNote {
  id: number
  items: GuessedArt[]
  at: number
}

export const artGuessStore = create<{ note: ArtGuessNote | null }>(() => ({ note: null }))
export const useArtGuess = artGuessStore

let noteId = 0

/** Shows the guess for objects just dropped (nothing to show: no note). */
export function noteArtGuess(items: readonly (Omit<GuessedArt, 'solid' | 'reason'> & { guess: ArtGuess })[]): void {
  if (!items.length) return
  artGuessStore.setState({
    note: { id: ++noteId, at: Date.now(), items: items.map(({ guess, ...rest }) => ({ ...rest, solid: guess.solid, reason: guess.reason })) },
  })
}

export function clearArtGuess(): void {
  if (artGuessStore.getState().note) artGuessStore.setState({ note: null })
}

/** The note's words and its button ("Ledge is solid", "Make it scenery"). */
export function artGuessText(items: readonly Pick<GuessedArt, 'name' | 'solid'>[]): { text: string; action: string } {
  const solid = items.filter((i) => i.solid).length
  const first = items[0]?.name ?? 'It'
  if (items.length === 1) return items[0]!.solid ? { text: `${first} is solid`, action: 'Make it scenery' } : { text: `${first} is scenery`, action: 'Make it solid' }
  if (solid === items.length) return { text: `${first} and ${items.length - 1} more are solid`, action: 'Make them scenery' }
  if (solid === 0) return { text: `${first} and ${items.length - 1} more are scenery`, action: 'Make them solid' }
  return { text: `${solid} solid, ${items.length - solid} scenery`, action: 'Make all scenery' }
}

/** Why (the note's tooltip): the first item's reason, and what the button does. */
export function artGuessHint(note: ArtGuessNote): string {
  const solid = note.items.some((i) => i.solid)
  const what = solid ? 'Scenery is walked through' : 'Solid things are stood on and bump into things'
  return `${artReasonText(note.items[0]!.reason)}. ${what}; your choice is kept for this art next time.`
}

/** The dropped objects that are still in the open scene. */
export function liveItems(note: ArtGuessNote): GuessedArt[] {
  const doc = sceneStore.getState().doc
  if (!doc) return []
  const ids = new Set(doc.entities.map((e) => e.id))
  return note.items.filter((i) => ids.has(i.id))
}

/**
 * The note's button: makes the dropped objects the other way (all scenery when any is solid, else all
 * solid), in one undo step, and remembers it for their files.
 */
export function flipArtGuess(): void {
  const note = artGuessStore.getState().note
  if (!note) return
  const items = liveItems(note)
  if (!items.length) {
    clearArtGuess()
    return
  }
  const solid = !items.some((i) => i.solid)
  const byId = new Map(items.map((i) => [i.id, i]))
  const label = `Make ${items.length === 1 ? items[0]!.name : `${items.length} objects`} ${solid ? 'solid' : 'scenery'}`
  sceneStore.getState().commit(label, (doc) => ({
    ...doc,
    entities: doc.entities.map((e) => {
      const item = byId.get(e.id)
      if (!item) return e
      if (!solid) {
        if (!e.components.collider) return e
        const { collider: _gone, ...components } = e.components
        return { ...e, components }
      }
      if (e.components.collider) return e
      const collider = item.kind === 'model' ? solidModelCollider(doc, item.skinned === true) : solidSpriteCollider()
      return { ...e, components: { ...e.components, collider } }
    }),
  }))
  void rememberSolid([...new Set(items.map((i) => i.file))], solid)
  artGuessStore.setState({ note: { id: ++noteId, at: Date.now(), items: items.map((i) => ({ ...i, solid, reason: 'remembered' })) } })
}
