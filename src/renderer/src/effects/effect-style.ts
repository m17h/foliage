/**
 * The open project's effect style (shared/effects/style.ts, `effects/style.json`)
 * in the editor: read when the project opens and again when the file changes
 * (by hand here, or by Claude writing it), its palette's colors resolved (a
 * project pixel document or pixel style is read), and saved as one undo step
 * when the Effect style card changes it.
 *
 * New effects take it: "Make my own" and "Start from…" (effect-files.ts
 * `copyBuiltin`, `startFrom`), "Draw your own…" (its palette), and Claude
 * through view_effect's numbers and `check`.
 */
import { create } from 'zustand'
import { stringifyPretty } from '@shared/scene'
import { EFFECT_STYLE_PATH, defaultEffectStyle, effectStyleJson, parseEffectStyle, styleOps, type EffectStyle } from '@shared/effects/style'
import { applyOps, type EffectRaw } from '@shared/effects/edit'
import { paletteColors } from '@shared/effects/picture'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { pushWorldStep } from '@/terrain/store'
import { editorPictures } from './pictures'

interface EffectStyleState {
  style: EffectStyle
  /** The style file exists in the project. */
  exists: boolean
  /** What is wrong with the file (the default style is used meanwhile). */
  error: string | null
  /** The palette's colors (null: no palette, or it could not be read). */
  colors: string[] | null
  loaded: boolean
}

export const useEffectStyle = create<EffectStyleState>(() => ({ style: defaultEffectStyle(), exists: false, error: null, colors: null, loaded: false }))

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')

/** The texts the editor wrote, whose watcher echo comes back. */
const echoes: string[] = []
let started = false
let generation = 0

async function resolveColors(style: EffectStyle): Promise<string[] | null> {
  const spec = style.palette
  if (spec === undefined) return null
  const fixed = paletteColors(spec)
  if (fixed) return fixed
  try {
    const colors = await editorPictures.paletteColors(spec)
    return colors?.length ? colors : null
  } catch {
    return null
  }
}

/** Takes the style text (null: no file). */
async function take(text: string | null): Promise<void> {
  const mine = ++generation
  const { style, error } = parseEffectStyle(text)
  const colors = await resolveColors(style)
  if (mine !== generation) return
  useEffectStyle.setState({ style, exists: text !== null, error, colors, loaded: true })
}

/** Reads the file again. */
export async function reloadEffectStyle(): Promise<void> {
  const text = await readProjectText(EFFECT_STYLE_PATH)
  const at = text === null ? -1 : echoes.indexOf(text)
  if (at >= 0) {
    echoes.splice(0, at + 1)
    return
  }
  await take(text)
}

/** Starts following the open project's style (once). */
export function ensureEffectStyle(): void {
  if (started || typeof window === 'undefined') return
  started = true
  let project = projectStore.getState().project?.path ?? null
  if (project) void reloadEffectStyle()
  projectStore.subscribe((state) => {
    const next = state.project?.path ?? null
    if (next === project) return
    project = next
    echoes.length = 0
    useEffectStyle.setState({ style: defaultEffectStyle(), exists: false, error: null, colors: null, loaded: false })
    if (next) void reloadEffectStyle()
  })
  if ((window as { bridge?: unknown }).bridge) {
    bridge.on('project:fileChanged', (event) => {
      if (event.isDirectory) return
      const path = normalize(event.path)
      // The style itself, or the project palette it names (repainted in Pixel Studio).
      const palette = useEffectStyle.getState().style.palette
      if (path === EFFECT_STYLE_PATH || (typeof palette === 'string' && path === palette)) void reloadEffectStyle()
    })
  }
}

/** The style now (starts following it). */
export function effectStyleNow(): EffectStyleState {
  ensureEffectStyle()
  return useEffectStyle.getState()
}

/** The hook for the card and the inspector. */
export function useProjectEffectStyle(): EffectStyleState {
  ensureEffectStyle()
  return useEffectStyle()
}

function write(text: string): void {
  echoes.push(text)
  if (echoes.length > 12) echoes.shift()
  void bridge.invoke('project:writeFile', EFFECT_STYLE_PATH, text).then(
    (result) => {
      if (!result.ok) toast.error('The effect style could not be saved', { description: result.error })
    },
    () => undefined,
  )
}

const textOf = (style: EffectStyle) => `${stringifyPretty(effectStyleJson(style))}\n`

/** Changes the project's effect style: shown at once, saved, one undo step. */
export function setEffectStyle(change: Partial<EffectStyle>, label: string): void {
  const state = effectStyleNow()
  const before = state.style
  const after: EffectStyle = { ...before, ...change }
  if (change.palette === undefined && 'palette' in change) delete (after as Partial<EffectStyle>).palette
  const beforeText = textOf(before)
  const afterText = textOf(after)
  if (beforeText === afterText) return
  const apply = (style: EffectStyle, text: string) => {
    void take(text)
    useEffectStyle.setState({ style, exists: true, error: null })
    write(text)
  }
  apply(after, afterText)
  pushWorldStep(EFFECT_STYLE_PATH, label, { undo: () => apply(before, beforeText), redo: () => apply(after, afterText) })
}

/**
 * A new effect's JSON in the project's style (palette with its colors moved, the look's pixel art
 * settings, the pixel art size): what "Make my own" and "Start from…" write. As it is when the
 * project has no style.
 */
export function inProjectStyle(raw: EffectRaw): EffectRaw {
  const { style, colors } = effectStyleNow()
  const ops = styleOps(raw, style, colors)
  return ops.length ? applyOps(raw, ops) : raw
}
