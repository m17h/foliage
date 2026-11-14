/**
 * The layered-character editor's own state: which character is open, the
 * mode (rest pose or animating), the frame and facing shown, what is
 * selected, tools and stage options. Kept in a store (not the screen) so it
 * survives closing and reopening the screen; per-character choices (frame,
 * selection, zoom) are remembered per file.
 *
 * The character itself lives in the rig store (`store/rig.ts`): edits commit
 * there as undo steps and autosave.
 */
import { create } from 'zustand'
import type { RigAnimation, RigView, Vec2 } from '@shared/rig/format'
import type { KeyClip, KeyRef, PropGroup } from '@shared/rig/keys'
import { shellStore } from '@/shell/shell-store'
import type { PoseTool } from './model/pose-math'

export type EditMode = 'rest' | 'animate'
export type StageView = 'pixels' | 'parts'
export type StageBackground = 'checker' | 'dark' | 'light' | 'grass'

export interface Overlays {
  bones: boolean
  bounds: boolean
  ground: boolean
  onion: boolean
  points: boolean
  /** Areas the automatic split invented (worth redrawing). */
  filled: boolean
}

export interface CharacterTarget {
  path: string
  request: number
  /** Opened right after splitting a sprite: show the split for review. */
  review?: { image: string } | null
}

/** Per-character view state. */
export interface CharacterUi {
  animation: string | null
  frame: number
  view: RigView | null
  selection: string[]
  /** Parts expanded into property rows in the timeline. */
  expanded: string[]
  /** Art pixels → screen pixels (whole numbers); null: fit. */
  zoom: number | null
  /** Screen offset of the frame's centre from the stage centre. */
  pan: Vec2
}

/** A starter motion (or other animation) shown on the stage before it is applied. */
export interface AnimationPreview {
  name: string
  anim: RigAnimation
  /** What applying does, for the banner. */
  label: string
  apply(): void
}

/** A change someone else (the AI, an outside edit) just made, shown calmly for a few seconds. */
export interface ChangeFlash {
  path: string
  revision: number
  label: string
  source: 'ai' | 'file'
  parts: string[]
  animations: string[]
  settings: boolean
}

export const defaultUi = (): CharacterUi => ({ animation: null, frame: 0, view: null, selection: [], expanded: [], zoom: null, pan: [0, 0] })

interface CharacterState {
  target: CharacterTarget | null
  mode: EditMode
  tool: PoseTool
  /** Posing on a frame creates keys (on by default). */
  autoKey: boolean
  stageView: StageView
  overlays: Overlays
  background: StageBackground
  playing: boolean
  /** Tick shown while playing (holds expanded); null when stopped. */
  playTick: number | null
  /** Facings side by side instead of one. */
  allFacings: boolean
  /** Selected keys in the timeline. */
  keys: KeyRef[]
  /** Timeline rows shown per part: property groups expanded. */
  groups: PropGroup[]
  clipboard: KeyClip | null
  docs: Record<string, CharacterUi>
  preview: AnimationPreview | null
  /** Parts panel shown on narrow screens. */
  partsOpen: boolean
  /** Side panel shown on very narrow screens. */
  inspectorOpen: boolean
  flash: ChangeFlash | null
  /** Height of the timeline in pixels. */
  timelineHeight: number
  open(path: string, options?: { review?: { image: string } | null }): void
  close(): void
  setMode(mode: EditMode): void
  setTool(tool: PoseTool): void
  set(patch: Partial<Pick<CharacterState, 'autoKey' | 'stageView' | 'background' | 'playing' | 'playTick' | 'allFacings' | 'keys' | 'clipboard' | 'preview' | 'partsOpen' | 'inspectorOpen' | 'flash' | 'groups' | 'timelineHeight'>>): void
  setOverlay(id: keyof Overlays, on: boolean): void
  patchUi(path: string, patch: Partial<CharacterUi> | ((ui: CharacterUi) => Partial<CharacterUi>)): void
  endReview(): void
}

let requests = 0

export const useCharacter = create<CharacterState>((set) => ({
  target: null,
  mode: 'animate',
  tool: 'pose',
  autoKey: true,
  stageView: 'pixels',
  overlays: { bones: false, bounds: false, ground: true, onion: false, points: false, filled: true },
  background: 'checker',
  playing: false,
  playTick: null,
  allFacings: false,
  keys: [],
  groups: [],
  clipboard: null,
  docs: {},
  preview: null,
  partsOpen: false,
  inspectorOpen: false,
  flash: null,
  timelineHeight: 236,
  open: (path, options) => {
    set((s) => ({ target: { path, request: ++requests, review: options?.review ?? null }, keys: [], preview: null, playing: false, playTick: null, mode: options?.review ? 'rest' : s.mode }))
    shellStore.getState().setScreen('character', path)
  },
  close: () => set({ target: null, preview: null, playing: false, playTick: null, keys: [] }),
  setMode: (mode) => set({ mode, playing: false, playTick: null, keys: [], tool: 'pose' }),
  setTool: (tool) => set({ tool }),
  set: (patch) => set(patch),
  setOverlay: (id, on) => set((s) => ({ overlays: { ...s.overlays, [id]: on } })),
  patchUi: (path, patch) =>
    set((s) => {
      const ui = s.docs[path] ?? defaultUi()
      const change = typeof patch === 'function' ? patch(ui) : patch
      return { docs: { ...s.docs, [path]: { ...ui, ...change } } }
    }),
  endReview: () => set((s) => (s.target ? { target: { ...s.target, review: null } } : s)),
}))

export const characterStore = useCharacter

export function uiOf(path: string): CharacterUi {
  return useCharacter.getState().docs[path] ?? defaultUi()
}

/** Opens a layered character (`*.rig.json`) in the character editor screen. */
export function openCharacterEditor(path: string, options?: { review?: { image: string } | null }): void {
  useCharacter.getState().open(path, options)
}

interface NewCharacterDialogState {
  open: boolean
  /** Start by splitting this sprite. */
  sprite: string | null
  /** Folder the new character goes to (default: beside the sprite, else assets/characters). */
  folder: string | null
  /** Called with the new character's path once it is made (e.g. to put it on an object). */
  onCreated: ((path: string) => void) | null
  set(patch: Partial<Omit<NewCharacterDialogState, 'set'>>): void
}

/** The "New layered character" dialog (shown by the character screen and the app shell). */
export const useNewCharacterDialog = create<NewCharacterDialogState>((set) => ({ open: false, sprite: null, folder: null, onCreated: null, set: (patch) => set(patch) }))

/** Opens the "New layered character" dialog; with a sprite it starts from splitting that sprite. */
export function openNewCharacterDialog(options: { sprite?: string | null; folder?: string | null; onCreated?: (path: string) => void } = {}): void {
  useNewCharacterDialog.getState().set({ open: true, sprite: options.sprite ?? null, folder: options.folder ?? null, onCreated: options.onCreated ?? null })
}
