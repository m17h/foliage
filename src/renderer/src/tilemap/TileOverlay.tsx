/**
 * The tile painter's interface in the 2D viewport, shown only while a
 * tilemap is selected (the brush family: a rail on the left, a bar on top):
 *
 *   - rail: Paint, Rectangle, Fill, Pick, Stamp (tiles from a sheet or a
 *     copied area), Copy; the recent terrains as swatches
 *     and "…" for every terrain (visual, searchable); the eraser
 *   - bar: "<Paint> <Grass> on <Ground>", Size, Layer, More (show
 *     collision, layers shown, keys), Done; with no tool on, "Tile tools
 *     off" (a drag on the map then selects, never paints or moves it)
 *
 * Keys: [ and ] size, E eraser, Shift held erases, Esc puts the tools away.
 */
import { useEffect, useMemo, useState } from 'react'
import { Brush, Copy, Eraser, PaintBucket, Pipette, RectangleHorizontal, Stamp, type LucideIcon } from 'lucide-react'
import { BUILTIN_TERRAINS, type TerrainSpec } from '@shared/tilemap/terrains'
import type { TileAtlas } from '@shared/tilemap/art/atlas'
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'
import { Checkbox, IconButton, Popover, PopoverContent, PopoverTrigger, SearchInput, Select, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { useEditorStore } from '@/store/editor'
import { useWorldInFront } from '@/shell/shell-store'
import { BarDone, BarMore, BarSlider, BrushBar, BrushRail, RailDivider } from '@/viewport/brush-kit'
import { currentTilePainter, tileTools, useTileTools, type TileTool } from './painter'
import { getTilemap, useTilemapStore } from './store'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { useBuiltinAtlas } from './use-atlas'
import { setTilemapLayerVisible } from './actions'
import { SheetPicker } from './SheetPicker'
import { tilesetTerrainId } from '@shared/tilemap/imported'

const TOOLS: { tool: TileTool; icon: LucideIcon; label: string }[] = [
  { tool: 'paint', icon: Brush, label: 'Paint: drag to paint, edges fit themselves' },
  { tool: 'rect', icon: RectangleHorizontal, label: 'Rectangle: drag a box to fill' },
  { tool: 'fill', icon: PaintBucket, label: 'Fill: click to fill an area of the same tiles' },
  { tool: 'pick', icon: Pipette, label: 'Pick: click a tile to paint with it' },
  { tool: 'stamp', icon: Stamp, label: 'Stamp: place tiles from a sheet, or what you copied' },
  { tool: 'copy', icon: Copy, label: 'Copy: drag over an area to place it again elsewhere' },
]

const KIND_GROUP: Record<string, string> = { ground: 'Ground', solid: 'Ground', slope: 'Ground', wall: 'Walls and cliffs', cliff: 'Walls and cliffs', fence: 'Fences and platforms', decor: 'Details', object: 'Trees and rocks' }

/** A terrain's picture as an image URL (cached per look and view). */
const swatches = new Map<string, string>()
function swatchUrl(atlas: TileAtlas, spec: TerrainSpec): string {
  const key = `${atlas.look}|${atlas.view}|${spec.id}`
  const hit = swatches.get(key)
  if (hit) return hit
  const pics = atlas.terrains.get(spec.id)
  const pic = pics ? (pics.variants[0] ?? pics.face[(pics.face.length || 1) - 1]?.[0] ?? pics.full[0] ?? pics.links[0b1010] ?? pics.single) : undefined
  const slot = pic !== undefined && pic >= 0 ? atlas.slots[atlas.pics[pic]!.frames[0]!] : undefined
  const canvas = document.createElement('canvas')
  const size = Math.max(slot?.w ?? atlas.tile, slot?.h ?? atlas.tile)
  canvas.width = size
  canvas.height = size
  if (slot) {
    const ctx = canvas.getContext('2d')!
    const img = new ImageData(slot.w, slot.h)
    for (let y = 0; y < slot.h; y++) for (let x = 0; x < slot.w; x++) {
      const si = ((slot.y + y) * atlas.width + slot.x + x) * 4
      const di = (y * slot.w + x) * 4
      for (let k = 0; k < 4; k++) img.data[di + k] = atlas.pixels[si + k]!
    }
    ctx.putImageData(img, (size - slot.w) >> 1, size - slot.h)
  }
  const url = canvas.toDataURL()
  swatches.set(key, url)
  return url
}

function Swatch({ atlas, spec, active, onClick, testId, big }: { atlas: TileAtlas; spec: TerrainSpec; active: boolean; onClick: () => void; testId: string; big?: boolean }) {
  return (
    <button
      type="button"
      aria-label={`Paint ${spec.name}`}
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        'shrink-0 overflow-hidden rounded-md border bg-app transition-shadow',
        big ? 'size-10' : 'size-6',
        active ? 'border-accent shadow-[0_0_0_2px_var(--color-accent-line)]' : 'border-line-strong hover:border-fg-subtle',
      )}
    >
      <img src={swatchUrl(atlas, spec)} alt="" className="size-full [image-rendering:pixelated]" draggable={false} />
    </button>
  )
}

