/**
 * The Gear view's own state: what is tried on per character (not saved: a
 * try-on), the slot picked, the animation shown and whether it plays, and
 * whether nudges change every facing or one. Looks load through the same
 * file access characters use.
 */
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { loadLook, lookKey, type ColorSwap, type GearLook } from '@shared/gear/look'
import type { RigView } from '@shared/rig/format'
import { rigLoadIO, useRigsStore } from '@/store/rig'
import { useProjectStore } from '@/store/project'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export interface TryOn {
  /** Slot -> item ("table/id") tried on. */
  worn: Record<string, string>
  slot: string | null
  animation: string | null
  playing: boolean
  /** The facing nudges apply to when `perFacing` (and the one framed). */
  view: RigView | null
  perFacing: boolean
  zoom: number | null
}

interface GearState {
  on: boolean
  byPath: Record<string, TryOn>
  /** Opens the Gear view (the character screen shows it instead of posing). */
  setOn(on: boolean): void
  patch(path: string, patch: Partial<TryOn> | ((t: TryOn) => Partial<TryOn>)): void
}

export const emptyTryOn = (): TryOn => ({ worn: {}, slot: null, animation: null, playing: true, view: null, perFacing: false, zoom: null })

export const useGear = create<GearState>((set) => ({
  on: false,
  byPath: {},
  setOn: (on) => set({ on }),
  patch: (path, patch) =>
    set((s) => {
      const t = s.byPath[path] ?? emptyTryOn()
      return { byPath: { ...s.byPath, [path]: { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } } }
    }),
}))

export const gearStore = useGear

// Dev automation (UI tests, screenshots) reaches the try-on as `window.__foliage.gear`.
if (DEV_HOOKS && typeof window !== 'undefined') {
  setTimeout(() => {
    const hooks = window as unknown as { __foliage?: Record<string, unknown> }
    if (hooks.__foliage) hooks.__foliage.gear = Object.assign(useGear, { tryOn })
  }, 0)
}

/** Opens a character in the Gear view with an item tried on (the Data screen's "Try on"). */
export function tryOn(path: string, slot: string, item: string): void {
  useGear.getState().patch(path, (t) => ({ worn: { ...t.worn, [slot]: item }, slot }))
  useGear.getState().setOn(true)
}

const cache = new Map<string, Promise<GearLook>>()

/** Looks of the items tried on, by look key; reloaded when project files change. */
export function useLooks(wanted: readonly { path: string; colors: ColorSwap[] }[]): { looks: Map<string, GearLook>; errors: Map<string, string> } {
  const files = useProjectStore((s) => s.files)
  const assetsRevision = useRigsStore((s) => s.assetsRevision)
  const [state, setState] = useState<{ looks: Map<string, GearLook>; errors: Map<string, string> }>({ looks: new Map(), errors: new Map() })
  const key = JSON.stringify(wanted)
  useEffect(() => {
    // Files changed on disk: read them again.
    cache.clear()
  }, [files, assetsRevision])
  useEffect(() => {
    const io = rigLoadIO()
    if (!io) return
    let live = true
    const list = JSON.parse(key) as { path: string; colors: ColorSwap[] }[]
    void Promise.all(
      list.map(async (w) => {
        const k = lookKey(w.path, w.colors)
        let p = cache.get(k)
        if (!p) {
          p = loadLook(w.path, io, w.colors)
          cache.set(k, p)
          p.catch(() => cache.delete(k))
        }
        try {
          return { k, look: await p, error: null }
        } catch (error) {
          return { k, look: null, error: error instanceof Error ? error.message : String(error) }
        }
      }),
    ).then((results) => {
      if (!live) return
      const looks = new Map<string, GearLook>()
      const errors = new Map<string, string>()
      for (const r of results) {
        if (r.look) looks.set(r.k, r.look)
        else if (r.error) errors.set(r.k, r.error)
      }
      setState({ looks, errors })
    })
    return () => {
      live = false
    }
  }, [key, files, assetsRevision])
  return state
}
