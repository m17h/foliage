/**
 * Painted depth in the Layers panel (shared/layers2d/depth.ts):
 *   - the active layer's Haze (how much it fades into the air, and the air's
 *     color once there is some) and Blur, under its other settings;
 *   - "Add depth", a button in the panel's header: haze and blur for every
 *     layer from its parallax in one go, shown live while you choose, one
 *     undo step when you press Add depth (closing without it changes
 *     nothing). The values it writes stay editable per layer.
 * Pixel-art scenes keep layers crisp: their Blur is under More, behind
 * "Blur pixel art", and Add depth adds haze only.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Mountain } from 'lucide-react'
import { Button, ColorField, Field, IconButton, Popover, PopoverContent, PopoverTrigger, Select, Slider, Switch, Tooltip, toast } from '@/components/ui'
import {
  addDepth,
  blurSliderMax,
  defaultDepthOptions,
  isPixelArtScene,
  removeDepth,
  sceneViewHeight,
  suggestedHazeColor,
  takesDepth,
  type DepthOptions,
  type Haze,
} from '@shared/layers2d/depth'
import { depthLabel, type Layer2D } from '@shared/layers2d/format'
import { sceneLayers, updateLayer } from '@shared/layers2d/ops'
import type { SceneDoc } from '@shared/scene'
import { makeGesture } from '@/panels/inspector/edit'
import { sceneStore, useSceneStore } from '@/store/scene'
import { SliderSource } from '@/sliders/MakeSlider'

type DepthPatch = { blur?: number | undefined; blurPixelArt?: boolean | undefined; haze?: Haze | undefined }

/** Sets a layer's depth fields; an undefined field is taken off the layer (as if never set). */
export function setLayerDepth(doc: SceneDoc, id: string, patch: DepthPatch): SceneDoc {
  const next = updateLayer(doc, id, patch)
  return {
    ...next,
    layers: next.layers.map((l) => {
      if (l.id !== id) return l
      const clean = { ...l }
      for (const key of ['blur', 'blurPixelArt', 'haze'] as const) if (clean[key] === undefined) delete clean[key]
      return clean
    }),
  }
}

const nameOf = (id: string) => sceneLayers(sceneStore.getState().doc).find((l) => l.id === id)?.name ?? ''

function depthGesture<V>(id: string, patch: (layer: Layer2D | undefined, doc: SceneDoc, value: V) => DepthPatch) {
  return makeGesture<V>({
    label: () => `Edit layer ${nameOf(id)}`.trim(),
    apply: (doc, value) => setLayerDepth(doc, id, patch(sceneLayers(doc).find((l) => l.id === id), doc, value)),
  })
}

/** What a slider made from a depth control drives (sliders' `layer:<id>` target). */
const address = (layer: Layer2D, field: string, label: string, range?: { min: number; max: number; step: number }) => ({
  on: [`layer:${layer.id}`],
  field,
  label: `${layer.name} ${label}`,
  ...range,
})

/** The scene's facts depth controls need: pixel art, and the blur slider's range (a share of the view). */
function useDepthScene() {
  const pixelArt = useSceneStore((s) => (s.doc ? isPixelArtScene(s.doc) : false))
  const blurMax = useSceneStore((s) => blurSliderMax(s.doc ? sceneViewHeight(s.doc) : 10))
  return { pixelArt, blurMax }
}

function BlurSlider({ layer, max }: { layer: Layer2D; max: number }) {
  const blur = useMemo(() => depthGesture<number>(layer.id, (_l, _d, v) => ({ blur: v > 0 ? v : undefined })), [layer.id])
  const step = max / 200
  return (
    <SliderSource address={address(layer, 'blur', 'blur', { min: 0, max, step })}>
      <Slider
        value={Math.min(max, layer.blur ?? 0)}
        min={0}
        max={max}
        step={step}
        withInput
        precision={max < 1 ? 3 : 2}
        inputClassName="w-14"
        aria-label="Layer blur"
        className="flex-1"
        onChangeStart={blur.begin}
        onChange={blur.live}
        onChangeEnd={blur.end}
        onCommit={blur.commit}
        onReset={() => blur.commit(0)}
      />
    </SliderSource>
  )
}

