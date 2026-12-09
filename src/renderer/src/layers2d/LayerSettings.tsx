/**
 * Settings of the active layer, under the Layers list: Depth (far ... near,
 * set by feel), Light, and for fill layers their color and amount. Numbers
 * and the rest (tint, parallax per axis, drift, offset, repeat, the fill's
 * shape) are under More.
 */
import { useEffect, useMemo } from 'react'
import { ColorField, Field, More, NumberField, Select, Slider, Switch } from '@/components/ui'
import { depthLabel, depthToParallax, parallaxToDepth, REPEAT_MODES, type Fill, type Layer2D, type RepeatMode } from '@shared/layers2d/format'
import { updateLayer } from '@shared/layers2d/ops'
import { makeGesture } from '@/panels/inspector/edit'
import { sceneStore } from '@/store/scene'
import { layerGesture, setLayerFields } from './actions'
import { SliderSource } from '@/sliders/MakeSlider'
import { useLayersStore } from './store'
import { depthChanged, LayerDepthFields, LayerDepthMore } from './DepthSettings'

/** What a slider made from a layer control drives (sliders' `layer:<id>` target). */
export const layerAddress = (layer: Layer2D, field: string, label: string, range?: { min: number; max: number; step: number }) => ({
  on: [`layer:${layer.id}`],
  field,
  label: `${layer.name} ${label}`,
  ...range,
})

const REPEAT_LABELS: Record<RepeatMode, string> = { none: 'Off', x: 'Left and right', y: 'Up and down', both: 'Every way' }

function fillGesture<K extends keyof Fill>(id: string, field: K) {
  return makeGesture<Fill[K]>({
    label: () => `Edit layer ${sceneStore.getState().doc?.layers?.find((l) => l.id === id)?.name ?? ''}`.trim(),
    apply: (doc, value) => {
      const layer = doc.layers?.find((l) => l.id === id)
      if (!layer?.fill) return doc
      return updateLayer(doc, id, { fill: { ...layer.fill, [field]: value } })
    },
  })
}

function usePair(id: string, field: 'parallax' | 'drift' | 'offset', axis: 0 | 1) {
  return useMemo(
    () =>
      makeGesture<number>({
        label: () => `Edit layer ${sceneStore.getState().doc?.layers?.find((l) => l.id === id)?.name ?? ''}`.trim(),
        apply: (doc, value) => {
          const layer = (doc.layers ?? []).find((l) => l.id === id) ?? { [field]: field === 'parallax' ? [1, 1] : [0, 0] }
          const pair = [...(layer as Layer2D)[field]] as [number, number]
          pair[axis] = value
          return updateLayer(doc, id, { [field]: pair })
        },
      }),
    [id, field, axis],
  )
}

