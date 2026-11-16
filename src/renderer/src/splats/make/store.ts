/**
 * State of the "make a splat" dialogs: which is open, what it works on, the
 * running work (Turn into a splat runs here; photos and prompts are jobs in
 * the main process, followed through `splat:jobChanged`) and Foliage's own
 * tools (Brush, COLMAP: installed, getting them).
 */
import { create } from 'zustand'
import type { ManagedToolInfo, SplatJobStatus } from '@shared/splat/jobs'
import type { SplatQuality } from '@shared/splat/from-mesh'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export type SplatDialog = 'turn' | 'photos' | 'prompt' | 'walk'

interface SplatMakeState {
  open: SplatDialog | null
  /** Turn into a splat: the objects (empty = the whole scene). */
  ids: string[]
  quality: SplatQuality
  /** Turn into a splat in progress. */
  turning: { step: string; fraction: number; abort: AbortController } | null
  jobs: Record<string, SplatJobStatus>
  tools: ManagedToolInfo[]
  getting: Partial<Record<'brush' | 'colmap', { step: string; fraction: number }>>
  show(dialog: SplatDialog, ids?: string[]): void
  hide(): void
  setQuality(q: SplatQuality): void
  refreshTools(): Promise<ManagedToolInfo[]>
}

export const useSplatMake = create<SplatMakeState>((set) => ({
  open: null,
  ids: [],
  quality: 'good',
  turning: null,
  jobs: {},
  tools: [],
  getting: {},
  show(dialog, ids = []) {
    set({ open: dialog, ids })
    void useSplatMake.getState().refreshTools()
  },
  hide: () => set({ open: null }),
  setQuality: (quality) => set({ quality }),
  async refreshTools() {
    const tools = await bridge.invoke('splat:tools').catch(() => [] as ManagedToolInfo[])
    set({ tools })
    return tools
  },
}))

let listening = false
/** Follows jobs and tool downloads (once). */
export function followSplatJobs(): void {
  if (listening) return
  listening = true
  bridge.on('splat:jobChanged', (status) => useSplatMake.setState((s) => ({ jobs: { ...s.jobs, [status.id]: status } })))
  bridge.on('splat:toolProgress', (p) => useSplatMake.setState((s) => ({ getting: { ...s.getting, [p.id]: p.fraction >= 1 || p.step === 'Failed' ? undefined : { step: p.step, fraction: p.fraction } } })))
  void bridge.invoke('splat:jobs').then((list) => useSplatMake.setState({ jobs: Object.fromEntries(list.map((j) => [j.id, j])) })).catch(() => undefined)
}

/** Gets one of Foliage's own tools; resolves the new tool list or throws with a plain message. */
export async function getTool(id: 'brush' | 'colmap'): Promise<ManagedToolInfo[]> {
  useSplatMake.setState((s) => ({ getting: { ...s.getting, [id]: { step: 'Starting', fraction: 0 } } }))
  const r = await bridge.invoke('splat:installTool', id)
  useSplatMake.setState((s) => ({ getting: { ...s.getting, [id]: undefined } }))
  if (!r.ok) throw new Error(r.error)
  useSplatMake.setState({ tools: r.value })
  return r.value
}

/** Opens a dialog (commands, Find, Make, menus). */
export function openSplatDialog(dialog: SplatDialog, ids?: string[]): void {
  followSplatJobs()
  useSplatMake.getState().show(dialog, ids)
}

// Scripted checks (scripts/shot.mjs): window.__foliageSplats opens the dialogs and reads their state.
if (DEV_HOOKS) (window as unknown as { __foliageSplats?: unknown }).__foliageSplats = { store: useSplatMake, open: openSplatDialog, photoViews: (id: string, n?: number) => import('./rpc-handlers').then((m) => m.photoViewsOf(id, n)), photoDebug: (id: string) => import('@/splats/world/level').then((m) => m.photoPlacementDebug(id)) }