/** Haze and Blur of a layer, shown with its first settings (not for generated fills: they have their own softness). */
export function LayerDepthFields({ layer }: { layer: Layer2D }) {
  const { pixelArt, blurMax } = useDepthScene()
  const amount = useMemo(
    () =>
      depthGesture<number>(layer.id, (l, doc, v) => ({
        haze: v > 0 ? { color: l?.haze?.color ?? suggestedHazeColor(doc), amount: v } : undefined,
      })),
    [layer.id],
  )
  const color = useMemo(() => depthGesture<string>(layer.id, (l, _d, v) => ({ haze: { color: v, amount: l?.haze?.amount ?? 0.4 } })), [layer.id])
  if (layer.fill) return null
  const haze = layer.haze
  return (
    <>
      <Field label="Haze" hint="Fades the layer into the air's color, like hills far away">
        <SliderSource address={address(layer, 'haze.amount', 'haze', { min: 0, max: 1, step: 0.01 })}>
          <Slider
            value={haze?.amount ?? 0}
            min={0}
            max={1}
            step={0.01}
            aria-label="Layer haze"
            className="flex-1"
            onChangeStart={amount.begin}
            onChange={amount.live}
            onChangeEnd={amount.end}
            onCommit={amount.commit}
            onReset={() => amount.commit(0)}
          />
        </SliderSource>
      </Field>
      {haze && haze.amount > 0 ? (
        <Field label="Color" hint="The color far layers fade into (usually the sky near the horizon)">
          <SliderSource address={address(layer, 'haze.color', 'air color')} color>
            <ColorField value={haze.color} aria-label="Haze color" className="flex-1" onChangeStart={color.begin} onChange={color.live} onChangeEnd={color.end} onCommit={color.commit} />
          </SliderSource>
        </Field>
      ) : null}
      {!pixelArt ? (
        <Field label="Blur" hint="Softens the layer, like something out of focus (world units)">
          <BlurSlider layer={layer} max={blurMax} />
        </Field>
      ) : null}
    </>
  )
}

/** Under the layer's More in pixel-art scenes: blur, only when asked for (pixel art stays crisp). */
export function LayerDepthMore({ layer }: { layer: Layer2D }) {
  const { pixelArt, blurMax } = useDepthScene()
  if (!pixelArt || layer.fill) return null
  const on = layer.blurPixelArt === true
  return (
    <>
      <Field label="Blur" hint="Pixel art stays crisp. Turn this on to soften this layer anyway.">
        <Switch
          checked={on}
          aria-label="Blur this pixel art layer"
          label="Soften pixel art"
          onCheckedChange={(next) =>
            sceneStore.getState().commit(next ? `Soften layer ${layer.name}` : `Sharpen layer ${layer.name}`, (doc) =>
              setLayerDepth(doc, layer.id, { blurPixelArt: next ? true : undefined, blur: next ? (layer.blur ?? blurMax / 20) : layer.blur }),
            )
          }
        />
      </Field>
      {on ? (
        <Field label="Amount">
          <BlurSlider layer={layer} max={blurMax} />
        </Field>
      ) : null}
    </>
  )
}

/** Whether the layer's More holds changed depth settings (its dot). */
export const depthChanged = (layer: Layer2D) => layer.blurPixelArt === true

// --- Add depth ------------------------------------------------------------------------

