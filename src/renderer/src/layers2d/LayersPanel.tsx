/**
 * The Layers panel of 2D scenes, modelled on a drawing app's: a compact list,
 * front at the top, each row a thumbnail, the name, how it mixes (a letter
 * you tap), an eye and a lock. Tap a row to make it active (new things go
 * there); drag rows to reorder; drop objects from the Objects panel onto a
 * row to move them there. The active layer's few settings sit under the
 * list (Depth, Light, its fill), the rest under More.
 *
 * Opened from the viewport toolbar's Layers button (2D scenes only). It stays
 * open while you work in the viewport and the Objects panel (so objects can
 * be dragged onto it); Escape or the button closes it.
 */
import './animate'
import { HelpButton } from '@/learn/HelpButton'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useWorldInFront } from '@/shell/shell-store'
import { Eye, EyeOff, Layers as LayersIcon, Lock, LockOpen, Plus, Trash2 } from 'lucide-react'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  InlineText,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
  Switch,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { FILL_KINDS, FILL_LABELS, MIX_INFO, MIX_MODES, depthLabel, type Layer2D, type MixMode } from '@shared/layers2d/format'
import { sceneLayers } from '@shared/layers2d/ops'
import { sceneStore, useSceneStore } from '@/store/scene'
import { useLayersStore, useActiveLayerId } from './store'
import { addFillLayer, addObjectLayer, deleteLayer, layerGesture, moveObjectsToLayer, reorderLayer, selectLayerObjects, setLayerFields } from './actions'
import { layerThumbnails } from './bridge'
import { LayerSettings, layerAddress } from './LayerSettings'
import { SliderSource } from '@/sliders/MakeSlider'
import { FILL_ICONS } from './icons'
import { AddDepthButton } from './DepthSettings'

const ENTITY_DRAG = 'application/x-foliage-entities'
const LAYER_DRAG = 'application/x-foliage-layer'

