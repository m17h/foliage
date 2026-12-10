/**
 * A project on its way in: what the loading box shows (shell/ProjectLoading)
 * from the moment the user opens, makes or copies a project until its scene
 * stands there, pictures and models included, and the view moves smoothly.
 *
 * The steps are real: the project store says where it is, then the viewport
 * says how many of the scene's objects have what they need. A picture that is
 * missing counts as done, and the box never stays longer than `MAX_MS` after
 * the scene is there: whatever still loads then arrives in view.
 */
import { create } from 'zustand'
import { motionMs } from '@/components/ui'
import { getViewportHandle } from '@/viewport/handle'

export type OpeningStep = 'making' | 'copying' | 'opening' | 'scene' | 'objects' | 'view' | 'done'

export interface Opening {
  /** The project's name, as far as it is known. */
  name: string
  step: OpeningStep
  /** Objects of the scene that are ready, of all that need a picture or model. */
  done: number
  total: number
}

export const useOpening = create<{ opening: Opening | null }>(() => ({ opening: null }))

/** How far along it is, 0 to 1. */
export function openingProgress({ step, done, total }: Opening): number {
  if (step === 'done') return 1
  if (step === 'view') return 0.94
  if (step === 'objects') return 0.35 + 0.55 * (total ? done / total : 0)
  return step === 'scene' ? 0.25 : 0.08
}

/** Long enough to be read, so a small project's box is no flash. */
const MIN_MS = 500
const MAX_MS = 20_000
/** Frames in a row quicker than this mean the view has settled; given up on after `SETTLE_MS`. */
const SMOOTH_MS = 45
const SMOOTH_FRAMES = 4
const SETTLE_MS = 1500

let current = 0
let startedAt = 0

const patch = (token: number, next: Partial<Opening>) => {
  if (token !== current) return
  useOpening.setState(({ opening }) => (opening ? { opening: { ...opening, ...next } } : {}))
}

/** The box appears. Returns the token for the calls below (a later opening takes over). */
export function beginOpening(name: string, step: 'making' | 'copying' | 'opening'): number {
  startedAt = performance.now()
  useOpening.setState({ opening: { name, step, done: 0, total: 0 } })
  return ++current
}

/** Resolves once the box covers the window: an open project is put away behind it, not in view. */
export function openingCovers(): Promise<void> {
  return typeof requestAnimationFrame === 'function' ? new Promise((resolve) => setTimeout(resolve, motionMs('--motion-open') + 20)) : Promise.resolve()
}

/** The project is there; its scene is being read. */
export const openingScene = (token: number, name: string): void => patch(token, { name, step: 'scene' })

/** It failed or was given up: the box goes at once. */
export function cancelOpening(token: number): void {
  if (token === current) useOpening.setState({ opening: null })
}

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(() => resolve(performance.now())))

/** The scene is open: follows its objects and the view, then lets the box go. */
export async function finishOpening(token: number): Promise<void> {
  // No window to draw in (tests).
  if (typeof requestAnimationFrame !== 'function') return cancelOpening(token)
  const sceneAt = performance.now()
  let last = sceneAt
  let loadedAt = 0
  let smooth = 0
  // The viewport takes in the new scene first.
  let frames = 0
  patch(token, { step: 'objects' })
  while (token === current && performance.now() - sceneAt < MAX_MS) {
    const now = await frame()
    smooth = now - last < SMOOTH_MS ? smooth + 1 : 0
    last = now
    const loading = getViewportHandle()?.loading?.()
    if (!loading || ++frames < 3) continue
    if (loading.done < loading.total) {
      loadedAt = 0
      const { opening } = useOpening.getState()
      if (opening?.done !== loading.done || opening.total !== loading.total) patch(token, { step: 'objects', ...loading })
      continue
    }
    if (!loadedAt) {
      loadedAt = now
      smooth = 0
      patch(token, { step: 'view', ...loading })
    }
    if (smooth >= SMOOTH_FRAMES || now - loadedAt > SETTLE_MS) break
  }
  patch(token, { step: 'done' })
  // The bar reaches its end before the box goes.
  await new Promise((resolve) => setTimeout(resolve, Math.max(160, MIN_MS - (performance.now() - startedAt))))
  cancelOpening(token)
}
