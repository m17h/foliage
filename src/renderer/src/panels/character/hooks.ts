/** Shared hooks of the character editor. */
import { useEffect, useState } from 'react'
import { motionChecks, type MotionCheck } from '@shared/rig/checks'
import type { RigDoc } from '@shared/rig/format'
import { useRigsStore } from '@/store/rig'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { characterStore } from './character-store'
import { changeSummary, diffDocs } from './model/changes'
import type { Session } from './session'

const checkCache = new WeakMap<RigDoc, MotionCheck[]>()

/** Motion checks of the open character, computed shortly after it stops changing. */
export function useChecks(s: Session | null): MotionCheck[] | null {
  const doc = s?.doc ?? null
  const [checks, setChecks] = useState<MotionCheck[] | null>(() => (doc ? (checkCache.get(doc) ?? null) : null))
  useEffect(() => {
    if (!s || !doc) return
    const cached = checkCache.get(doc)
    if (cached) {
      setChecks(cached)
      return
    }
    const id = window.setTimeout(() => {
      let result: MotionCheck[] = []
      const started = performance.now()
      try {
        result = motionChecks(doc, { ...s.shared, ...doc.animations }, s.lookup, s.frames.composer)
      } catch {
        result = []
      }
      if (DEV_HOOKS) (window as unknown as { __foliageCharacterChecksMs?: number }).__foliageCharacterChecksMs = performance.now() - started
      checkCache.set(doc, result)
      setChecks(result)
    }, 450)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, s?.lookup])
  return checks
}

/**
 * Highlights changes made by the AI (or an outside edit of the file) for a
 * few seconds: which parts and animations, for the parts list, the timeline
 * and a calm note with Undo.
 */
export function useChangeFlash(path: string): void {
  const change = useRigsStore((s) => s.files[path]?.lastChange ?? null)
  const doc = useRigsStore((s) => s.files[path]?.doc ?? null)
  useEffect(() => {
    if (!change || change.source === 'user' || !doc) return
    const c = diffDocs(change.before, doc)
    characterStore.getState().set({
      flash: { path, revision: change.revision, label: change.label, source: change.source, parts: c.parts, animations: c.animations, settings: c.settings },
    })
    const id = window.setTimeout(() => {
      const f = characterStore.getState().flash
      if (f?.revision === change.revision && f.path === path) characterStore.getState().set({ flash: null })
    }, 6000)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [change?.revision, path])
}

export { changeSummary, diffDocs }