/** The selected object when it has a tilemap. */
function useSelectedTilemap(): { id: string; file: string } | null {
  const id = useSceneStore((s) => s.selection[s.selection.length - 1] ?? null)
  const file = useSceneStore((s) => {
    const primary = s.selection[s.selection.length - 1]
    return primary ? (s.doc?.entities.find((e) => e.id === primary)?.components.tilemap?.file ?? null) : null
  })
  return id && file ? { id, file } : null
}

function useMapInfo(file: string): { look: TilemapLook; view: TilemapView; layers: { id: string; name: string; slot: string }[] } | null {
  useTilemapStore((s) => s.version)
  const map = useTilemapStore((s) => s.maps[file])
  if (!map) return null
  return { look: map.doc.look, view: map.doc.view, layers: map.doc.layers }
}

export function TileOverlay() {
  const selected = useSelectedTilemap()
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const worldInFront = useWorldInFront()
  const tool = useTileTools((s) => (s.mapId === selected?.id ? s.tool : null))
  const info = useMapInfo(selected?.file ?? '')

  // The tools belong to the selected map: another selection puts them away.
  useEffect(() => {
    const state = tileTools.getState()
    if (state.mapId && state.mapId !== selected?.id && state.tool) state.setTool(null, null)
  }, [selected?.id])

  useTileKeys(!!selected && !!tool && !playing && worldInFront)
  const atlas = useBuiltinAtlas(selected && info ? info : null)

  if (!selected || playing || !flat || !worldInFront || !info || !atlas) return null
  return (
    <>
      <Rail mapId={selected.id} tool={tool} atlas={atlas} view={info.view} />
      {tool ? <OptionsBar tool={tool} atlas={atlas} layers={info.layers} look={info.look} view={info.view} /> : <ToolsOffBar />}
    </>
  )
}

/** No tile tool on: said plainly, so the rail never looks like painting is on (and a drag on the map never paints or moves it). */
function ToolsOffBar() {
  return (
    <BrushBar title="Tile tools off" testId="tile-tools-off" label="Tile tools">
      {(compact) => (
        <span className="min-w-0 truncate text-xs text-fg-muted">
          {compact ? 'Pick a tool to paint' : 'Pick a tool on the left to paint. Move the map with its arrows.'}
        </span>
      )}
    </BrushBar>
  )
}

