/**
 * The open character as the editor's components see it: the document from
 * the rig store, its part images and shared animations, and a frame source
 * that composes what is shown. One per document revision; image loads are
 * shared with the store's previews.
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { RigComposer, type RigImageLookup } from '@shared/rig/compose'
import type { RigAnimation, RigDoc, RigView } from '@shared/rig/format'
import { rigViews } from '@shared/rig/views'
import { openRigAssets, useRigsStore, type RigFile } from '@/store/rig'
import { uiOf, useCharacter, type CharacterUi } from './character-store'
import { animationList, editTarget, FrameSource, playedAnimation, shownView } from './model/frames'

export interface Session {
  path: string
  file: RigFile
  doc: RigDoc
  /** The character's own animations and those it uses from shared sets. */
  animations: Record<string, RigAnimation>
  shared: Record<string, RigAnimation>
  lookup: RigImageLookup
  frames: FrameSource
  names: string[]
  ui: CharacterUi
  /** Facing shown (null: side view without facings). */
  view: RigView | null
  views: RigView[]
  /** Animation shown (null in the rest pose or when there is none). */
  animation: string | null
  anim: RigAnimation | null
  /** Entry edits of the shown animation change. */
  target: { key: string; own: boolean; perFacing: boolean } | null
  frame: number
  /** Tick of `frame` (holds expanded). */
  tick: number
  mode: 'rest' | 'animate'
  assetWarnings: string[]
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession outside the character editor')
  return s
}

interface Assets {
  key: string
  lookup: RigImageLookup
  shared: Record<string, RigAnimation>
  warnings: string[]
  composer: RigComposer
}

/** Loads images and sets for a document (again when its sources change or files changed on disk). */
function useAssets(path: string, doc: RigDoc | null): Assets | null {
  const assetsRevision = useRigsStore((s) => s.assetsRevision)
  const [assets, setAssets] = useState<Assets | null>(null)
  useEffect(() => {
    if (!doc) return
    let live = true
    void openRigAssets(path, doc)
      .then((a) => {
        if (!live) return
        setAssets((prev) => (prev?.key === a.key ? prev : { ...a, composer: new RigComposer(a.lookup) }))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [path, doc, assetsRevision])
  return assets
}

/** Builds the session for the open character; null while loading or when it cannot be read. */
export function useSessionValue(path: string): Session | null | 'loading' {
  const file = useRigsStore((s) => s.files[path])
  const doc = file?.doc ?? null
  const assets = useAssets(path, doc)
  const ui = useCharacter((s) => s.docs[path]) ?? uiOf(path)
  const mode = useCharacter((s) => s.mode)
  const preview = useCharacter((s) => s.preview)
  const playTick = useCharacter((s) => s.playTick)

  const frames = useMemo(() => {
    if (!doc || !assets) return null
    const animations = { ...assets.shared, ...doc.animations, ...(preview ? { [preview.name]: preview.anim } : {}) }
    return new FrameSource(doc, animations, assets.lookup, assets.composer)
  }, [doc, assets, preview])

  return useMemo(() => {
    if (!file || !file.loaded) return 'loading'
    if (!doc) return null
    if (!assets || !frames) return 'loading'
    const animations = frames.animations
    const names = animationList(animations)
    const view = shownView(doc, ui.view)
    const animation = preview ? preview.name : ui.animation && names.includes(ui.animation) ? ui.animation : (names[0] ?? null)
    const anim = mode === 'animate' || preview ? playedAnimation(doc, animations, animation, view) : null
    const frame = anim ? Math.max(0, Math.min(anim.frames - 1, ui.frame)) : 0
    const ticks = anim ? frames.ticksOf(anim, view, animation!) : null
    const tick = ticks ? (playTick !== null && ticks.frameOfTick[playTick] === frame ? playTick : (ticks.tickOfFrame[frame] ?? 0)) : 0
    return {
      path,
      file,
      doc,
      animations,
      shared: assets.shared,
      lookup: assets.lookup,
      frames,
      names,
      ui,
      view,
      views: rigViews(doc),
      animation,
      anim,
      target: animation ? editTarget(doc, animations, animation, view) : null,
      frame,
      tick,
      mode: preview ? 'animate' : mode,
      assetWarnings: assets.warnings,
    }
  }, [file, doc, assets, frames, ui, mode, preview, path, playTick])
}
