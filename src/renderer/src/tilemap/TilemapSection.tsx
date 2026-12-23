/**
 * The inspector's Tilemap section: the painter lives in the viewport; here
 * is what the map is (size, look, layers and what they hold) and, under
 * More, collision, the marked places and dressing them with the 2D kit.
 */
import { useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import { Brush, Grid3x3, Minus, Play, Plus, Shirt, Square } from 'lucide-react'
import { effectsPreview } from '@/effects/preview'
import { updateEntity } from '@shared/scene-ops'
import { liquidFrontOf, type TilemapComponent } from '@shared/tilemap/format'
import { tileLightOf, tileLightReachOf } from '@shared/tilemap/lights'
import { TilemapShadowFields } from '@/layers2d/ShadowFields'
import { Button, Checkbox, Field, IconButton, More, NumberField, Section, Select, toast } from '@/components/ui'
import { PaletteRow } from '@/palette/PaletteRow'
import { sceneStore, useSceneStore } from '@/store/scene'
import { useEditorStore } from '@/store/editor'
import { DEFAULT_TILE_SWAY } from '@shared/tilemap/sway'
import { dressPlaces, resizeTilemapEdges, setTilemapLayerVisible, setTilemapLiquidFront, setTilemapSway, setTilemapTileLight, setTilemapTileLightReach, type MapEdges } from './actions'
import { DiagonalFields } from './DiagonalFields'
import { tileTools, useTileTools } from './painter'
import { useTilemapStore } from './store'
import { TilemapCyclesField } from './TilemapCyclesField'

export function TilemapSection({ id }: { id: string }) {
  const component = useSceneStore((s) => s.doc?.entities.find((e) => e.id === id)?.components.tilemap as TilemapComponent | undefined)
  useTilemapStore((s) => s.version)
  const map = useTilemapStore((s) => (component?.file ? s.maps[component.file] : undefined))
  const error = useTilemapStore((s) => (component?.file ? s.errors[component.file] : undefined))
  const painting = useTileTools((s) => s.mapId === id && !!s.tool)
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const [dressing, setDressing] = useState(false)
  const previewing = effectsPreview((s) => s.all)
  if (!component) return null
  const places = map?.doc.places ?? []
  const counts = new Map<string, number>()
  for (const p of places) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1)
  return (
    <Section title="Tilemap" icon={Grid3x3} storageKey="inspector.tilemap" help={<HelpButton topic="world.tile-painter" />}>
      <div className="flex flex-col gap-2 px-3 py-2">
        {error ? <p className="text-xs text-danger">{error}</p> : null}
        {!map && !error ? <p className="text-xs text-fg-subtle">Loading {component.file}…</p> : null}
        {map ? (
          <p className="text-xs text-fg-muted" data-testid="tilemap-facts">
            {map.doc.size[0]} x {map.doc.size[1]} tiles, {map.doc.look === 'rich' ? 'rich (32 px)' : 'classic (16 px)'} look, {map.doc.view === 'top' ? 'seen from above' : 'side view'}.
          </p>
        ) : null}
        <Button
          size="sm"
          variant={painting ? 'secondary' : 'primary'}
          icon={Brush}
          fullWidth
          data-testid="tilemap-paint"
          disabled={!map}
          onClick={() => {
            if (!flat) useEditorStore.getState().setViewMode('2d')
            tileTools.getState().setTool(id, painting ? null : 'paint')
          }}
        >
          {painting ? 'Stop painting' : 'Paint tiles'}
        </Button>
        {map ? <PaletteRow /> : null}
        {map ? (
          <div className="flex flex-col gap-1">
            {map.doc.layers.map((l, i) => (
              <Checkbox
                key={l.id}
                checked={l.visible}
                label={`${l.name}${l.slot === 'above' ? ' (above characters)' : ''}`}
                onCheckedChange={(v) => setTilemapLayerVisible(map.path, i, v === true)}
              />
            ))}
          </div>
        ) : null}
        {map ? (
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <Checkbox
                checked={!!map.doc.sway}
                label="Plants sway in the wind"
                data-testid="tilemap-sway"
                title="Grass, flowers, bushes and trees lean with the scene's wind and bend when something walks through them; vines swing. Moves in Play, and here while effects play (▶)"
                onCheckedChange={(v) => setTilemapSway(map.path, v === true ? {} : null)}
              />
            </div>
            <IconButton
              label={previewing ? 'Stop effects in the view' : 'Play effects in the view (sway, weather, effects)'}
              icon={previewing ? Square : Play}
              onClick={() => effectsPreview.getState().toggle()}
              data-testid="tilemap-sway-preview"
            />
          </div>
        ) : null}
        <More id="inspector.tilemap" count={(map?.doc.view === 'side' ? 7 : 6) + (map?.doc.sway ? 2 : 0)} changed={!!map?.doc.cycles?.length}>
          {map ? <SizeRow file={map.path} size={map.doc.size} /> : null}
          {map?.doc.view === 'side' ? (
            <Field label="Water tint" hint="Side view: how much water and lava show over a hero, enemy or coin in them (0%: drawn only behind them)">
              <NumberField
                aria-label="Water tint"
                data-testid="tilemap-liquid-front"
                value={Math.round(liquidFrontOf(map.doc) * 100)}
                min={0}
                max={100}
                step={5}
                precision={0}
                unit="%"
                onChange={(v) => setTilemapLiquidFront(map.path, v / 100)}
                className="w-20"
              />
            </Field>
          ) : null}
          {map ? (
            <Field label="Tile light" hint="How brightly torch and lava tiles light what is around them when the scene uses 2D light (0%: no light)">
              <NumberField
                aria-label="Tile light"
                data-testid="tilemap-tile-light"
                value={Math.round(tileLightOf(map.doc) * 100)}
                min={0}
                max={300}
                step={10}
                precision={0}
                unit="%"
                onChange={(v) => setTilemapTileLight(map.path, v / 100)}
                className="w-20"
              />
            </Field>
          ) : null}
          {map ? (
            <Field label="Light reach" hint="How far torch and lava tiles light (100%: about 5 tiles). Farther light throws longer shadows">
              <NumberField
                aria-label="Tile light reach"
                data-testid="tilemap-tile-light-reach"
                value={Math.round(tileLightReachOf(map.doc) * 100)}
                min={50}
                max={300}
                step={10}
                precision={0}
                unit="%"
                disabled={tileLightOf(map.doc) === 0}
                onChange={(v) => setTilemapTileLightReach(map.path, v / 100)}
                className="w-20"
              />
            </Field>
          ) : null}
          {/* Color cycling: water and lava flowing without extra frames (TilemapCyclesField). */}
          {map ? <TilemapCyclesField file={map.path} doc={map.doc} fixed={[]} /> : null}
          {map?.doc.sway ? (
            <>
              <Field label="Plant sway" hint="How far plants move with the wind (100%: as made)">
                <NumberField
                  aria-label="Plant sway"
                  data-testid="tilemap-sway-amount"
                  value={Math.round((map.doc.sway.amount ?? DEFAULT_TILE_SWAY.amount) * 100)}
                  min={0}
                  max={200}
                  step={10}
                  precision={0}
                  unit="%"
                  onChange={(v) => setTilemapSway(map.path, { amount: v / 100 })}
                  className="w-20"
                />
              </Field>
              <Field label="Plant touch" hint="How much characters walking through push plants aside (0%: not at all)">
                <NumberField
                  aria-label="Plant touch"
                  data-testid="tilemap-sway-touch"
                  value={Math.round((map.doc.sway.touch ?? DEFAULT_TILE_SWAY.touch) * 100)}
                  min={0}
                  max={100}
                  step={10}
                  precision={0}
                  unit="%"
                  onChange={(v) => setTilemapSway(map.path, { touch: v / 100 })}
                  className="w-20"
                />
              </Field>
            </>
          ) : null}
          {map ? <DiagonalFields file={map.path} doc={map.doc} /> : null}
          {map ? <TilemapShadowFields file={map.path} doc={map.doc} /> : null}
          <Checkbox
            checked={component.collider !== false}
            label="Tiles collide"
            onCheckedChange={(v) => sceneStore.getState().commit(v ? 'Tiles collide' : 'Tiles do not collide', (d) => updateEntity(d, id, { components: { tilemap: { ...component, collider: v === true } } }))}
          />
          {places.length ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-fg-subtle">
                Marked places: {[...counts].map(([k, n]) => `${n} ${k}`).join(', ')}.
              </p>
              <Button
                size="sm"
                variant="secondary"
                icon={Shirt}
                loading={dressing}
                data-testid="tilemap-dress"
                onClick={async () => {
                  setDressing(true)
                  try {
                    const placed = (await dressPlaces(id, {})).placed
                    toast(placed.length ? `Placed ${placed.length} things` : 'Nothing to place yet', { description: placed.length ? 'Houses, props and trees on the marked places. Undo takes them away.' : 'The 2D kit has nothing for these places yet.' })
                  } finally {
                    setDressing(false)
                  }
                }}
              >
                Dress the marked places
              </Button>
            </div>
          ) : null}
          <p className="text-xs text-fg-subtle">File: {component.file}</p>
        </More>
      </div>
    </Section>
  )
}