/** The header button and its popover: depth for every layer at once, previewed live. */
export function AddDepthButton() {
  const [open, setOpen] = useState(false)
  const layered = useSceneStore((s) => !!s.doc?.layers && s.doc.mode === '2d')
  const canTake = useSceneStore((s) => sceneLayers(s.doc).some(takesDepth))
  if (!layered || !canTake) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="Add depth: far layers fade into the air and soften">
        <PopoverTrigger asChild>
          <IconButton label="Add depth" icon={Mountain} tooltip={false} pressed={open} data-testid="layers-add-depth" />
        </PopoverTrigger>
      </Tooltip>
      {/* Beside the Layers panel, so its list stays in view while the preview changes it. */}
      <PopoverContent side="right" align="start" sideOffset={14} className="w-72" data-testid="add-depth" onClick={(event) => event.stopPropagation()}>
        {open ? <AddDepth onDone={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

function AddDepth({ onDone }: { onDone(): void }) {
  const doc = useSceneStore((s) => s.doc)
  const pixelArt = doc ? isPixelArtScene(doc) : false
  // Chosen once, from the scene as it was when opened (the preview changes the scene).
  const [options, setOptions] = useState<DepthOptions>(() => {
    const base = sceneStore.getState().doc
    const start = base ? defaultDepthOptions(base) : { haze: 0.5, blur: 0.5, color: '#a9bcd6', focus: 1 }
    const world = sceneLayers(base).find((l) => l.id === 'world')
    return world ? { ...start, focus: world.parallax[0] } : start
  })
  const layers = useMemo(() => sceneLayers(doc).filter((l) => takesDepth(l) || l.id === 'world'), [doc])
  // Depth the scene had before this preview (Remove depth takes it off).
  const any = useSceneStore((s) => sceneLayers(s.gestureBase ?? s.doc).some((l) => l.blur !== undefined || l.haze !== undefined))
  const applied = useRef(false)

  // A live preview while choosing: one gesture, kept only by "Add depth".
  useEffect(() => {
    const store = sceneStore.getState()
    store.beginGesture()
    return () => {
      if (!applied.current) sceneStore.getState().cancelGesture()
    }
  }, [])
  useEffect(() => {
    sceneStore.getState().updateGesture((d) => addDepth(d, options).doc)
  }, [options])

  const apply = () => {
    const store = sceneStore.getState()
    const changed = store.gestureBase ? addDepth(store.gestureBase, options).changed : 0
    applied.current = true
    if (store.gestureBase) store.endGesture('Add depth')
    else store.commit('Add depth', (d) => addDepth(d, options).doc)
    if (!changed) toast.info('Depth is already like this.')
    onDone()
  }
  const remove = () => {
    applied.current = true
    sceneStore.getState().cancelGesture()
    sceneStore.getState().commit('Remove depth', (d) => removeDepth(d).doc)
    onDone()
  }
  const set = (patch: Partial<DepthOptions>) => setOptions((o) => ({ ...o, ...patch }))
  const focusOptions = layers.map((l) => {
    const where = depthLabel(l.parallax[0])
    return { value: l.id, label: where === 'With the world' ? l.name : `${l.name} (${where.toLowerCase()})` }
  })
  const focusValue = layers.find((l) => l.id === 'world' && l.parallax[0] === options.focus)?.id ?? layers.find((l) => l.parallax[0] === options.focus)?.id ?? ''

  return (
    <div className="flex flex-col gap-1.5 [--field-label-width:64px]">
      <div className="text-sm font-medium text-fg">Add depth</div>
      <p className="mb-1 text-xs leading-4 text-fg-subtle">
        {pixelArt
          ? 'Far layers fade into the air, by how far each one is. Pixel art stays crisp (no blur).'
          : 'Far layers fade into the air and soften, near ones go out of focus, by how far each one is.'}
      </p>
      <Field label="Haze">
        <Slider value={options.haze} min={0} max={1} step={0.01} aria-label="Depth haze" className="flex-1" onChange={(v) => set({ haze: v })} />
      </Field>
      <Field label="Color" hint="The color far layers fade into (usually the sky near the horizon)">
        <ColorField value={options.color} aria-label="Haze color" className="flex-1" onChange={(v) => set({ color: v })} />
      </Field>
      {!pixelArt ? (
        <Field label="Blur">
          <Slider value={options.blur} min={0} max={1} step={0.01} aria-label="Depth blur" className="flex-1" onChange={(v) => set({ blur: v })} />
        </Field>
      ) : null}
      {focusOptions.length > 1 ? (
        <Field label="Sharp" hint="The layer that stays sharp and clear; depth grows with distance from it">
          <Select value={focusValue} onValueChange={(id) => set({ focus: layers.find((l) => l.id === id)?.parallax[0] ?? 1 })} options={focusOptions} aria-label="Sharp layer" className="min-w-0 flex-1" />
        </Field>
      ) : null}
      <div className="mt-1.5 flex items-center gap-2">
        {any ? (
          <Button variant="ghost" size="sm" onClick={remove}>
            Remove depth
          </Button>
        ) : null}
        <div className="flex-1" />
        <Button variant="primary" size="sm" onClick={apply} data-testid="add-depth-apply">
          Add depth
        </Button>
      </div>
    </div>
  )
}