function Rail({ mapId, tool, atlas, view }: { mapId: string; tool: TileTool | null; atlas: TileAtlas; view: TilemapView }) {
  const setTool = useTileTools((s) => s.setTool)
  const terrain = useTileTools((s) => s.terrain)
  const recent = useTileTools((s) => s.recent)
  const erase = useTileTools((s) => s.erase)
  const setTerrain = useTileTools((s) => s.setTerrain)
  const patch = useTileTools((s) => s.patch)
  const specs = BUILTIN_TERRAINS.filter((t) => t.view === view)
  const shown = useMemo(() => {
    const ids = [terrain, ...recent].filter((id, i, all) => all.indexOf(id) === i && specs.some((s) => s.id === id))
    const fill = specs.filter((s) => s.kind === 'ground' || s.kind === 'solid').map((s) => s.id)
    return [...ids, ...fill.filter((id) => !ids.includes(id))].slice(0, 5)
  }, [terrain, recent, specs])
  return (
    <BrushRail label="Tile tools" testId="tile-rail">
      {TOOLS.map((t) => (
        <IconButton
          key={t.tool}
          label={`${t.label}${tool === t.tool ? ' (click again to put the tools away)' : ''}`}
          icon={t.icon}
          size="md"
          tooltipSide="right"
          pressed={tool === t.tool}
          data-testid={`tile-tool-${t.tool}`}
          onClick={() => setTool(mapId, tool === t.tool ? null : t.tool)}
        />
      ))}
      <RailDivider />
      {shown.map((id) => {
        const spec = specs.find((s) => s.id === id)!
        return (
          <Tooltip key={id} content={`Paint ${spec.name}`} side="right">
            <span>
              <Swatch
                atlas={atlas}
                spec={spec}
                active={terrain === id && !erase}
                testId={`tile-terrain-${id}`}
                onClick={() => {
                  setTerrain(id)
                  if (!tool || tool === 'pick') setTool(mapId, 'paint')
                }}
              />
            </span>
          </Tooltip>
        )
      })}
      <TerrainPicker atlas={atlas} specs={specs} onPick={(id) => {
        setTerrain(id)
        if (!tool || tool === 'pick') setTool(mapId, 'paint')
      }} current={terrain} />
      <RailDivider />
      <IconButton
        label="Eraser: remove tiles (or hold Shift)"
        shortcut="E"
        icon={Eraser}
        tooltipSide="right"
        pressed={erase}
        data-testid="tile-erase"
        onClick={() => {
          patch({ erase: !erase })
          if (!tool || tool === 'pick') setTool(mapId, 'paint')
        }}
      />
    </BrushRail>
  )
}

