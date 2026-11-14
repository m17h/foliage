/**
 * Copies of reusable objects and the place brush's group start collapsed in
 * the Objects panel: their parts are rarely what you look for, and a
 * painted forest would otherwise fill the panel.
 */
import { copyOfEntity } from '@shared/objects/format'
import { useExpandedStore } from '@/panels/hierarchy/expanded-store'
import { sceneStore } from '@/store/scene'

export function startCollapsingCopies(): () => void {
  const seen = new Map<string, Set<string>>()
  return sceneStore.subscribe((state, previous) => {
    if (!state.doc || !state.path || (state.doc === previous.doc && state.path === previous.path)) return
    let known = seen.get(state.path)
    if (!known) seen.set(state.path, (known = new Set()))
    const fresh: string[] = []
    for (const e of state.doc.entities) {
      if (known.has(e.id)) continue
      known.add(e.id)
      const components = e.components as Record<string, unknown>
      // A brushed set starts empty (its first dab adds the group, then the items): collapse it anyway.
      if (components.paintedGroup === true || (copyOfEntity(e) && state.doc.entities.some((c) => c.parent === e.id))) fresh.push(e.id)
    }
    // A scene opened for the first time: every copy collapsed; later only new ones (the user's own choices stay).
    if (fresh.length) useExpandedStore.getState().setCollapsed(state.path, fresh, true)
  })
}
