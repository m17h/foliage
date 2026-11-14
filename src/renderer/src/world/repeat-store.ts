/** "Repeat…": copies of the selection in a line, a grid or a circle, shown live while the panel is open. */
import { create } from 'zustand'
import type { RepeatKind } from '@shared/objects/place'
import { sceneStore } from '@/store/scene'
import { findEntity, topLevelOnly } from '@shared/scene-ops'
import { worldViewport } from './viewport-tools'

export interface RepeatState {
  shown: boolean
  kind: RepeatKind
  count: number
  spacing: number
  heading: number
  /** Copies shown right now. */
  made: number
  name: string
  open(): void
  change(patch: Partial<Pick<RepeatState, 'kind' | 'count' | 'spacing' | 'heading'>>): void
  finish(keep: boolean): void
}

export const repeatStore = create<RepeatState>((set, get) => ({
  shown: false,
  kind: 'line',
  count: 4,
  spacing: 2,
  heading: 0,
  made: 0,
  name: '',
  open() {
    const viewport = worldViewport()
    const doc = sceneStore.getState().doc
    if (!viewport || !doc || get().shown) return
    const ids = topLevelOnly(doc, sceneStore.getState().selection)
    if (!ids.length) return
    const name = ids.length === 1 ? (findEntity(doc, ids[0]!)?.name ?? 'object') : `${ids.length} objects`
    const spacing = Math.round(Math.max(0.25, viewport.selectionSize(get().heading)) * 100) / 100
    set({ shown: true, spacing, name })
    const made = viewport.repeat({ kind: get().kind, count: get().count, spacing, heading: get().heading })
    set({ made })
  },
  change(patch) {
    set(patch)
    const s = get()
    const made = worldViewport()?.repeat({ kind: s.kind, count: s.count, spacing: s.spacing, heading: s.heading }) ?? 0
    set({ made })
  },
  finish(keep) {
    const s = get()
    if (!s.shown) return
    set({ shown: false })
    worldViewport()?.endRepeat(keep, `Repeat ${s.name} (${s.made} ${s.made === 1 ? 'copy' : 'copies'})`)
  },
}))