const SIDES: { value: keyof MapEdges | 'all'; label: string }[] = [
  { value: 'right', label: 'Right' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'left', label: 'Left' },
  { value: 'top', label: 'Top' },
  { value: 'all', label: 'All sides' },
]

/** Size: add or take away tiles on any side (what is painted stays where it is; new space gets the map's main ground). */
function SizeRow({ file, size }: { file: string; size: [number, number] }) {
  const [side, setSide] = useState<keyof MapEdges | 'all'>('right')
  const [n, setN] = useState(8)
  const change = (sign: 1 | -1) => {
    const k = sign * Math.max(1, Math.round(n))
    const edges: MapEdges = side === 'all' ? { left: k, right: k, top: k, bottom: k } : { [side]: k }
    void resizeTilemapEdges(file, edges).then((r) => {
      if (r) toast(`The map is ${r.size[0]} x ${r.size[1]} tiles`, { description: sign > 0 ? 'The new space has the main ground of the map. Undo takes it back.' : 'What was past the new edge is gone. Undo brings it back.' })
    })
  }
  const cannotShrink = side === 'left' || side === 'right' ? size[0] - n < 4 : side === 'top' || side === 'bottom' ? size[1] - n < 4 : size[0] - 2 * n < 4 || size[1] - 2 * n < 4
  const sideName = side === 'all' ? 'every side' : `the ${side}`
  return (
    <Field label="Size" alignTop>
      <div className="flex min-w-0 flex-1 flex-col gap-1" data-testid="tilemap-size">
        <span className="pt-1 text-xs text-fg-muted">
          {size[0]} x {size[1]} tiles
        </span>
        <div className="flex min-w-0 items-center gap-1">
          <Select size="sm" aria-label="Which side" value={side} onValueChange={(v) => setSide(v as keyof MapEdges | 'all')} options={SIDES} className="min-w-0 flex-1" />
          <NumberField aria-label="Tiles" value={n} min={1} max={1024} step={1} precision={0} unit=" tiles" onChange={(v) => setN(Math.round(v))} className="w-20 shrink-0" />
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <Button size="sm" variant="secondary" icon={Plus} title={`Add ${n} tiles on ${sideName}`} data-testid="tilemap-grow" onClick={() => change(1)}>
            Grow
          </Button>
          <Button size="sm" variant="ghost" icon={Minus} title={`Take ${n} tiles off ${sideName}`} data-testid="tilemap-shrink" disabled={cannotShrink} onClick={() => change(-1)}>
            Shrink
          </Button>
        </div>
      </div>
    </Field>
  )
}
