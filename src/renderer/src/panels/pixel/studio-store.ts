/**
 * Pixel Studio UI state: which document the screen shows, the tool and its
 * settings, view options and per-document editor state (colors, zoom, frame
 * selection, playback). The document itself, its history and the active
 * layer / frame / selection live in the pixel store (`@/store/pixel`), the
 * one path shared with the AI.
 *
 * Tool settings and view options are remembered between sessions.
 */
import { create } from 'zustand'
import type { DitherPattern } from '@shared/pixel/raster'
import { shellStore, type ScreenId } from '@/shell/shell-store'
import type { Mirror } from './strokes'
import type { Viewport } from './view'

export type ToolId =
  | 'pencil'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'fill'
  | 'picker'
  | 'select'
  | 'lasso'
  | 'wand'
  | 'move'
  | 'shade'
  | 'dither'

export interface ToolSettings {
  size: number
  shape: 'square' | 'round'
  /** Pencil: no doubled corners. */
  perfect: boolean
  mirror: Mirror
  /** Only paint over pixels already drawn. */
  lockAlpha: boolean
  /** Rectangle / ellipse filled instead of outlined. */
  fillShapes: boolean
  /** Fill / wand: connected area only (off: every pixel of that color). */
  contiguous: boolean
  /** Fill: judge areas on the whole picture instead of the layer. */
  sampleAll: boolean
  /** Shading brush: one ramp step darker or lighter. */
  shade: 'darker' | 'lighter'
  pattern: DitherPattern
}

export type Background = 'checker' | 'dark' | 'mid' | 'light'
export type Guides = 'none' | 'iso' | 'topdown'

export interface ViewOptions {
  grid: boolean
  /** Tile grid every N pixels; 0 = off. */
  tileGrid: number
  /** Repeat the picture around itself (seamless tiles). */
  tiled: boolean
  background: Background
  guides: Guides
  onion: boolean
  onionBefore: number
  onionAfter: number
  /** Reference image: hidden, traced under the art, or beside the canvas. */
  reference: 'off' | 'under' | 'beside'
  referenceOpacity: number
}

export interface DocUi {
  /** Palette values (0 = transparent). */
  primary: number
  secondary: number
  viewport: Viewport | null
  /** Frames selected in the timeline (always includes the current frame when non-empty). */
  frames: number[]
  playing: boolean
  /** Animation being played / looped (null: all frames, or the selected ones). */
  animation: string | null
  /** Quality findings the user dismissed (by message). */
  dismissed: string[]
}

/** Where the studio's Back / Close / Esc goes when another screen opened it (default: the world). */
export interface StudioReturn {
  screen: ScreenId
  focus?: string
  /** Shown as “Back to <label>”. */
  label: string
  /** What is drawn is part of something else (an effect's particle picture), not placed by itself: no "Place in scene". */
  noPlace?: boolean
}

export interface StudioTarget {
  path: string
  returnTo?: StudioReturn
  /** Increments on every open request, so reopening the same file refocuses it. */
  request: number
}

interface StudioState {
  target: StudioTarget | null
  tool: ToolId
  settings: ToolSettings
  view: ViewOptions
  docs: Record<string, DocUi>
  open(path: string, returnTo?: StudioReturn): void
  close(): void
  setTool(tool: ToolId): void
  patchSettings(patch: Partial<ToolSettings>): void
  patchView(patch: Partial<ViewOptions>): void
  patchDoc(path: string, patch: Partial<DocUi> | ((ui: DocUi) => Partial<DocUi>)): void
}

export const DEFAULT_SETTINGS: ToolSettings = {
  size: 1,
  shape: 'square',
  perfect: true,
  mirror: null,
  lockAlpha: false,
  fillShapes: false,
  contiguous: true,
  sampleAll: false,
  shade: 'darker',
  pattern: 'checker',
}

export const DEFAULT_VIEW: ViewOptions = {
  grid: true,
  tileGrid: 0,
  tiled: false,
  background: 'checker',
  guides: 'none',
  onion: false,
  onionBefore: 1,
  onionAfter: 1,
  reference: 'under',
  referenceOpacity: 0.35,
}

export const defaultDocUi = (): DocUi => ({ primary: 1, secondary: 0, viewport: null, frames: [], playing: false, animation: null, dismissed: [] })

const STORAGE_KEY = 'pixel-studio.v1'

function readStored(): { tool?: ToolId; settings?: Partial<ToolSettings>; view?: Partial<ViewOptions> } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as ReturnType<typeof readStored>) : {}
  } catch {
    return {}
  }
}

const stored = typeof localStorage === 'undefined' ? {} : readStored()
let requests = 0

export const useStudio = create<StudioState>((set) => ({
  target: null,
  tool: stored.tool ?? 'pencil',
  settings: { ...DEFAULT_SETTINGS, ...stored.settings },
  view: { ...DEFAULT_VIEW, ...stored.view },
  docs: {},
  open: (path, returnTo) => {
    set({ target: { path: path.replaceAll('\\', '/'), returnTo, request: ++requests } })
    shellStore.getState().setScreen('pixel')
  },
  close: () => set({ target: null }),
  setTool: (tool) => set({ tool }),
  patchSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
  patchView: (patch) => set((s) => ({ view: { ...s.view, ...patch } })),
  patchDoc: (path, patch) =>
    set((s) => {
      const current = s.docs[path] ?? defaultDocUi()
      const next = typeof patch === 'function' ? patch(current) : patch
      return { docs: { ...s.docs, [path]: { ...current, ...next } } }
    }),
}))

export const studioStore = useStudio

if (typeof localStorage !== 'undefined') {
  let last = ''
  useStudio.subscribe((s) => {
    const text = JSON.stringify({ tool: s.tool, settings: s.settings, view: s.view })
    if (text === last) return
    last = text
    try {
      localStorage.setItem(STORAGE_KEY, text)
    } catch {
      /* storage unavailable */
    }
  })
}

export function docUi(path: string): DocUi {
  return useStudio.getState().docs[path] ?? defaultDocUi()
}

/**
 * Opens art in the Pixel Studio screen. `path` is a pixel document
 * (`*.pixel.json`) or an image. For an image, the document beside it that
 * exports to that same image is opened, or one is created from the image
 * whose saves write back to that same file (same name and folder; always
 * when another screen hands the image over with `returnTo`, else only when
 * the conversion is exact).
 * With `returnTo`, the studio shows “Back to <label>”, and Back, Close and
 * Esc return to that screen once pending saves are written.
 */
export function openPixelStudio(path: string, options?: { returnTo?: StudioReturn }): void {
  const p = path.replaceAll('\\', '/')
  if (p.toLowerCase().endsWith('.pixel.json')) {
    useStudio.getState().open(p, options?.returnTo)
    return
  }
  void import('./open-image')
    .then(({ documentForImage }) => documentForImage(p, { writeBack: options?.returnTo ? true : 'auto' }))
    .then((doc) => {
      if (doc) useStudio.getState().open(doc, options?.returnTo)
    })
}
