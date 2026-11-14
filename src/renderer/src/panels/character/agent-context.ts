/**
 * Context about the character editor attached to every message sent to the
 * agent while the screen is in front (like the open scene, selected Plan
 * cards and the Pixel Studio document): which character, rest pose or
 * animating, the animation, frame and facing shown, and what is selected.
 * See `store/agent.ts` and `AgentCharacterContext` in `@shared/agent`.
 */
import type { AgentCharacterContext } from '@shared/agent'
import type { RigDoc, RigView } from '@shared/rig/format'
import type { KeyRef } from '@shared/rig/keys'
import { shellStore } from '@/shell/shell-store'
import { rigsStore } from '@/store/rig'
import { useCharacter, uiOf, type CharacterUi, type EditMode } from './character-store'
import { editTarget, playedAnimation, shownView, animationList } from './model/frames'

/** The context for one character from the editor's state (pure). */
export function buildCharacterContext(path: string, doc: RigDoc, ui: CharacterUi, mode: EditMode, keys: readonly KeyRef[]): AgentCharacterContext {
  const view: RigView | null = shownView(doc, ui.view)
  const names = animationList(doc.animations)
  const animation = ui.animation && names.includes(ui.animation) ? ui.animation : (names[0] ?? null)
  const out: AgentCharacterContext = { path, mode }
  if (mode === 'animate' && animation) {
    const anim = playedAnimation(doc, doc.animations, animation, view)
    out.animation = editTarget(doc, doc.animations, animation, view).key
    if (anim) {
      out.frame = Math.max(0, Math.min(anim.frames - 1, ui.frame))
      out.frames = anim.frames
    }
  }
  if (view) out.facing = view
  const parts = ui.selection.filter((n) => doc.parts.some((p) => p.name === n)).slice(0, 30)
  if (parts.length) out.parts = parts
  if (keys.length && mode === 'animate') {
    const frames = keys.map((k) => k.frame)
    out.frameRange = [Math.min(...frames), Math.max(...frames)]
  }
  return out
}

export function characterEditorContext(): AgentCharacterContext | null {
  if (shellStore.getState().screen !== 'character') return null
  const state = useCharacter.getState()
  const path = state.target?.path
  if (!path) return null
  const doc = rigsStore.getState().files[path]?.doc
  if (!doc) return { path, mode: state.mode }
  return buildCharacterContext(path, doc, uiOf(path), state.mode, state.keys)
}
