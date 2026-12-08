/**
 * What a person (or the AI through `editor_command`) does with 2D
 * characters in the editor: add one that runs on Play, switch how it moves,
 * swap its art. Every change is one undo step.
 */
import { tilemapPlayerStart, withMapCameraBounds } from '@/tilemap/actions'
import { cameraOnPlayer } from './camera'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { addPlayableCharacter2D, KIND_2D_BEHAVIOR, switchSceneKind, type Character2DKind } from './playable'

const KIND_WORDS: Record<Character2DKind, { title: string; why: string; keys: string }> = {
  platformer: { title: 'platformer', why: 'things fall down in this scene', keys: 'A and D (or the arrows) run, Space jumps' },
  'top-down': { title: 'top-down', why: 'nothing falls in this scene', keys: 'WASD (or the arrows) walk, Shift runs' },
}

const snap = (v: number) => Math.round(v * 16) / 16

/** Adds a 2D character that runs on Play where the view is looking, selects it and says what it made. */
export function addPlayable2DByHand(kind?: Character2DKind): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const center = getViewportHandle()?.groundAtViewCenter?.()
  // On a tilemap: its marked player start.
  const start = tilemapPlayerStart()
  const at: [number, number] = start ?? (center ? [snap(center[0]), snap(center[1])] : [0, 0])
  let result: ReturnType<typeof addPlayableCharacter2D> | null = null
  // On a tilemap, its camera keeps inside the map (no void past the edge).
  // ...and starts at the player (where it is on the first frame of play: backdrops measure parallax from it).
  store.commit('Add playable character', (doc) => {
    const made = (result = addPlayableCharacter2D(doc, { at, kind, boundsOf: (e) => getViewportHandle()?.objectBounds?.(e.id) }))
    return cameraOnPlayer(withMapCameraBounds(made.doc), made.player, made.camera, true).doc
  })
  const done = result as ReturnType<typeof addPlayableCharacter2D> | null
  if (!done) return null
  store.select(done.player)
  const words = KIND_WORDS[done.kind]
  const other: Character2DKind = done.kind === 'platformer' ? 'top-down' : 'platformer'
  const where = done.ground ? (done.kind === 'platformer' ? 'It has ground to run on' : 'It has a meadow to walk on') : 'It is in the middle of the view'
  toast(`Player added: ${words.title}`, {
    description: `A ${words.title} because ${words.why}. ${where} and ${done.cameraAdded ? 'a new camera' : 'the camera'} follows it. Press Play: ${words.keys}.${done.rules ? ` Game rules on ${done.rules}: 3 lives, a win and a game-over screen.` : ''}`,
    action: { label: `Make it ${KIND_WORDS[other].title}`, onClick: () => setCharacterKind([done.player], other) },
    duration: 9000,
  })
  return done.player
}

/**
 * Switches 2D characters between platformer and top-down movement, with the
 * scene's gravity and built-in ground following (one undo step).
 */
export function setCharacterKind(ids: readonly string[], to: Character2DKind): void {
  const store = sceneStore.getState()
  if (!store.doc) return
  const set = new Set(ids)
  const gravityBefore = store.doc.gravity.join(',')
  store.commit(`Make ${ids.length === 1 ? 'the character' : 'the characters'} ${KIND_WORDS[to].title}`, (doc) => switchSceneKind(doc, set, to))
  const after = sceneStore.getState().doc
  if (after && after.gravity.join(',') !== gravityBefore) toast(`Now ${KIND_WORDS[to].title}`, { description: to === 'platformer' ? 'Things fall down in this scene again (Scene settings > Gravity).' : 'Nothing falls in this scene now (Scene settings > Gravity), as seen from above.' })
}

/** The kind of 2D character an object is, or null. */
export function characterKindOf(behaviors: Record<string, unknown> | undefined): Character2DKind | null {
  if (!behaviors) return null
  if (behaviors[KIND_2D_BEHAVIOR.platformer]) return 'platformer'
  if (behaviors[KIND_2D_BEHAVIOR['top-down']]) return 'top-down'
  return null
}
