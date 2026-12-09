/**
 * The effect workbench's state (the `effect` screen, WorkbenchScreen.tsx):
 * which effect it shows, for which objects, the part being edited, and how
 * the stage shows it (background, 2D pixel art or 3D, speed, "Move it",
 * hidden and soloed parts). The effect itself lives in its file
 * (effect-files.ts); hiding and soloing only change what the stage draws.
 *
 * How the stage looks is remembered between sessions; which parts are
 * hidden is remembered per effect while the app runs.
 */
import { create } from 'zustand'
import { isBuiltinEffect } from '@shared/effects/format'
import type { EffectRaw } from '@shared/effects/edit'
import { shellStore } from '@/shell/shell-store'
import { projectStore } from '@/store/project'

export type StageBackgroundChoice = 'dark' | 'light' | 'scene'
export type StageViewChoice = 'pixel' | '3d'
export type MotionChoice = 'still' | 'line' | 'circle' | 'swing'
export const SPEEDS = [1, 0.5, 0.25] as const
export type Speed = (typeof SPEEDS)[number]

export interface WorkbenchTarget {
  /** `builtin:<id>` or a project `*.effect.json`; a built-in becomes the project's own copy on the first change. */
  ref: string
  /** Objects that play it (opened from the inspector or the picker): a copy of a built-in is used on them. */
  ids: string[]
  /** The built-in this copy was made from in the workbench (to offer it to the scene's objects that still play the built-in). */
  copiedFrom: string | null
  /** The effect as it was when the workbench opened ("Hold to see before"). */
  before: EffectRaw | null
  request: number
}

interface WorkbenchState {
  target: WorkbenchTarget | null
  /** The part whose settings show; null: the effect's own settings. */
  part: string | null
  /** Parts the stage does not draw. */
  hidden: string[]
  /** The only part the stage draws (null: all that are not hidden). */
  solo: string | null
  playing: boolean
  speed: Speed
  background: StageBackgroundChoice
  /** 2D pixel art or smooth 3D (default: as the scene). */
  view: StageViewChoice | null
  motion: MotionChoice
  /** "Move it" speed, meters per second. */
  motionSpeed: number
  /** Framed at the effect's size in the game instead of around it. */
  gameSize: boolean
  open(ref: string, options?: { ids?: readonly string[]; part?: string | null }): void
  /** The effect now lives in another file (the project's own copy of a built-in). */
  retarget(ref: string, copiedFrom: string | null): void
  setBefore(raw: EffectRaw | null): void
  close(): void
  set(patch: Partial<Pick<WorkbenchState, 'part' | 'hidden' | 'solo' | 'playing' | 'speed' | 'background' | 'view' | 'motion' | 'motionSpeed' | 'gameSize'>>): void
  /** A part was renamed: selection, hiding and solo follow it. */
  renamed(from: string, to: string): void
}

const STORAGE_KEY = 'effect-workbench.v1'
type Stored = Partial<Pick<WorkbenchState, 'speed' | 'background' | 'motion' | 'motionSpeed'>>

function readStored(): Stored {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Stored) : {}
  } catch {
    return {}
  }
}

const stored = readStored()
let requests = 0
/** Hidden parts and solo per effect, while the app runs. */
const visibility = new Map<string, { hidden: string[]; solo: string | null }>()

export const useWorkbench = create<WorkbenchState>((set, get) => ({
  target: null,
  part: null,
  hidden: [],
  solo: null,
  playing: true,
  speed: SPEEDS.includes(stored.speed as Speed) ? (stored.speed as Speed) : 1,
  background: stored.background === 'light' || stored.background === 'scene' ? stored.background : 'dark',
  view: null,
  motion: stored.motion === 'line' || stored.motion === 'circle' || stored.motion === 'swing' ? stored.motion : 'still',
  motionSpeed: typeof stored.motionSpeed === 'number' ? stored.motionSpeed : 4,
  gameSize: false,
  open: (ref, options) => {
    const current = get().target
    if (current) visibility.set(current.ref, { hidden: get().hidden, solo: get().solo })
    const seen = visibility.get(ref)
    set({
      target: { ref, ids: [...(options?.ids ?? [])], copiedFrom: null, before: null, request: ++requests },
      part: options?.part ?? null,
      hidden: seen?.hidden ?? [],
      solo: seen?.solo ?? null,
      playing: true,
    })
    shellStore.getState().setScreen('effect')
  },
  retarget: (ref, copiedFrom) =>
    set((s) => {
      if (!s.target || s.target.ref === ref) return {}
      return { target: { ...s.target, ref, copiedFrom: copiedFrom ?? s.target.copiedFrom } }
    }),
  setBefore: (before) => set((s) => (s.target ? { target: { ...s.target, before } } : {})),
  close: () => {
    const current = get().target
    if (current) visibility.set(current.ref, { hidden: get().hidden, solo: get().solo })
    set({ target: null })
  },
  set: (patch) => set(patch),
  renamed: (from, to) =>
    set((s) => ({
      part: s.part === from ? to : s.part,
      hidden: s.hidden.map((n) => (n === from ? to : n)),
      solo: s.solo === from ? to : s.solo,
    })),
}))

export const workbenchStore = useWorkbench

// Another project: the effect shown belonged to the one before, and "Game size" measured its camera.
if (typeof window !== 'undefined') {
  projectStore.subscribe((state, previous) => {
    if (state.project === previous.project) return
    visibility.clear()
    useWorkbench.setState({ target: null, part: null, hidden: [], solo: null, gameSize: false, view: null })
  })
}

if (typeof localStorage !== 'undefined') {
  let last = ''
  useWorkbench.subscribe((s) => {
    const text = JSON.stringify({ speed: s.speed, background: s.background, motion: s.motion, motionSpeed: s.motionSpeed })
    if (text === last) return
    last = text
    try {
      localStorage.setItem(STORAGE_KEY, text)
    } catch {
      /* storage unavailable */
    }
  })
}

/**
 * Opens an effect in the workbench: a project `*.effect.json` or a built-in
 * (`builtin:<id>`; its first change makes the project's own copy, used on
 * `ids` when given). `part` selects one of its parts.
 */
export function openEffectWorkbench(ref: string, options?: { ids?: readonly string[]; part?: string | null }): void {
  useWorkbench.getState().open(ref.replaceAll('\\', '/'), options)
}

/** The parts the stage does not draw, from hide and solo. */
export function hiddenSet(names: readonly string[], hidden: readonly string[], solo: string | null): Set<string> {
  if (solo && names.includes(solo)) return new Set(names.filter((n) => n !== solo))
  return new Set(hidden.filter((n) => names.includes(n)))
}

export const isBuiltinTarget = (target: WorkbenchTarget | null) => !!target && isBuiltinEffect(target.ref)