/** The toolbar button (2D scenes only) and the panel it opens. */
export function LayersButton() {
  const mode = useSceneStore((s) => s.doc?.mode)
  const open = useLayersStore((s) => s.open)
  const setOpen = useLayersStore((s) => s.setOpen)
  // Hidden while another screen (Pixel Studio, Plan...) is in front; back with the World.
  const worldInFront = useWorldInFront()
  const activeName = useSceneStore((s) => {
    const layers = sceneLayers(s.doc)
    return layers.length > 1 ? null : 'Layers'
  })
  const active = useActiveLayerId()
  const name = useSceneStore((s) => sceneLayers(s.doc).find((l) => l.id === active)?.name ?? 'Layers')
  if (mode !== '2d') return null
  return (
    <Popover open={open && worldInFront} onOpenChange={setOpen}>
      <Tooltip content="Layers: depth, light and how things mix">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" icon={LayersIcon} aria-label="Layers" data-testid="layers-button" className={open ? 'bg-active text-fg' : undefined}>
            <span className="hidden max-w-24 truncate @min-[720px]:inline">{activeName ?? name}</span>
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="start"
        padded={false}
        className="w-76"
        // Stays open while working in the viewport or dragging objects onto it.
        onInteractOutside={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        data-testid="layers-panel"
      >
        <LayersPanel />
      </PopoverContent>
    </Popover>
  )
}

export function LayersPanel() {
  const layers = useSceneStore((s) => sceneLayers(s.doc))
  const explicit = useSceneStore((s) => !!s.doc?.layers)
  const preview = useLayersStore((s) => s.previewParallax)
  const setPreview = useLayersStore((s) => s.setPreviewParallax)
  const active = useActiveLayerId()
  const setActive = useLayersStore((s) => s.setActive)
  const thumbs = useThumbnails(layers)
  const [drop, setDrop] = useState<{ id: string; where: 'above' | 'below' | 'into' } | null>(null)
  const front = useMemo(() => [...layers].reverse(), [layers])
  const activeLayer = layers.find((l) => l.id === active) ?? layers[0]!

  const onDrop = (event: DragEvent, layer: Layer2D) => {
    event.preventDefault()
    const where = drop?.where
    setDrop(null)
    const moving = event.dataTransfer.getData(LAYER_DRAG)
    if (moving && moving !== layer.id) {
      const from = layers.findIndex((l) => l.id === moving)
      let to = layers.findIndex((l) => l.id === layer.id)
      // Rows show front first: "above" a row is in front of it (later in the list).
      if (where === 'above') to = from < to ? to : to + 1
      else to = from < to ? to - 1 : to
      reorderLayer(moving, Math.max(0, to))
      return
    }
    const entities = event.dataTransfer.getData(ENTITY_DRAG)
    if (entities) {
      try {
        const ids = JSON.parse(entities) as string[]
        moveObjectsToLayer(ids, layer.id)
      } catch {
        // Not ours.
      }
    }
  }

  return (
    <div className="flex max-h-[min(640px,calc(100vh-120px))] flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-sm font-medium text-fg">Layers</span>
        <HelpButton topic="place.layers" quiet={false} />
        <div className="flex-1" />
        <Tooltip content="Layers move at their own depth when you pan the view. Turn off while arranging.">
          <span>
            <Switch checked={preview} onCheckedChange={setPreview} label="Depth" aria-label="Preview depth while panning" />
          </span>
        </Tooltip>
        <AddDepthButton />
        <AddLayerMenu />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1" role="listbox" aria-label="Layers">
        {front.map((layer) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            active={layer.id === activeLayer.id}
            thumb={thumbs.get(layer.id) ?? null}
            drop={drop?.id === layer.id ? drop.where : null}
            canDelete={layers.length > 1}
            onSelect={() => setActive(layer.id)}
            onDragOver={(event) => {
              const types = event.dataTransfer.types
              if (!types.includes(LAYER_DRAG) && !types.includes(ENTITY_DRAG)) return
              event.preventDefault()
              const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
              const where = types.includes(ENTITY_DRAG) ? 'into' : event.clientY < rect.top + rect.height / 2 ? 'above' : 'below'
              event.dataTransfer.dropEffect = 'move'
              if (drop?.id !== layer.id || drop.where !== where) setDrop({ id: layer.id, where })
            }}
            onDragLeave={() => setDrop((d) => (d?.id === layer.id ? null : d))}
            onDrop={(event) => onDrop(event, layer)}
          />
        ))}
      </div>
      {!explicit ? (
        <p className="border-t border-line px-3 py-2 text-xs text-fg-subtle">
          Everything is in one layer. Add a layer for backgrounds, washes, mist or light.
        </p>
      ) : null}
      <LayerSettings layer={activeLayer} />
    </div>
  )
}