export function LayerSettings({ layer }: { layer: Layer2D }) {
  const id = layer.id
  // While its settings are open the layer's fill and drift move in the view (layers2d/animate.ts).
  useEffect(() => {
    useLayersStore.getState().setEditing(id)
    return () => {
      if (useLayersStore.getState().editing === id) useLayersStore.getState().setEditing(null)
    }
  }, [id])
  const depth = useMemo(
    () =>
      makeGesture<number>({
        label: () => `Edit layer depth`,
        apply: (doc, value) => {
          const p = depthToParallax(value)
          return updateLayer(doc, id, { parallax: [p, p] })
        },
      }),
    [id],
  )
  const tint = useMemo(() => layerGesture(id, 'tint'), [id])
  const fillColor = useMemo(() => fillGesture(id, 'color'), [id])
  const fillAmount = useMemo(() => fillGesture(id, 'amount'), [id])
  const px = usePair(id, 'parallax', 0)
  const py = usePair(id, 'parallax', 1)
  const dx = usePair(id, 'drift', 0)
  const dy = usePair(id, 'drift', 1)
  const ox = usePair(id, 'offset', 0)
  const oy = usePair(id, 'offset', 1)
  const fill = layer.fill
  const changed =
    layer.tint.toLowerCase() !== '#ffffff' || layer.drift[0] !== 0 || layer.drift[1] !== 0 || layer.offset[0] !== 0 || layer.offset[1] !== 0 || layer.repeat !== 'none' || layer.parallax[0] !== layer.parallax[1] || depthChanged(layer)
  const screenFill = fill && (fill.kind === 'color' || fill.kind === 'gradient' || fill.kind === 'vignette')

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-line px-3 pt-2.5 pb-2 [--field-label-width:64px]" data-testid="layer-settings">
      <div className="truncate text-xs font-medium text-fg-muted">{layer.name}</div>
      {!screenFill ? (
        <Field label="Depth" hint="How far away it is: far layers move slower as the camera moves, near ones faster">
          <div className="flex min-w-0 flex-1 flex-col">
            <Slider
              value={parallaxToDepth(layer.parallax[0])}
              min={-1}
              max={1}
              step={0.01}
              aria-label="Depth"
              onChangeStart={depth.begin}
              onChange={depth.live}
              onChangeEnd={depth.end}
              onCommit={depth.commit}
            />
            <div className="mt-0.5 flex justify-between text-[11px] leading-3 text-fg-subtle">
              <span>Far</span>
              <span className="text-fg-muted">{depthLabel(layer.parallax[0])}</span>
              <span>Near</span>
            </div>
          </div>
        </Field>
      ) : null}
      <Field label="Light" hint="Lights and the scene's fill light shade this layer; off shows it as drawn">
        <Switch checked={layer.light} onCheckedChange={(on) => setLayerFields(id, { light: on }, on ? `Light layer ${layer.name}` : `Unlight layer ${layer.name}`)} aria-label="Light falls on this layer" />
      </Field>
      {/* Painted depth: haze and blur (./DepthSettings.tsx). */}
      <LayerDepthFields layer={layer} />
      {fill ? (
        <>
          {fill.kind === 'gradient' ? (
            <Field label="Colors" hint="Top to bottom">
              <GradientStops id={id} fill={fill} />
            </Field>
          ) : (
            <Field label="Color">
              <SliderSource address={layerAddress(layer, 'fill.color', 'color')} color>
                <ColorField value={fill.color} aria-label="Fill color" className="flex-1" onChangeStart={fillColor.begin} onChange={fillColor.live} onChangeEnd={fillColor.end} onCommit={fillColor.commit} />
              </SliderSource>
            </Field>
          )}
          {fill.kind !== 'color' && fill.kind !== 'gradient' ? (
            <Field label="Amount">
              <SliderSource address={layerAddress(layer, 'fill.amount', 'amount', { min: 0, max: 1, step: 0.01 })}>
                <Slider value={fill.amount} min={0} max={1} step={0.01} aria-label="Fill amount" className="flex-1" onChangeStart={fillAmount.begin} onChange={fillAmount.live} onChangeEnd={fillAmount.end} onCommit={fillAmount.commit} />
              </SliderSource>
            </Field>
          ) : null}
        </>
      ) : null}
      <More id="layers2d.layer" changed={changed}>
        <Field label="Tint" hint="A color multiplied over the whole layer">
          <SliderSource address={layerAddress(layer, 'tint', 'tint')} color>
            <ColorField value={layer.tint} aria-label="Layer tint" className="flex-1" onChangeStart={tint.begin} onChange={tint.live} onChangeEnd={tint.end} onCommit={tint.commit} />
          </SliderSource>
        </Field>
        <Field label="Parallax" hint="How much it moves with the camera: 1 like the world, 0 fixed to the screen">
          <div className="flex flex-1 gap-1">
            <NumberField value={layer.parallax[0]} step={0.05} min={0} max={4} precision={3} label="X" aria-label="Parallax X" className="min-w-0 flex-1" onScrubStart={px.begin} onChange={px.live} onScrubEnd={px.end} onCommit={px.commit} />
            <NumberField value={layer.parallax[1]} step={0.05} min={0} max={4} precision={3} label="Y" aria-label="Parallax Y" className="min-w-0 flex-1" onScrubStart={py.begin} onChange={py.live} onScrubEnd={py.end} onCommit={py.commit} />
          </div>
        </Field>
        <Field label="Drift" hint="Moves on its own while the game plays (world units per second)">
          <div className="flex flex-1 gap-1">
            <NumberField value={layer.drift[0]} step={0.05} precision={3} label="X" aria-label="Drift X" className="min-w-0 flex-1" onScrubStart={dx.begin} onChange={dx.live} onScrubEnd={dx.end} onCommit={dx.commit} />
            <NumberField value={layer.drift[1]} step={0.05} precision={3} label="Y" aria-label="Drift Y" className="min-w-0 flex-1" onScrubStart={dy.begin} onChange={dy.live} onScrubEnd={dy.end} onCommit={dy.commit} />
          </div>
        </Field>
        <Field label="Offset" hint="Shifts the whole layer (world units)">
          <div className="flex flex-1 gap-1">
            <NumberField value={layer.offset[0]} step={0.1} precision={3} label="X" aria-label="Offset X" className="min-w-0 flex-1" onScrubStart={ox.begin} onChange={ox.live} onScrubEnd={ox.end} onCommit={ox.commit} />
            <NumberField value={layer.offset[1]} step={0.1} precision={3} label="Y" aria-label="Offset Y" className="min-w-0 flex-1" onScrubStart={oy.begin} onChange={oy.live} onScrubEnd={oy.end} onCommit={oy.commit} />
          </div>
        </Field>
        <Field label="Repeat" hint="Repeats the layer's contents forever (backgrounds)">
          <Select
            value={layer.repeat}
            onValueChange={(value) => setLayerFields(id, { repeat: value as RepeatMode })}
            options={REPEAT_MODES.map((m) => ({ value: m, label: REPEAT_LABELS[m] }))}
            aria-label="Repeat"
            className="flex-1"
          />
        </Field>
        {fill ? <FillMore id={id} fill={fill} /> : null}
        <LayerDepthMore layer={layer} />
      </More>
    </div>
  )
}

