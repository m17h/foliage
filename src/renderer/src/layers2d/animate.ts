/**
 * Moving 2D layers in the editor view. The view is a still picture, except:
 *   - while "Play effects in the view" is on (the Effects engineer's switch,
 *     View menu and Find: one control animates everything), drift, mist,
 *     clouds, light shafts and flickering lights move;
 *   - while a layer's settings are open, that layer's fill and drift move
 *     (so changing its speed or shape shows what it does).
 * Nothing runs otherwise: an idle editor costs nothing.
 */
import { effectsPreview } from '@/effects/preview'
import { sceneStore } from '@/store/scene'
import type { Layer2D } from '@shared/layers2d/format'
import { layersView, onLayersView } from './bridge'
import { useLayersStore } from './store'

const MOVING_FILLS = new Set(['mist', 'clouds', 'shafts'])

/** A layer that changes over time. */
export function layerMoves(layer: Layer2D): boolean {
  return layer.visible && (!!layer.drift[0] || !!layer.drift[1] || (!!layer.fill && MOVING_FILLS.has(layer.fill.kind) && layer.fill.speed !== 0))
}

let raf = 0
let last = 0

/** What moves now: everything (undefined), one layer (its id), or nothing (null). */
function target(): string | undefined | null {
  const view = layersView()
  const doc = sceneStore.getState().doc
  if (!view || !view.look.flat2d.active || !doc?.layers) return null
  if (effectsPreview.getState().all) return undefined
  const editing = useLayersStore.getState().editing
  const layer = editing ? doc.layers.find((l) => l.id === editing) : undefined
  return layer && layerMoves(layer) ? layer.id : null
}

function frame(time: number): void {
  raf = 0
  const what = target()
  const view = layersView()
  if (what === null || !view) {
    last = 0
    return
  }
  const dt = last ? Math.min(0.1, Math.max(0, (time - last) / 1000)) : 0
  last = time
  view.look.flat2d.tick(dt, what)
  view.requestRender()
  raf = requestAnimationFrame(frame)
}

function update(): void {
  if (raf || target() === null) return
  last = 0
  raf = requestAnimationFrame(frame)
}

effectsPreview.subscribe(update)
useLayersStore.subscribe(update)
sceneStore.subscribe(update)
onLayersView(update)
