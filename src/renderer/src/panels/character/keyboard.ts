/**
 * Keys of the character screen (handled before the app's global shortcuts,
 * so Q W E R pick posing tools here instead of the scene's tools):
 *
 *   Q pose (smart)   W move   E turn   R reach   P joint (rest pose)
 *   K key the selected parts     Space play / pause
 *   , and .  previous / next frame       Home / End  first / last frame
 *   Mod+C / Mod+V  copy / paste keys     Delete  delete selected keys
 *   O onion skin    0 fit    + / - zoom
 *   Esc  deselect keys, then parts, then close the screen
 */
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { isMac, toast } from '@/components/ui'
import { copyKeys, deleteKeys, keysAt, pasteKeys, type KeyRef } from '@shared/rig/keys'
import type { RigPartPose } from '@shared/rig/format'
import { shellStore } from '@/shell/shell-store'
import { isTypingTarget } from '@/shell/shortcuts'
import { characterStore, uiOf } from './character-store'
import { editAnimation, poseParts } from './actions'
import type { Session } from './session'

/** Current values of parts worth keying (what they show on this frame). */
export function keyValues(s: Session, parts: readonly string[]): Record<string, RigPartPose> {
  const frame = s.frames.frame(s.view, s.anim, s.animation ?? '', s.tick)
  const out: Record<string, RigPartPose> = {}
  for (const name of parts) {
    const st = frame.pose[name]
    const part = s.doc.parts.find((p) => p.name === name)
    if (!st || !part) continue
    const v: RigPartPose = { x: st.x, y: st.y, rot: st.rot }
    if (st.reach) {
      v.reach = [st.reach[0], st.reach[1]]
      v.bend = st.bend
    }
    if (st.worldRot !== null) v.worldRot = st.worldRot
    if (st.squash) v.squash = st.squash
    if (Object.keys(part.variants).length) v.variant = st.variant ?? ''
    out[name] = v
  }
  return out
}

export function keySelected(s: Session): void {
  const parts = s.ui.selection.length ? s.ui.selection : s.doc.parts.map((p) => p.name)
  if (!s.anim) return
  const values = keyValues(s, parts)
  const auto = characterStore.getState().autoKey
  if (!auto) characterStore.getState().set({ autoKey: true })
  poseParts(s, s.ui.selection.length ? `Key ${parts.length === 1 ? parts[0] : `${parts.length} parts`} on frame ${s.frame}` : `Key the whole pose on frame ${s.frame}`, values)
  if (!auto) characterStore.getState().set({ autoKey: false })
}

/** Keys the timeline acts on: the selected keys, else the shown frame's keys of the selected parts (or all). */
export function actionKeys(s: Session): KeyRef[] {
  const selected = characterStore.getState().keys
  if (selected.length) return selected
  if (!s.anim) return []
  return keysAt(s.anim, [s.frame], s.ui.selection.length ? s.ui.selection : undefined)
}

export function copySelectedKeys(s: Session): void {
  if (!s.anim) return
  const refs = actionKeys(s)
  if (!refs.length) {
    toast.info('No keys to copy here', { id: 'character-keys' })
    return
  }
  characterStore.getState().set({ clipboard: copyKeys(s.anim, refs) })
  toast(`Copied ${refs.length === 1 ? '1 key' : `${refs.length} keys`}`, { id: 'character-keys' })
}

export function pasteKeysHere(s: Session): void {
  const clip = characterStore.getState().clipboard
  if (!clip?.keys.length || !s.anim) return
  editAnimation(s, `Paste keys on frame ${s.frame}`, (anim) => pasteKeys(anim, clip, s.frame))
}

export function deleteSelectedKeys(s: Session): void {
  const refs = actionKeys(s)
  if (!refs.length) return
  if (editAnimation(s, refs.length === 1 ? `Delete key of ${refs[0]!.part}` : `Delete ${refs.length} keys`, (anim) => deleteKeys(anim, refs))) characterStore.getState().set({ keys: [] })
}

export function stepFrame(s: Session, by: number): void {
  if (!s.anim) return
  const n = s.anim.frames
  // The live frame (several presses can arrive before the screen re-renders).
  const now = Math.max(0, Math.min(n - 1, uiOf(s.path).frame))
  const f = s.anim.loop ? (((now + by) % n) + n) % n : Math.max(0, Math.min(n - 1, now + by))
  characterStore.getState().set({ playing: false })
  characterStore.getState().patchUi(s.path, { frame: f })
}

export function screenKeyDown(event: ReactKeyboardEvent, s: Session): void {
  if (event.defaultPrevented || event.nativeEvent.isComposing || isTypingTarget(event.target)) return
  const store = characterStore.getState()
  const mod = isMac ? event.metaKey : event.ctrlKey
  const key = event.key.toLowerCase()
  const handled = () => {
    event.preventDefault()
    event.stopPropagation()
  }
  if (mod && !event.shiftKey && !event.altKey) {
    if (key === 'c' && s.mode === 'animate') return (handled(), copySelectedKeys(s))
    if (key === 'v' && s.mode === 'animate') return (handled(), pasteKeysHere(s))
    return
  }
  if (event.altKey || mod) return
  const tools: Record<string, Parameters<typeof store.setTool>[0]> = { q: 'pose', w: 'move', e: 'turn', r: 'reach', p: 'pivot' }
  if (tools[key] && !event.shiftKey) {
    if (key === 'p' && s.mode !== 'rest') return
    if (key === 'r' && s.mode === 'rest') return
    handled()
    store.setTool(tools[key]!)
    return
  }
  switch (event.key) {
    case 'k':
    case 'K':
      if (s.mode === 'animate') return (handled(), keySelected(s))
      return
    case ' ':
      if (s.mode === 'animate' && s.anim) return (handled(), store.set({ playing: !store.playing }))
      return
    case ',':
      return (handled(), stepFrame(s, -1))
    case '.':
      return (handled(), stepFrame(s, 1))
    case 'Home':
      return (handled(), store.patchUi(s.path, { frame: 0 }))
    case 'End':
      handled()
      if (s.anim) store.patchUi(s.path, { frame: s.anim.frames - 1 })
      return
    case 'Delete':
    case 'Backspace':
      if (s.mode === 'animate' && (store.keys.length || s.ui.selection.length)) return (handled(), deleteSelectedKeys(s))
      return
    case 'o':
    case 'O':
      return (handled(), store.setOverlay('onion', !store.overlays.onion))
    case '0':
      return (handled(), store.patchUi(s.path, { zoom: null, pan: [0, 0] }))
    case '+':
    case '=':
    case '-': {
      handled()
      const z = s.ui.zoom ?? 6
      store.patchUi(s.path, { zoom: Math.max(1, Math.min(96, z + (event.key === '-' ? -1 : 1))) })
      return
    }
    case 'Escape':
      handled()
      if (store.preview) return store.set({ preview: null })
      if (store.playing) return store.set({ playing: false })
      if (store.keys.length) return store.set({ keys: [] })
      if (s.ui.selection.length) return store.patchUi(s.path, { selection: [] })
      shellStore.getState().setScreen('world')
      return
  }
}
