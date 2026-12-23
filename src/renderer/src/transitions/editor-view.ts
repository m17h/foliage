/**
 * Scene transitions over the editor: "Try it" plays one over the viewport
 * (or in the running game, when one plays), and a sequence's styled cover is
 * previewed there. The viewport's layer (TransitionLayer.tsx) sits above the
 * world and below the editor's own handles and overlays.
 */
import { CameraComponentSchema, type SceneDoc } from '@shared/scene'
import { DEFAULT_TRANSITION, transitionOf, type TransitionSpec } from '@shared/transition/format'
import type { TransitionPhase } from '@shared/transition/math'
import { TransitionPlayer, type TransitionView } from '@runtime/transition/player'
import { getViewportHandle } from '@/viewport/handle'
import { sceneStore } from '@/store/scene'
import { editorMasks } from './preview'
import { playStore } from '@/store/play'
import { tryGameTransition } from '@/play/controller'
import { DEV_HOOKS } from '@/lib/dev-hooks'

const PLAYER_BEHAVIORS = ['TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter']

let layer: HTMLElement | null = null
let player: TransitionPlayer | null = null
let picture: HTMLImageElement | null = null

/** The viewport's transition layer registers itself while mounted. */
export function registerTransitionLayer(element: HTMLElement): () => void {
  layer = element
  return () => {
    if (layer !== element) return
    player?.dispose()
    player = null
    layer = null
  }
}

/** A pixel-perfect 2D scene's art size (its first camera), else null. */
export function pixelArtOf(doc: Pick<SceneDoc, 'mode' | 'entities'> | null | undefined): { pixelsPerUnit: number } | null {
  if (!doc || doc.mode !== '2d') return null
  const withCamera = doc.entities.filter((e) => e.components.camera)
  const pick = withCamera.find((e) => e.enabled !== false) ?? withCamera[0]
  if (!pick) return null
  const parsed = CameraComponentSchema.safeParse(pick.components.camera)
  if (!parsed.success || parsed.data.projection !== 'orthographic' || !parsed.data.pixelPerfect) return null
  return { pixelsPerUnit: parsed.data.pixelsPerUnit > 0 ? parsed.data.pixelsPerUnit : 16 }
}

/** The editor's view of the scene as a transition sees it (art pixels on screen, where the player is). */
export function editorView(): TransitionView {
  const scale = () => (window.devicePixelRatio > 0 ? window.devicePixelRatio : 1)
  return {
    masks: editorMasks,
    artPixel() {
      const art = pixelArtOf(sceneStore.getState().doc)
      const handle = getViewportHandle()
      if (!art || !handle?.worldToScreen) return 0
      const a = handle.worldToScreen(0, 0, 0)
      const b = handle.worldToScreen(1 / art.pixelsPerUnit, 0, 0)
      const px = Math.abs(b[0] - a[0]) * scale()
      return Number.isFinite(px) && px > 0 ? Math.max(1, Math.round(px)) : 0
    },
    point(spec: TransitionSpec, _phase: TransitionPhase) {
      const at = spec.at
      if (at === 'center') return null
      const width = layer?.clientWidth ?? 0
      const height = layer?.clientHeight ?? 0
      if (typeof at === 'object' && 'x' in at) return { x: at.x * width, y: at.y * height }
      const doc = sceneStore.getState().doc
      const handle = getViewportHandle()
      if (!doc || !handle?.worldToScreen || !handle.objectBounds) return null
      const wanted = typeof at === 'object' && 'object' in at ? doc.entities.find((e) => e.id === at.object || e.name === at.object) : undefined
      const target = wanted ?? doc.entities.find((e) => Object.keys((e.components.behaviors as Record<string, unknown> | undefined) ?? {}).some((b) => PLAYER_BEHAVIORS.includes(b))) ?? doc.entities.find((e) => Array.isArray(e.components.tags) && (e.components.tags as unknown[]).includes('player'))
      const box = target ? handle.objectBounds(target.id) : null
      if (!box) return null
      const [x, y] = handle.worldToScreen((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2)
      return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
    },
    picture: () => picture,
  }
}

/** A picture of the viewport as it is (pixelate's blocks come from it). */
async function viewPicture(): Promise<HTMLImageElement | null> {
  const handle = getViewportHandle()
  if (!handle) return null
  try {
    const shot = await handle.capture(1600)
    const image = new Image()
    image.src = `data:${shot.mimeType};base64,${shot.base64}`
    await image.decode()
    return image
  } catch {
    return null
  }
}

/**
 * "Try it": plays a transition out, a moment covered, and back in, on the
 * running game when one plays, else over the editor's view. Resolves when done.
 */
export async function tryTransition(spec: TransitionSpec | null): Promise<void> {
  if (!spec) return
  const status = playStore.getState().status
  if ((status === 'playing' || status === 'paused') && tryGameTransition(spec)) {
    await new Promise((resolve) => setTimeout(resolve, (spec.out + spec.in) * 1000 + 450))
    return
  }
  if (!layer) return
  player ??= new TransitionPlayer(layer, editorView(), 5, 'transitionPreview')
  // The picture may have been repainted since.
  if (spec.picture) editorMasks.forget(spec.picture)
  picture = spec.kind === 'pixelate' ? await viewPicture() : null
  await player.cover(spec)
  await new Promise((resolve) => setTimeout(resolve, 350))
  await player.uncover(spec, { keepPicture: true })
  picture = null
}

/** A sequence's styled cover over the editor's view while it is previewed (null clears it). */
export function showSequenceCover(cover: { amount: number; color: string; style?: string } | null): void {
  if (!layer) return
  if (!cover || cover.amount <= 0 || !cover.style || cover.style === 'fade') {
    player?.clear()
    return
  }
  player ??= new TransitionPlayer(layer, editorView(), 5, 'transitionPreview')
  const spec = transitionOf(cover.style, { ...DEFAULT_TRANSITION, color: cover.color })
  if (spec) player.show(spec, cover.amount, 'out')
}

// Scripted checks (scripts/shot.mjs, UI tests): window.__foliageTransitions.try(spec) plays one; `inGame` in the running game.
if (DEV_HOOKS && typeof window !== 'undefined') {
  ;(window as unknown as { __foliageTransitions?: unknown }).__foliageTransitions = {
    try: (input: unknown) => tryTransition(transitionOf(input, DEFAULT_TRANSITION)),
    inGame: (input: unknown) => tryGameTransition(input),
  }
}
