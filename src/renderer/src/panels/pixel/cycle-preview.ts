/**
 * Pixel Studio's live preview of color cycling (shared/color-cycle.ts): while
 * it plays for a document, the canvas and the real-size preview show every
 * cycling ramp's colors moving, exactly by palette value (what the game shows
 * with the exported sheet). Drawing keeps working meanwhile; the document is
 * never changed by the preview.
 */
import { create } from 'zustand'
import { cycleValueMap } from '@shared/color-cycle'
import type { PixelDoc } from '@shared/pixel/format'
import { file as pixelFile } from '@/store/pixel'

interface CyclePreviewState {
  /** Documents whose cycles play on the canvas. */
  playing: Record<string, boolean>
  setPlaying(path: string, on: boolean): void
}

export const useCyclePreview = create<CyclePreviewState>((set) => ({
  playing: {},
  setPlaying: (path, on) => set((s) => ({ playing: { ...s.playing, [path]: on } })),
}))

/** The ramps that cycle, as palette values in the order their colors flow. */
export function cyclingRamps(doc: Pick<PixelDoc, 'ramps' | 'palette'>): { values: number[]; cycle: NonNullable<PixelDoc['ramps'][number]['cycle']> }[] {
  return doc.ramps
    .filter((r) => r.cycle?.on && r.colors.length > 1)
    .map((r) => {
      const values = r.colors.filter((v) => v >= 1 && v <= doc.palette.length)
      return { values: r.cycle!.reverse ? [...values].reverse() : values, cycle: r.cycle! }
    })
}

/** Which palette value each value shows `time` seconds into the cycles (null: nothing cycles). */
export function cycleMapAt(doc: Pick<PixelDoc, 'ramps' | 'palette'>, time: number): Uint8Array | null {
  const ramps = cyclingRamps(doc)
  return ramps.length ? cycleValueMap(ramps, time) : null
}

/**
 * Calls `show` with the value map whenever the colors step while the preview
 * plays for `path`, and with null when it stops. Returns a function that stops
 * watching.
 */
export function watchCycleColors(path: string, show: (map: Uint8Array | null) => void): () => void {
  let raf = 0
  let started = 0
  let shownKey = ''
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    const doc = pixelFile(path)?.doc
    const map = doc ? cycleMapAt(doc, (now - started) / 1000) : null
    const key = map ? map.join(',') : ''
    if (key === shownKey) return
    shownKey = key
    show(map)
  }
  const sync = (playing: boolean) => {
    if (playing && !raf) {
      started = performance.now()
      shownKey = ''
      raf = requestAnimationFrame(frame)
    } else if (!playing && raf) {
      cancelAnimationFrame(raf)
      raf = 0
      shownKey = ''
      show(null)
    }
  }
  sync(!!useCyclePreview.getState().playing[path])
  const off = useCyclePreview.subscribe((s) => sync(!!s.playing[path]))
  return () => {
    off()
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }
}