function AddLayerMenu() {
  return (
    <DropdownMenu>
      <Tooltip content="Add a layer">
        <DropdownMenuTrigger asChild>
          <IconButton label="Add a layer" icon={Plus} tooltip={false} data-testid="layers-add" />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem icon={LayersIcon} onSelect={() => addObjectLayer()}>
          Layer
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Made for you, no image needed</DropdownMenuLabel>
        {FILL_KINDS.map((kind) => (
          <DropdownMenuItem key={kind} icon={FILL_ICONS[kind]} onSelect={() => addFillLayer(kind)}>
            {FILL_LABELS[kind]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface RowProps {
  layer: Layer2D
  active: boolean
  thumb: string | null
  drop: 'above' | 'below' | 'into' | null
  canDelete: boolean
  onSelect(): void
  onDragOver(event: DragEvent): void
  onDragLeave(): void
  onDrop(event: DragEvent): void
}

function LayerRow({ layer, active, thumb, drop, canDelete, onSelect, onDragOver, onDragLeave, onDrop }: RowProps) {
  const [renaming, setRenaming] = useState(false)
  const sub = [
    layer.fill ? FILL_LABELS[layer.fill.kind] : null,
    Math.abs(layer.parallax[0] - 1) > 0.02 || Math.abs(layer.parallax[1] - 1) > 0.02 ? depthLabel(layer.parallax[0]) : null,
    layer.light ? 'Lit' : null,
    layer.haze && layer.haze.amount > 0 ? 'Haze' : null,
    layer.blur ? 'Blur' : null,
    layer.opacity < 0.995 ? `${Math.round(layer.opacity * 100)}%` : null,
  ].filter(Boolean)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="option"
          aria-selected={active}
          aria-label={layer.name}
          data-layer-id={layer.id}
          draggable={!renaming}
          onDragStart={(event) => {
            event.dataTransfer.setData(LAYER_DRAG, layer.id)
            event.dataTransfer.effectAllowed = 'move'
          }}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={onSelect}
          className={cn(
            'group relative mx-1 flex h-11 cursor-default items-center gap-2 rounded-md pr-1 pl-1.5 select-none',
            'transition-colors duration-100',
            active ? 'bg-accent/15 ring-1 ring-accent-line ring-inset' : 'hover:bg-hover',
            drop === 'into' && 'bg-accent/20 ring-1 ring-accent ring-inset',
            !layer.visible && 'opacity-55',
          )}
        >
          {drop === 'above' ? <div className="pointer-events-none absolute -top-px right-2 left-2 h-0.5 rounded bg-accent" /> : null}
          {drop === 'below' ? <div className="pointer-events-none absolute right-2 -bottom-px left-2 h-0.5 rounded bg-accent" /> : null}
          <Thumb src={thumb} layer={layer} />
          <div className="min-w-0 flex-1">
            {renaming ? (
              <InlineText
                value={layer.name}
                autoEdit
                required
                maxLength={60}
                aria-label="Layer name"
                className="-ml-1 text-sm"
                onEditingChange={(editing) => {
                  if (!editing) setRenaming(false)
                }}
                onCommit={(name) => setLayerFields(layer.id, { name: name.trim() || layer.name }, 'Rename layer')}
              />
            ) : (
              <div className="truncate text-sm leading-5 text-fg" onDoubleClick={() => setRenaming(true)}>
                {layer.name}
              </div>
            )}
            <div className="truncate text-xs leading-4 text-fg-subtle">{sub.length ? sub.join(' · ') : 'Normal'}</div>
          </div>
          <MixButton layer={layer} />
          <IconButton
            size="sm"
            label={layer.visible ? 'Hide layer' : 'Show layer'}
            icon={layer.visible ? Eye : EyeOff}
            onClick={(event) => {
              event.stopPropagation()
              setLayerFields(layer.id, { visible: !layer.visible }, layer.visible ? `Hide layer ${layer.name}` : `Show layer ${layer.name}`)
            }}
          />
          <IconButton
            size="sm"
            label={layer.locked ? 'Unlock layer' : 'Lock layer (its objects cannot be picked in the viewport)'}
            icon={layer.locked ? Lock : LockOpen}
            pressed={layer.locked}
            className={layer.locked ? undefined : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}
            onClick={(event) => {
              event.stopPropagation()
              setLayerFields(layer.id, { locked: !layer.locked, lockedBy: layer.locked ? undefined : 'user' }, layer.locked ? `Unlock layer ${layer.name}` : `Lock layer ${layer.name}`)
            }}
          />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        <ContextMenuItem onSelect={() => setRenaming(true)}>Rename</ContextMenuItem>
        <ContextMenuItem onSelect={() => selectLayerObjects(layer.id)}>Select its objects</ContextMenuItem>
        <ContextMenuItem
          disabled={!sceneStore.getState().selection.length}
          onSelect={() => moveObjectsToLayer(sceneStore.getState().selection, layer.id)}
        >
          Move selected objects here
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash2} danger disabled={!canDelete} onSelect={() => deleteLayer(layer.id)}>
          Delete layer
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function Thumb({ src, layer }: { src: string | null; layer: Layer2D }) {
  const Icon = layer.fill ? FILL_ICONS[layer.fill.kind] : LayersIcon
  return (
    <div
      className="relative flex h-8 w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line-strong"
      style={{
        backgroundColor: '#2a2d34',
        backgroundImage: 'linear-gradient(45deg,#353943 25%,transparent 25%,transparent 75%,#353943 75%),linear-gradient(45deg,#353943 25%,transparent 25%,transparent 75%,#353943 75%)',
        backgroundSize: '8px 8px',
        backgroundPosition: '0 0,4px 4px',
      }}
      aria-hidden
    >
      {src ? <img src={src} alt="" className="h-full w-full object-cover [image-rendering:pixelated]" /> : <Icon size={14} className="text-fg-subtle" />}
    </div>
  )
}

/** The mixing mode as a letter (N, M, S, A...); tap for the modes and opacity. */
function MixButton({ layer }: { layer: Layer2D }) {
  const info = MIX_INFO[layer.mix]
  const opacity = useMemo(() => layerGesture(layer.id, 'opacity'), [layer.id])
  const groups = useMemo(() => {
    const out: MixMode[][] = []
    for (const mode of MIX_MODES) (out[MIX_INFO[mode].group] ??= []).push(mode)
    return out
  }, [])
  return (
    <Popover>
      <Tooltip content={`Mixing: ${info.label}`}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Mixing: ${info.label}`}
            onClick={(event) => event.stopPropagation()}
            className={cn(
              'inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md px-1 font-mono text-xs',
              'transition-colors duration-100 hover:bg-hover hover:text-fg data-[state=open]:bg-active',
              layer.mix === 'normal' ? 'text-fg-subtle' : 'text-accent-hover',
            )}
          >
            {info.letter}
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent side="right" align="start" className="w-64" onClick={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-center gap-2">
          <span className="w-16 text-xs text-fg-muted">Opacity</span>
          <SliderSource address={layerAddress(layer, 'opacity', 'opacity', { min: 0, max: 1, step: 0.01 })}>
          <Slider
            value={layer.opacity}
            min={0}
            max={1}
            step={0.01}
            withInput
            precision={2}
            className="flex-1"
            aria-label="Layer opacity"
            onChangeStart={opacity.begin}
            onChange={opacity.live}
            onChangeEnd={opacity.end}
            onCommit={opacity.commit}
          />
          </SliderSource>
        </div>
        <div className="text-xs font-medium text-fg-muted">Mixing</div>
        <div className="mt-1 max-h-80 overflow-y-auto">
          {groups.map((modes, g) => (
            <div key={g} className={cn(g > 0 && 'mt-1 border-t border-line pt-1')}>
              {modes.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={layer.mix === mode}
                  onClick={() => setLayerFields(layer.id, { mix: mode }, `Mix layer ${layer.name}: ${MIX_INFO[mode].label}`)}
                  className={cn(
                    'flex h-7 w-full items-center gap-2 rounded px-1.5 text-left text-sm',
                    layer.mix === mode ? 'bg-accent/15 text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
                  )}
                >
                  <span className="w-5 font-mono text-xs text-fg-subtle">{MIX_INFO[mode].letter}</span>
                  <span className="flex-1 truncate">{MIX_INFO[mode].label}</span>
                  <span className="truncate text-xs text-fg-subtle">{MIX_INFO[mode].line}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Layer thumbnails, redrawn shortly after the scene changes while the panel is open. */
function useThumbnails(layers: readonly Layer2D[]): Map<string, string | null> {
  const [thumbs, setThumbs] = useState(new Map<string, string | null>())
  const doc = useSceneStore((s) => s.doc)
  const timer = useRef(0)
  const key = layers.map((l) => l.id).join(',')
  useEffect(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      try {
        setThumbs(layerThumbnails(key.split(','), 96, 64))
      } catch {
        // A lost GPU context: keep the old pictures.
      }
    }, 250)
    return () => window.clearTimeout(timer.current)
  }, [doc, key])
  return thumbs
}
