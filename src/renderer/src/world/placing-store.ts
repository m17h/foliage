/**
 * Placing settings (Tool options) and the place brush. Editor preferences,
 * remembered on this computer, never written into scenes.
 */
import { create } from 'zustand'

const KEY = 'foliage.placing.v1'

export interface PlacingState {
  /** Moving an object slides it along whatever is under the pointer (Shift does the opposite while dragging). */
  stickToSurfaces: boolean
  /** Things standing on a surface turn to follow its slope. */
  lean: boolean
  /** Moving an object snaps its sides to nearby objects (walls click together). Ctrl turns it off while dragging. */
  snapSides: boolean
  /** Models and solid-looking images dropped into the world get Collision (world/placed-art.ts), like Shapes from the Add menu. */
  solidDrops: boolean

  /** The place brush is out (the viewport paints with it). */
  brush: boolean
  /** What the brush puts down: reusable objects, models or Shapes; several mix. */
  sources: string[]
  /** Brush radius in meters. */
  radius: number
  /** Least distance between placed things, in meters. */
  spacing: number
  /** Random turn around the vertical, degrees (360: any way). */
  turn: number
  /** Random size range. */
  sizeMin: number
  sizeMax: number
  /** The brush removes what it painted (Shift while painting). */
  erase: boolean
  /** Things the brush put down most recently (rail shortcuts). */
  recent: string[]

  set(patch: Partial<Omit<PlacingState, 'set' | 'openBrush' | 'closeBrush'>>): void
  /** Takes the brush out with these things (or the last ones). */
  openBrush(sources?: string[]): void
  closeBrush(): void
}

type Saved = Pick<PlacingState, 'stickToSurfaces' | 'lean' | 'snapSides' | 'solidDrops' | 'radius' | 'spacing' | 'turn' | 'sizeMin' | 'sizeMax' | 'recent'>

function load(): Partial<Saved> {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Partial<Saved>) : {}
  } catch {
    return {}
  }
}

export const usePlacing = create<PlacingState>((set, get) => ({
  stickToSurfaces: false,
  lean: false,
  snapSides: true,
  solidDrops: true,
  brush: false,
  sources: [],
  radius: 4,
  spacing: 2,
  turn: 360,
  sizeMin: 0.85,
  sizeMax: 1.15,
  erase: false,
  recent: [],
  ...load(),
  set(patch) {
    set(patch)
    const s = get()
    try {
      const saved: Saved = { stickToSurfaces: s.stickToSurfaces, lean: s.lean, snapSides: s.snapSides, solidDrops: s.solidDrops, radius: s.radius, spacing: s.spacing, turn: s.turn, sizeMin: s.sizeMin, sizeMax: s.sizeMax, recent: s.recent }
      localStorage.setItem(KEY, JSON.stringify(saved))
    } catch {
      /* storage unavailable */
    }
  },
  openBrush(sources) {
    const next = sources?.length ? sources : get().sources.length ? get().sources : get().recent.slice(0, 1)
    const recent = [...new Set([...next, ...get().recent])].slice(0, 8)
    get().set({ brush: true, sources: next, erase: false, recent })
  },
  closeBrush() {
    set({ brush: false, erase: false })
  },
}))

export const placingStore = usePlacing
