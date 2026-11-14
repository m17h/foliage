/** What the Pixel Studio's panels share: the document path, the canvas, notices and canvas highlights. */
import { createContext, useContext, type RefObject } from 'react'
import type { PixelCanvasHandle } from './PixelCanvas'
import type { LoadedReference } from './references'

export interface StudioContextValue {
  path: string
  canvas: RefObject<PixelCanvasHandle | null>
  /** A short message over the canvas ("“Body” is locked..."). */
  notify(text: string): void
  /** Pixels to ring on the canvas (a quality finding or a reference region). */
  setFindings(points: [number, number][]): void
  /** Palette value whose pixels to show on the canvas. */
  usage: number | null
  setUsage(value: number | null): void
  reference: LoadedReference | null
}

export const StudioContext = createContext<StudioContextValue | null>(null)

export function useStudioContext(): StudioContextValue {
  const value = useContext(StudioContext)
  if (!value) throw new Error('Pixel Studio panels must be inside the studio.')
  return value
}
