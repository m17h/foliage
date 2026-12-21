/** "Ask AI about this" and "Tag for AI" for what is selected: in the paused game or the editor's view. */
import { movedTo } from '@/play/edit/actions'
import { pauseEditStore } from '@/play/edit/store'
import { sceneStore } from '@/store/scene'
import type { AgentTag } from '@shared/agent-tags'
import { loadUiDoc } from '@/ui-docs/store'
import { objectTag, tagAll, type NewTag } from './draft'
import { point } from './facts'
import { uiName, uiTag } from './kinds/game'
import { madeTag } from './point/target'

async function selectionTags(): Promise<NewTag[]> {
  const { editing, ui, uiRect, spawned } = pauseEditStore.getState()
  if (editing && ui) {
    if (ui.doc) await loadUiDoc(ui.doc).catch(() => null)
    const now = uiRect ? { ...ui, rect: uiRect } : ui
    return [{ kind: 'ui', ...uiTag(now), name: uiName(now) }]
  }
  if (editing && spawned) return [await madeTag(spawned)]
  return sceneStore.getState().selection.flatMap((id) => {
    const moved = editing ? movedTo(id) : null
    return objectTag(id, moved ? { facts: { whenTagged: { game: 'paused', at: point(moved.position) } } } : {}) ?? []
  })
}

export async function tagSelection(): Promise<AgentTag[]> {
  return tagAll(await selectionTags())
}
