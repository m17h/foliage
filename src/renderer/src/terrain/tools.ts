/**
 * Terrain tool settings (pure UI state, never saved into scenes): which
 * mode (sculpt, paint, scatter) is on, the brush of each, size, strength
 * and the rest. Sizes are in meters.
 */
import { create } from 'zustand'
import type { SculptTool, StampShape } from '@shared/terrain/brush'

export type TerrainMode = 'sculpt' | 'paint' | 'scatter'

export interface BrushSettings {
  /** Meters. */
  radius: number
  /** 0..1. */
  strength: number
  /** 0 hard .. 1 soft. */
  falloff: number
}

export interface TerrainToolState {
  /** Entity id of the terrain being edited. */
  terrainId: string | null
  /** Null: the terrain is selected but the brushes are off (clicks select, the gizmo moves). */
  mode: TerrainMode | null
  /** naturalEdges: raise / lower with ragged, natural edges (shores, banks). */
  sculpt: BrushSettings & { tool: SculptTool; stamp: StampShape; height: number; noiseScale: number; naturalEdges: boolean }
  paint: BrushSettings & { layer: number; noiseEdge: number; opacity: number }
  scatter: BrushSettings & { types: string[]; erase: boolean; density: number; maxSlope: number }
  /** Pen pressure changes the strength (and size, when on). */
  pressureSize: boolean
  /** Scatter types and paint layers used last, most recent first (the rail shows a few of them). */
  recentScatter: string[]
  recentLayers: number[]

  setMode(terrainId: string | null, mode: TerrainMode | null): void
  patch<K extends TerrainMode>(mode: K, values: Partial<TerrainToolState[K]>): void
  setPressureSize(on: boolean): void
}

export const useTerrainTools = create<TerrainToolState>((set) => ({
  terrainId: null,
  mode: null,
  sculpt: { tool: 'raise', radius: 14, strength: 0.5, falloff: 0.65, stamp: 'mountain', height: 10, noiseScale: 12, naturalEdges: true },
  paint: { layer: 3, radius: 8, strength: 0.6, falloff: 0.5, noiseEdge: 0.35, opacity: 1 },
  scatter: { types: ['pine'], radius: 16, strength: 0.6, falloff: 0.35, erase: false, density: 1, maxSlope: 35 },
  pressureSize: false,
  recentScatter: ['pine', 'oak', 'rock', 'grass'],
  recentLayers: [],
  setMode: (terrainId, mode) => set({ terrainId, mode }),
  patch: (mode, values) =>
    set((s) => {
      const next = { [mode]: { ...s[mode], ...values } } as Partial<TerrainToolState>
      const types = (values as Partial<TerrainToolState['scatter']>).types
      if (mode === 'scatter' && types) next.recentScatter = [...types, ...s.recentScatter.filter((t) => !types.includes(t))].slice(0, 12)
      const layer = (values as Partial<TerrainToolState['paint']>).layer
      if (mode === 'paint' && layer !== undefined) next.recentLayers = [layer, ...s.recentLayers.filter((l) => l !== layer)].slice(0, 8)
      return next
    }),
  setPressureSize: (pressureSize) => set({ pressureSize }),
}))
export const terrainTools = useTerrainTools

/**
 * The few items a rail shows: the most recently used first (and the current
 * ones always), then the rest in order, `count` in all.
 */
export function railItems<T>(all: readonly T[], recent: readonly T[], current: readonly T[], count: number): T[] {
  const out: T[] = []
  const add = (item: T) => {
    if (out.length < count && all.includes(item) && !out.includes(item)) out.push(item)
  }
  current.forEach(add)
  recent.forEach(add)
  all.forEach(add)
  // Keep the rail's order stable: as in the full list.
  return all.filter((item) => out.includes(item))
}

/** The brush settings of the active mode. */
export function activeBrush(state: TerrainToolState = terrainTools.getState()): BrushSettings | null {
  return state.mode ? state[state.mode] : null
}

export const MIN_RADIUS = 0.5
export const MAX_RADIUS = 400

/** Bracket keys: one step bigger or smaller (about 15%, like drawing apps). */
export function stepRadius(radius: number, direction: 1 | -1): number {
  const next = radius * (direction > 0 ? 1.18 : 1 / 1.18)
  return Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, Math.round(next * 10) / 10))
}
