/** React access to the viewport's floating zones (overlay-zones.ts). */
import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useEditorStore } from '@/store/editor'
import { layoutZones, occupyBar, occupyBottom, occupyTopLeft, overlayStore, zoneInput, type Zones } from './overlay-zones'

/** The current layout of the floating zones. */
export function useZones(): Zones {
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const state = overlayStore(useShallow((s) => s))
  return layoutZones(zoneInput(state, flat))
}

/** Keeps a registration while `shown` (and removes it on unmount). */
export function useOccupyTopLeft(key: string, shown: boolean, width: number, height: number): void {
  useEffect(() => {
    occupyTopLeft(key, shown ? { width, height } : null)
    return () => occupyTopLeft(key, null)
  }, [key, shown, width, height])
}

export function useOccupyBar(key: string, shown: boolean): void {
  useEffect(() => {
    occupyBar(key, shown)
    return () => occupyBar(key, false)
  }, [key, shown])
}

export function useOccupyBottom(key: string, width: number | null): void {
  useEffect(() => {
    occupyBottom(key, width)
    return () => occupyBottom(key, null)
  }, [key, width])
}