/** "…": every terrain, grouped and searchable, as pictures. */
function TerrainPicker({ atlas, specs, onPick, current }: { atlas: TileAtlas; specs: TerrainSpec[]; onPick: (id: string) => void; current: string }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const needle = q.trim().toLowerCase()
  const hits = specs.filter((s) => !needle || `${s.id} ${s.name} ${s.words ?? ''} ${KIND_GROUP[s.kind]}`.toLowerCase().includes(needle))
  const groups = [...new Set(hits.map((s) => KIND_GROUP[s.kind]!))]
  // Autotile sets in the project (pixel_generate writes them; others described the same way): one terrain each.
  const files = useProjectStore((s) => s.files)
  const sets = getFileIndex(files).all.map((n) => n.path).filter((p) => p.toLowerCase().endsWith('.tileset.json') && (!needle || p.toLowerCase().includes(needle)))
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="All terrains and tiles" side="right">
        <PopoverTrigger asChild>
          <button type="button" aria-label="All terrains" data-testid="tile-more-terrains" className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-active">
            <span aria-hidden className="text-sm leading-none">…</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent side="right" align="start" className="w-80" padded={false}>
        <div className="flex flex-col gap-2 p-2">
          <SearchInput value={q} onValueChange={setQ} placeholder="Search terrains" autoFocus />
          <div className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto pr-1" data-testid="tile-terrain-list">
            {groups.map((g) => (
              <div key={g} className="flex flex-col gap-1">
                <span className="text-2xs font-medium tracking-wide text-fg-subtle uppercase">{g}</span>
                <div className="grid grid-cols-6 gap-1.5">
                  {hits.filter((s) => KIND_GROUP[s.kind] === g).map((s) => (
                    <Tooltip key={s.id} content={meaningText(s)}>
                      <span>
                        <Swatch atlas={atlas} spec={s} big active={current === s.id} testId={`tile-pick-${s.id}`} onClick={() => {
                          onPick(s.id)
                          setOpen(false)
                        }} />
                      </span>
                    </Tooltip>
                  ))}
                </div>
              </div>
            ))}
            {sets.length ? (
              <div className="flex flex-col gap-1">
                <span className="text-2xs font-medium tracking-wide text-fg-subtle uppercase">From this project</span>
                {sets.map((path) => (
                  <button key={path} type="button" data-testid={`tile-pick-set-${path}`} onClick={() => {
                    onPick(`${path}#${tilesetTerrainId(path, null)}`)
                    setOpen(false)
                  }} className={cn('truncate rounded-md px-2 py-1 text-left text-sm text-fg hover:bg-hover', current.startsWith(path) && 'bg-active')}>
                    {path.slice(path.lastIndexOf('/') + 1).replace(/.tileset.json$/, '')}
                  </button>
                ))}
              </div>
            ) : null}
            {!hits.length && !sets.length ? <p className="px-1 py-2 text-xs text-fg-subtle">Nothing matches.</p> : null}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function meaningText(s: TerrainSpec): string {
  const what = [s.blocks && 'blocks', s.oneWay && 'one-way', s.ladder && 'climbable', s.water && 'water', s.hazard && 'hurts'].filter(Boolean).join(', ')
  return `${s.name}${what ? ` (${what})` : ''}`
}

function OptionsBar({ tool, atlas, layers, look, view }: { tool: TileTool; atlas: TileAtlas; layers: { id: string; name: string; slot: string }[]; look: TilemapLook; view: TilemapView }) {
  const state = useTileTools()
  const spec = BUILTIN_TERRAINS.find((t) => t.id === state.terrain)
  const usual = spec ? (layers.find((l) => l.id === spec.layer)?.name ?? layers[0]?.name) : layers[0]?.name
  const doing = state.erase ? 'Erase' : tool === 'rect' ? 'Rectangle' : tool === 'fill' ? 'Fill' : tool === 'pick' ? 'Pick' : 'Paint'
  const title = tool === 'pick' ? 'Pick a tile' : tool === 'copy' ? 'Copy: drag over an area' : tool === 'stamp' ? (state.stamp ? `Place ${state.stamp.name}` : 'Choose tiles to place') : `${doing}${state.erase ? '' : ` ${spec?.name.toLowerCase() ?? state.terrain}`}`
  return (
    <BrushBar title={title} testId="tile-options" label="Tile settings">
      {(compact) => (
        <>
          {tool === 'stamp' || tool === 'copy' ? <SheetPicker atlas={atlas} look={look} view={view} /> : null}
          {tool === 'paint' ? (
            <BarSlider label="Size" hint="Brush size in tiles" shortcut="[ ]" min={1} max={16} step={1} value={state.size} onChange={(v) => state.patch({ size: Math.round(v) })} text={`${state.size}`} compact={compact} />
          ) : null}
          {compact ? null : (
            <Tooltip content="The layer it paints on. Automatic: each terrain's own (ground, details, walls…)">
              <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-muted">
                On
                <Select
                  size="sm"
                  value={state.layer || 'auto'}
                  onValueChange={(v) => state.patch({ layer: v === 'auto' ? '' : v })}
                  options={[{ value: 'auto', label: `${usual ?? 'Automatic'} (automatic)` }, 'separator', ...layers.map((l) => ({ value: l.id, label: `${l.name}${l.slot === 'above' ? ' (above characters)' : ''}` }))]}
                />
              </span>
            </Tooltip>
          )}
          <BarMore testId="tile-more">
            <Checkbox checked={state.showCollision} onCheckedChange={(v) => state.patch({ showCollision: v === true })} label="Show collision" />
            <LayerToggles />
            <p className="leading-4 text-fg-subtle">[ and ] change the size. E switches the eraser; holding Shift erases while you paint. Esc puts the tools away.</p>
          </BarMore>
          <BarDone onDone={() => tileTools.getState().setTool(null, null)} testId="tile-done" />
        </>
      )}
    </BrushBar>
  )
}

/** Which layers are drawn (saved with the map, the same in Play). */
function LayerToggles() {
  const mapId = useTileTools((s) => s.mapId)
  const file = useSceneStore((s) => (mapId ? (s.doc?.entities.find((e) => e.id === mapId)?.components.tilemap?.file ?? null) : null))
  useTilemapStore((s) => s.version)
  const map = file ? getTilemap(file) : null
  if (!map) return null
  return (
    <div className="flex flex-col gap-1">
      <span className="text-fg-subtle">Layers</span>
      {map.doc.layers.map((l, i) => (
        <Checkbox
          key={l.id}
          checked={l.visible}
          label={`${l.name}${l.slot === 'above' ? ' (above characters)' : ''}`}
          onCheckedChange={(v) => setTilemapLayerVisible(map.path, i, v === true)}
        />
      ))}
    </div>
  )
}

function useTileKeys(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') currentTilePainter()?.setShift(e.type === 'keydown')
      if (e.type !== 'keydown') return
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      const state = tileTools.getState()
      if (!state.tool) return
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        state.patch({ size: Math.max(1, Math.min(16, state.size + (e.code === 'BracketRight' ? 1 : -1))) })
        e.preventDefault()
      } else if (e.code === 'KeyE' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        state.patch({ erase: !state.erase })
        e.preventDefault()
      } else if (e.key === 'Escape') {
        state.setTool(null, null)
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
  }, [enabled])
}