function stopGesture(id: string, index: number) {
  return makeGesture<string>({
    label: () => 'Edit gradient',
    apply: (doc, value) => {
      const layer = doc.layers?.find((l) => l.id === id)
      if (!layer?.fill) return doc
      const colors = [...(layer.fill.colors ?? [layer.fill.color, layer.fill.color])]
      colors[index] = value
      return updateLayer(doc, id, { fill: { ...layer.fill, colors } })
    },
  })
}

function GradientStops({ id, fill }: { id: string; fill: Fill }) {
  const colors = fill.colors ?? [fill.color, fill.color]
  const gestures = useMemo(() => [0, 1, 2, 3, 4].map((i) => stopGesture(id, i)), [id])
  return (
    <div className="flex flex-1 gap-1">
      {colors.map((c, i) => (
        <ColorField
          key={i}
          value={c}
          aria-label={`Gradient color ${i + 1}`}
          className="min-w-0 flex-1"
          onChangeStart={gestures[i]!.begin}
          onChange={gestures[i]!.live}
          onChangeEnd={gestures[i]!.end}
          onCommit={gestures[i]!.commit}
        />
      ))}
    </div>
  )
}

function FillMore({ id, fill }: { id: string; fill: Fill }) {
  const angle = useMemo(() => fillGesture(id, 'angle'), [id])
  const scale = useMemo(() => fillGesture(id, 'scale'), [id])
  const height = useMemo(() => fillGesture(id, 'height'), [id])
  const thickness = useMemo(() => fillGesture(id, 'thickness'), [id])
  const speed = useMemo(() => fillGesture(id, 'speed'), [id])
  const softness = useMemo(() => fillGesture(id, 'softness'), [id])
  const world = fill.kind === 'mist' || fill.kind === 'clouds' || fill.kind === 'shafts'
  return (
    <>
      {fill.kind === 'gradient' || fill.kind === 'shafts' ? (
        <Field label="Angle">
          <NumberField value={fill.angle} step={1} min={-180} max={180} precision={1} unit="°" aria-label="Fill angle" className="flex-1" onScrubStart={angle.begin} onChange={angle.live} onScrubEnd={angle.end} onCommit={angle.commit} />
        </Field>
      ) : null}
      {world ? (
        <>
          <Field label="Size" hint="Size of the puffs or beams, world units">
            <NumberField value={fill.scale} step={0.5} min={0.1} max={1000} precision={2} aria-label="Fill size" className="flex-1" onScrubStart={scale.begin} onChange={scale.live} onScrubEnd={scale.end} onCommit={scale.commit} />
          </Field>
          <Field label="Height" hint="World height of the band's middle">
            <NumberField value={fill.height} step={0.5} precision={2} aria-label="Fill height" className="flex-1" onScrubStart={height.begin} onChange={height.live} onScrubEnd={height.end} onCommit={height.commit} />
          </Field>
          <Field label="Thickness" hint="How tall the band is (0 = everywhere)">
            <NumberField value={fill.thickness} step={0.5} min={0} precision={2} aria-label="Fill thickness" className="flex-1" onScrubStart={thickness.begin} onChange={thickness.live} onScrubEnd={thickness.end} onCommit={thickness.commit} />
          </Field>
          <Field label="Churn" hint="How fast it changes while the game plays">
            <Slider value={fill.speed} min={0} max={4} step={0.05} aria-label="Fill speed" className="flex-1" onChangeStart={speed.begin} onChange={speed.live} onChangeEnd={speed.end} onCommit={speed.commit} />
          </Field>
        </>
      ) : null}
      {fill.kind !== 'color' && fill.kind !== 'gradient' ? (
        <Field label="Softness">
          <Slider value={fill.softness} min={0} max={1} step={0.01} aria-label="Fill softness" className="flex-1" onChangeStart={softness.begin} onChange={softness.live} onChangeEnd={softness.end} onCommit={softness.commit} />
        </Field>
      ) : null}
      {fill.kind !== 'color' ? (
        <Field label="Pixels" hint="Draw it in the scene's art pixels">
          <Switch checked={fill.pixelate} onCheckedChange={(on) => setLayerFields(id, { fill: { ...fill, pixelate: on } })} aria-label="Draw in art pixels" />
        </Field>
      ) : null}
      {world ? (
        <Field label="Pattern" hint="Another random pattern">
          <NumberField value={fill.seed} step={1} min={0} max={100000} precision={0} aria-label="Fill pattern" className="flex-1" onCommit={(v) => setLayerFields(id, { fill: { ...fill, seed: Math.round(v) } })} />
        </Field>
      ) : null}
    </>
  )
}
