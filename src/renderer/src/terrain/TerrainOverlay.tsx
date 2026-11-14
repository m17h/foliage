/**
 * Terrain tools inside the 3D viewport, shown only while a terrain is
 * selected (nothing appears for scenes without terrain):
 *
 *   - a slim rail on the left: Sculpt / Paint / Scatter, then that mode's
 *     few brushes (sculpt), layers (paint) or things to plant (scatter)
 *   - a small bar on top: Size and Strength, and "More" with the rest
 *     (softness, stamp shapes, heights, edges, density, slope limit, pen)
 *
 * Keys: [ and ] change the size, Shift+[ and Shift+] the strength, Shift
 * while painting inverts, Esc puts the brushes away.
 */
import { useEffect, type ReactNode } from 'react'
import {
  ChevronsUp,
  Droplets,
  Ellipsis,
  Eraser,
  Flower2,
  Minus,
  Mountain,
  Paintbrush,
  Ruler,
  Shrub,
  Sparkles,
  Sprout,
  Stamp,
  TreePine,
  Trees,
  TrendingUp,
  WandSparkles,
  Waves,
  Gem,
  type LucideIcon,
} from 'lucide-react'
import type { SculptTool, StampShape } from '@shared/terrain/brush'
import { STAMP_SHAPES } from '@shared/terrain/brush'
import type { ScatterType } from '@shared/terrain/format'
import { layerSwatch } from '@runtime/terrain/layer-materials'
import {
  Button,
  Checkbox,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Slider,
  Tooltip,
  floatingSurface,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { useEditorStore } from '@/store/editor'
import { autoPaint, autoScatter } from './actions'
import { currentBrush } from './brush-controller'
import { useTerrainStore } from './store'
import { MAX_RADIUS, MIN_RADIUS, railItems, stepRadius, useTerrainTools, terrainTools, type TerrainMode } from './tools'

/** Things to scatter shown on the rail (the rest are one click away, under "…"). */
const RAIL_SCATTER = 4
/** Paint layers shown on the rail when there are more than six. */
const RAIL_LAYERS = 5

const MODES: { mode: TerrainMode; icon: LucideIcon; label: string; tip: string }[] = [
  { mode: 'sculpt', icon: Mountain, label: 'Sculpt', tip: 'Shape the ground: drag to raise hills, Shift to dig' },
  { mode: 'paint', icon: Paintbrush, label: 'Paint', tip: 'Paint the ground with grass, rock, sand…' },
  { mode: 'scatter', icon: Trees, label: 'Scatter', tip: 'Plant trees, rocks and grass by painting' },
]

const MAIN_SCULPT: { tool: SculptTool; icon: LucideIcon; label: string }[] = [
  { tool: 'raise', icon: ChevronsUp, label: 'Raise (Shift lowers)' },
  { tool: 'smooth', icon: Waves, label: 'Smooth (Shift sharpens)' },
  { tool: 'flatten', icon: Minus, label: 'Flatten to the height where you start' },
]

const MORE_SCULPT: { tool: SculptTool; icon: LucideIcon; label: string; hint: string }[] = [
  { tool: 'stamp', icon: Stamp, label: 'Stamp', hint: 'A mountain, crater, plateau… per click' },
  { tool: 'ramp', icon: TrendingUp, label: 'Ramp', hint: 'Drag from one height to another' },
  { tool: 'set', icon: Ruler, label: 'Set height', hint: 'Bring the ground to an exact height' },
  { tool: 'noise', icon: Sparkles, label: 'Roughen', hint: 'Add natural bumps' },
  { tool: 'erode', icon: Droplets, label: 'Erode', hint: 'Rain and gravity weather the ground' },
]

const STAMP_LABELS: Record<StampShape, string> = { mountain: 'Mountain', hill: 'Hill', crater: 'Crater', plateau: 'Plateau', valley: 'Valley', ridge: 'Ridge' }

function scatterIcon(type: ScatterType): LucideIcon {
  if (type.kind === 'cover') return type.source.includes('flower') ? Flower2 : Sprout
  if (['pine', 'fir'].includes(type.source)) return TreePine
  if (['oak', 'birch'].includes(type.source)) return Trees
  if (['bush', 'reeds'].includes(type.source)) return Shrub
  if (['rock', 'boulder'].includes(type.source)) return Gem
  return Sprout
}

const layerColor = layerSwatch

/** Size slider on a log scale (0.5 m .. 400 m). */
const toSlider = (radius: number) => Math.log(radius / MIN_RADIUS) / Math.log(MAX_RADIUS / MIN_RADIUS)
const fromSlider = (t: number) => Math.round(MIN_RADIUS * Math.pow(MAX_RADIUS / MIN_RADIUS, t) * 10) / 10
const sizeText = (r: number) => (r >= 10 ? `${Math.round(r)} m` : `${r.toFixed(1)} m`)

const Divider = () => <span aria-hidden className="my-0.5 h-px w-5 shrink-0 bg-line" />

/** The selected object when it is a terrain. */
function useSelectedTerrain(): { id: string; file: string } | null {
  const id = useSceneStore((s) => s.selection[s.selection.length - 1] ?? null)
  const file = useSceneStore((s) => {
    const primary = s.selection[s.selection.length - 1]
    return primary ? (s.doc?.entities.find((e) => e.id === primary)?.components.terrain?.file ?? null) : null
  })
  return id && file ? { id, file } : null
}

export function TerrainOverlay() {
  const selected = useSelectedTerrain()
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const mode = useTerrainTools((s) => (s.terrainId === selected?.id ? s.mode : null))

  // The brushes belong to the selected terrain: another selection puts them away.
  useEffect(() => {
    const state = terrainTools.getState()
    if (state.terrainId && state.terrainId !== selected?.id) state.setMode(null, null)
  }, [selected?.id])

  useTerrainKeys(!!selected && !!mode && !playing)

  if (!selected || playing || flat) return null
  return (
    <>
      <Rail terrainId={selected.id} file={selected.file} mode={mode} />
      {mode ? <OptionsBar file={selected.file} mode={mode} /> : null}
    </>
  )
}

function Rail({ terrainId, file, mode }: { terrainId: string; file: string; mode: TerrainMode | null }) {
  const setMode = useTerrainTools((s) => s.setMode)
  return (
    <nav
      aria-label="Terrain tools"
      data-testid="terrain-rail"
      className={cn(floatingSurface, 'pointer-events-auto absolute top-2 left-2 z-20 flex w-9 flex-col items-center gap-1 py-1.5 backdrop-blur-sm')}
    >
      {MODES.map((m) => (
        <IconButton
          key={m.mode}
          label={`${m.label}: ${m.tip}${mode === m.mode ? ' (click again to put the brushes away)' : ''}`}
          icon={m.icon}
          size="md"
          tooltipSide="right"
          pressed={mode === m.mode}
          data-testid={`terrain-mode-${m.mode}`}
          onClick={() => setMode(terrainId, mode === m.mode ? null : m.mode)}
        />
      ))}
      {mode ? <Divider /> : null}
      {mode === 'sculpt' ? <SculptBrushes /> : null}
      {mode === 'paint' ? <PaintLayers file={file} /> : null}
      {mode === 'scatter' ? <ScatterTypes file={file} /> : null}
    </nav>
  )
}

function SculptBrushes() {
  const tool = useTerrainTools((s) => s.sculpt.tool)
  const patch = useTerrainTools((s) => s.patch)
  const extra = MORE_SCULPT.find((b) => b.tool === tool)
  return (
    <>
      {MAIN_SCULPT.map((b) => (
        <IconButton key={b.tool} label={b.label} icon={b.icon} tooltipSide="right" pressed={tool === b.tool} data-testid={`terrain-brush-${b.tool}`} onClick={() => patch('sculpt', { tool: b.tool })} />
      ))}
      {extra ? <IconButton label={`${extra.label}: ${extra.hint}`} icon={extra.icon} tooltipSide="right" pressed onClick={() => {}} /> : null}
      <Popover>
        <Tooltip content="More brushes: stamp, ramp, set height, roughen, erode" side="right">
          <PopoverTrigger asChild>
            <button type="button" aria-label="More brushes" data-testid="terrain-more-brushes" className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-active">
              <Ellipsis size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent side="right" align="start" className="w-60" padded={false}>
          <div className="flex flex-col p-1">
            {MORE_SCULPT.map((b) => (
              <button
                key={b.tool}
                type="button"
                data-testid={`terrain-brush-${b.tool}`}
                onClick={() => patch('sculpt', { tool: b.tool })}
                className={cn('flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover', tool === b.tool && 'bg-active')}
              >
                <b.icon size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden />
                <span className="flex flex-col">
                  <span className="text-sm text-fg">{b.label}</span>
                  <span className="text-xs text-fg-subtle">{b.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}

function PaintLayers({ file }: { file: string }) {
  useTerrainStore((s) => s.docVersion)
  const terrain = useTerrainStore((s) => s.terrains[file])
  const layer = useTerrainTools((s) => s.paint.layer)
  const patch = useTerrainTools((s) => s.patch)
  const recent = useTerrainTools((s) => s.recentLayers)
  const layers = terrain?.doc.layers ?? []
  const all = layers.map((_, i) => i)
  const shown = layers.length > 6 ? railItems(all, recent, [layer], RAIL_LAYERS) : all
  const swatch = (i: number, inMenu = false) => {
    const l = layers[i]!
    return (
      <button
        type="button"
        aria-label={`Paint ${l.name}`}
        aria-pressed={layer === i}
        data-testid={`terrain-layer-${l.id}${inMenu ? '-menu' : ''}`}
        onClick={() => patch('paint', { layer: i })}
        className={cn('size-6 shrink-0 rounded-md border transition-shadow', layer === i ? 'border-accent shadow-[0_0_0_2px_var(--color-accent-line)]' : 'border-line-strong hover:border-fg-subtle')}
        style={{ background: layerColor(l.material) }}
      />
    )
  }
  return (
    <>
      {shown.map((i) => (
        <Tooltip key={layers[i]!.id} content={`Paint ${layers[i]!.name}`} side="right">
          {swatch(i)}
        </Tooltip>
      ))}
      {shown.length < layers.length ? (
        <RailMore label="All layers" testId="terrain-more-layers">
          {layers.map((l, i) => (
            <button key={l.id} type="button" data-testid={`terrain-layer-${l.id}-menu`} onClick={() => patch('paint', { layer: i })} className={cn('flex items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-fg hover:bg-hover', layer === i && 'bg-active')}>
              <span aria-hidden className="size-4 shrink-0 rounded border border-line-strong" style={{ background: layerColor(l.material) }} />
              {l.name}
            </button>
          ))}
        </RailMore>
      ) : null}
    </>
  )
}

/** "…" at the end of a rail group: the full list in a popover. */
function RailMore({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  return (
    <Popover>
      <Tooltip content={label} side="right">
        <PopoverTrigger asChild>
          <button type="button" aria-label={label} data-testid={testId} className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-active">
            <Ellipsis size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent side="right" align="start" className="w-56" padded={false}>
        <div className="flex max-h-96 flex-col overflow-y-auto p-1">{children}</div>
      </PopoverContent>
    </Popover>
  )
}

function ScatterTypes({ file }: { file: string }) {
  useTerrainStore((s) => s.docVersion)
  const terrain = useTerrainStore((s) => s.terrains[file])
  const selected = useTerrainTools((s) => s.scatter.types)
  const erase = useTerrainTools((s) => s.scatter.erase)
  const patch = useTerrainTools((s) => s.patch)
  const recent = useTerrainTools((s) => s.recentScatter)
  const types = terrain?.doc.scatter ?? []
  const toggle = (id: string, additive: boolean) => {
    const next = additive ? (selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id]) : [id]
    patch('scatter', { types: next.length ? next : [id] })
  }
  const shownIds = railItems(types.map((t) => t.id), recent, selected, RAIL_SCATTER)
  return (
    <>
      {types.filter((t) => shownIds.includes(t.id)).map((t) => (
        <IconButton
          key={t.id}
          label={`${t.name} (Shift+click to plant several kinds together)`}
          icon={scatterIcon(t)}
          tooltipSide="right"
          pressed={selected.includes(t.id)}
          data-testid={`terrain-scatter-${t.id}`}
          onClick={(e) => toggle(t.id, e.shiftKey)}
        />
      ))}
      {shownIds.length < types.length ? (
        <RailMore label="Everything to scatter" testId="terrain-more-scatter">
          {types.map((t) => {
            const Icon = scatterIcon(t)
            return (
              <button key={t.id} type="button" data-testid={`terrain-scatter-${t.id}-menu`} onClick={(e) => toggle(t.id, e.shiftKey)} className={cn('flex items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-fg hover:bg-hover', selected.includes(t.id) && 'bg-active')}>
                <Icon size={14} strokeWidth={1.75} className="shrink-0 text-fg-muted" aria-hidden />
                <span className="flex-1">{t.name}</span>
                <span className="text-2xs text-fg-faint">{t.kind === 'cover' ? 'ground cover' : ''}</span>
              </button>
            )
          })}
          <p className="px-2 pt-1 pb-0.5 text-xs text-fg-subtle">Shift+click to plant several kinds together.</p>
        </RailMore>
      ) : null}
      <Divider />
      <IconButton label="Eraser: remove what you paint over (or hold Shift)" icon={Eraser} tooltipSide="right" pressed={erase} data-testid="terrain-scatter-erase" onClick={() => patch('scatter', { erase: !erase })} />
    </>
  )
}

function OptionsBar({ file, mode }: { file: string; mode: TerrainMode }) {
  const brush = useTerrainTools((s) => s[mode])
  const patch = useTerrainTools((s) => s.patch)
  const tool = useTerrainTools((s) => s.sculpt.tool)
  const label = mode === 'sculpt' ? ([...MAIN_SCULPT, ...MORE_SCULPT].find((b) => b.tool === tool)?.label.split(' (')[0] ?? 'Sculpt') : mode === 'paint' ? 'Paint' : 'Scatter'
  return (
    <div
      role="toolbar"
      aria-label="Brush settings"
      data-testid="terrain-options"
      className={cn(floatingSurface, 'pointer-events-auto absolute top-2 left-1/2 z-20 flex h-9 -translate-x-1/2 items-center gap-2 px-2.5 backdrop-blur-sm')}
    >
      <span className="text-xs font-medium whitespace-nowrap text-fg">{label}</span>
      <span aria-hidden className="h-4 w-px bg-line" />
      <Tooltip content="Brush size" shortcut="[ ]">
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          Size
          <Slider aria-label="Brush size" className="w-24" min={0} max={1} step={0.002} value={toSlider(brush.radius)} onChange={(t) => patch(mode, { radius: fromSlider(t) })} />
          <span className="w-10 text-right font-mono text-[11px] text-fg-subtle tabular-nums">{sizeText(brush.radius)}</span>
        </label>
      </Tooltip>
      <Tooltip content="How strongly each stroke works" shortcut="Shift+[ ]">
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          Strength
          <Slider aria-label="Brush strength" className="w-20" min={0.02} max={1} step={0.01} value={brush.strength} onChange={(v) => patch(mode, { strength: v })} />
          <span className="w-8 text-right font-mono text-[11px] text-fg-subtle tabular-nums">{Math.round(brush.strength * 100)}%</span>
        </label>
      </Tooltip>
      {mode === 'paint' ? (
        <Tooltip content="Paint the whole terrain by its shape: rock on steep slopes, snow up high, sand by the water">
          <Button size="sm" variant="ghost" icon={WandSparkles} data-testid="terrain-auto-paint" onClick={() => autoPaint(file)}>Auto</Button>
        </Tooltip>
      ) : null}
      {mode === 'scatter' ? (
        <Tooltip content="Plant the whole terrain: forests below the snow line, rocks on slopes, grass on meadows">
          <Button size="sm" variant="ghost" icon={WandSparkles} data-testid="terrain-auto-scatter" onClick={() => autoScatter(file)}>Auto</Button>
        </Tooltip>
      ) : null}
      <MoreOptions mode={mode} />
    </div>
  )
}

function MoreOptions({ mode }: { mode: TerrainMode }) {
  const state = useTerrainTools()
  const patch = state.patch
  const brush = state[mode]
  return (
    <Popover>
      <Tooltip content="More brush settings">
        <PopoverTrigger asChild>
          <button type="button" aria-label="More brush settings" data-testid="terrain-more" className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-active">
            <Ellipsis size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-64">
        <div className="flex flex-col gap-2.5 text-xs text-fg-muted">
          <Row label="Softness" hint="Hard edge on the left, soft all the way on the right">
            <Slider aria-label="Softness" min={0} max={1} step={0.01} value={brush.falloff} onChange={(v) => patch(mode, { falloff: v })} />
          </Row>
          {mode === 'sculpt' && state.sculpt.tool === 'raise' ? (
            <Checkbox checked={state.sculpt.naturalEdges} onCheckedChange={(v) => patch('sculpt', { naturalEdges: v === true })} label="Natural edges (ragged shores and banks)" data-testid="terrain-natural-edges" />
          ) : null}
          {mode === 'sculpt' && state.sculpt.tool === 'stamp' ? (
            <Row label="Shape">
              <Select size="sm" aria-label="Stamp shape" value={state.sculpt.stamp} onValueChange={(v) => patch('sculpt', { stamp: v as StampShape })} options={STAMP_SHAPES.map((s) => ({ value: s, label: STAMP_LABELS[s] }))} />
            </Row>
          ) : null}
          {mode === 'sculpt' && state.sculpt.tool === 'set' ? (
            <Row label="Height">
              <NumberField aria-label="Target height" value={state.sculpt.height} step={0.5} precision={1} unit=" m" onChange={(v) => patch('sculpt', { height: v })} />
            </Row>
          ) : null}
          {mode === 'sculpt' && state.sculpt.tool === 'noise' ? (
            <Row label="Bump size">
              <NumberField aria-label="Bump size" value={state.sculpt.noiseScale} min={1} max={500} step={1} precision={0} unit=" m" onChange={(v) => patch('sculpt', { noiseScale: v })} />
            </Row>
          ) : null}
          {mode === 'paint' ? (
            <>
              <Row label="Rough edge" hint="Ragged, natural edges instead of a clean circle">
                <Slider aria-label="Rough edge" min={0} max={1} step={0.01} value={state.paint.noiseEdge} onChange={(v) => patch('paint', { noiseEdge: v })} />
              </Row>
              <Row label="Opacity" hint="Paint up to this much of the layer, for subtle mixes">
                <Slider aria-label="Opacity" min={0.05} max={1} step={0.01} value={state.paint.opacity} onChange={(v) => patch('paint', { opacity: v })} />
              </Row>
            </>
          ) : null}
          {mode === 'scatter' ? (
            <>
              <Row label="Density">
                <Slider aria-label="Density" min={0.05} max={1} step={0.01} value={state.scatter.density} onChange={(v) => patch('scatter', { density: v })} />
              </Row>
              <Row label="Max slope" hint="Nothing is planted on ground steeper than this">
                <NumberField aria-label="Max slope" value={state.scatter.maxSlope} min={0} max={90} step={1} precision={0} unit="°" onChange={(v) => patch('scatter', { maxSlope: v })} />
              </Row>
            </>
          ) : null}
          <Checkbox checked={state.pressureSize} onCheckedChange={(v) => state.setPressureSize(v === true)} label="Pen pressure changes the size too" />
          <p className="leading-4 text-fg-subtle">Shift inverts while you paint. [ and ] change the size, Shift+[ and Shift+] the strength. Esc puts the brushes away.</p>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const body = (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 text-fg-muted">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
  return hint ? <Tooltip content={hint} side="left">{body}</Tooltip> : body
}

/** Brush keys while a terrain mode is on (not while typing in a field). */
function useTerrainKeys(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const onShift = (e: KeyboardEvent) => {
      if (e.key === 'Shift') currentBrush()?.setShift(e.type === 'keydown')
    }
    const onKey = (e: KeyboardEvent) => {
      onShift(e)
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      const state = terrainTools.getState()
      const mode = state.mode
      if (!mode) return
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        const up = e.code === 'BracketRight'
        if (e.shiftKey) state.patch(mode, { strength: Math.min(1, Math.max(0.02, Math.round((state[mode].strength + (up ? 0.1 : -0.1)) * 100) / 100)) })
        else state.patch(mode, { radius: stepRadius(state[mode].radius, up ? 1 : -1) })
        e.preventDefault()
        e.stopPropagation()
      } else if (e.code === 'Escape' && !e.defaultPrevented) {
        state.setMode(state.terrainId, null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onShift, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onShift, true)
    }
  }, [enabled])
}

