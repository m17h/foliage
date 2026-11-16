/**
 * Tiles from a sheet, for the tile painter's Stamp tool: the built-in single
 * tiles, or any picture in the project cut into a grid of tiles (its
 * `.tileset.json` says how, else the map's tile size). Click a tile to place
 * it on its own; drag over several to place them together as one stamp.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TileAtlas } from '@shared/tilemap/art/atlas'
import { BUILTIN_TERRAINS } from '@shared/tilemap/terrains'
import { tilePixels, type TilemapLook, type TilemapView } from '@shared/tilemap/format'
import { TilesetFileSchema } from '@shared/tilemap/imported'
import { Button, Popover, PopoverContent, PopoverTrigger, Select } from '@/components/ui'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { projectFileUrl } from '@/lib/project-files'
import { tileTools } from './painter'

const BUILTIN = 'builtin'
const VIEW_W = 288

interface Sheet {
  /** Draws the whole sheet at 1:1 into a canvas. */
  image: HTMLCanvasElement | HTMLImageElement
  tile: [number, number]
  columns: number
  rows: number
  margin: number
  spacing: number
  /** The ref of tile i (row-major), or null where the sheet has none. */
  ref(i: number): string | null
}

/** The built-in single tiles of a look and view as one sheet (one tile per picture). */
function builtinSheet(atlas: TileAtlas, view: TilemapView): Sheet {
  const refs: string[] = []
  const slots: number[] = []
  for (const spec of BUILTIN_TERRAINS) {
    if (spec.view !== view) continue
    const pics = atlas.terrains.get(spec.id)
    if (!pics) continue
    const list = pics.variants.length ? pics.variants : pics.full.slice(0, 1)
    list.forEach((pic, k) => {
      const p = atlas.pics[pic]
      if (!p || p.w !== 1 || p.h !== 1) return
      refs.push(`builtin/${spec.id}/${k}`)
      slots.push(p.frames[0]!)
    })
  }
  const t = atlas.tile
  const columns = 8
  const rows = Math.ceil(refs.length / columns)
  const canvas = document.createElement('canvas')
  canvas.width = columns * t
  canvas.height = Math.max(1, rows) * t
  const ctx = canvas.getContext('2d')!
  slots.forEach((si, i) => {
    const s = atlas.slots[si]!
    const img = new ImageData(s.w, s.h)
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const a = ((s.y + y) * atlas.width + s.x + x) * 4
      const b = (y * s.w + x) * 4
      for (let k = 0; k < 4; k++) img.data[b + k] = atlas.pixels[a + k]!
    }
    ctx.putImageData(img, (i % columns) * t, Math.floor(i / columns) * t)
  })
  return { image: canvas, tile: [t, t], columns, rows, margin: 0, spacing: 0, ref: (i) => refs[i] ?? null }
}

async function fileSheet(path: string, look: TilemapLook): Promise<Sheet | null> {
  let image = path
  let tile: [number, number] = [tilePixels(look), tilePixels(look)]
  let margin = 0
  let spacing = 0
  let columns: number | undefined
  if (path.endsWith('.tileset.json')) {
    const res = await fetch(projectFileUrl(path), { cache: 'no-store' })
    if (!res.ok) return null
    const parsed = TilesetFileSchema.safeParse(await res.json())
    if (!parsed.success || parsed.data.type === 'autotile') return null
    const dir = path.slice(0, path.lastIndexOf('/') + 1)
    image = parsed.data.image.includes('/') ? parsed.data.image : dir + parsed.data.image
    tile = parsed.data.tileSize
    margin = parsed.data.margin ?? 0
    spacing = parsed.data.spacing ?? 0
    columns = parsed.data.columns
  }
  const img = new Image()
  img.src = projectFileUrl(image)
  try {
    await img.decode()
  } catch {
    return null
  }
  const cols = columns ?? Math.max(1, Math.floor((img.naturalWidth - margin + spacing) / (tile[0] + spacing)))
  const rows = Math.max(1, Math.floor((img.naturalHeight - margin + spacing) / (tile[1] + spacing)))
  return { image: img, tile, columns: cols, rows, margin, spacing, ref: (i) => (i < cols * rows ? `${path}/${i}` : null) }
}

export function SheetPicker({ atlas, view, look }: { atlas: TileAtlas; view: TilemapView; look: TilemapLook }) {
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState(BUILTIN)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const files = useProjectStore((s) => s.files)
  const sources = useMemo(() => {
    const all = getFileIndex(files).all.map((n) => n.path)
    const sets = all.filter((p) => p.toLowerCase().endsWith('.tileset.json'))
    // A picture described by a tileset file is listed once, by that file.
    const described = new Set(sets.map((p) => p.replace(/\.tileset\.json$/i, '.png')))
    const pictures = all.filter((p) => p.toLowerCase().endsWith('.png') && !described.has(p))
    return [...sets, ...pictures]
  }, [files])
  useEffect(() => {
    if (!open) return
    let live = true
    if (source === BUILTIN) setSheet(builtinSheet(atlas, view))
    else {
      setSheet(null)
      void fileSheet(source, look).then((s) => live && setSheet(s))
    }
    return () => {
      live = false
    }
  }, [open, source, atlas, view, look])
  const name = (p: string) => p.slice(p.lastIndexOf('/') + 1).replace(/\.tileset\.json$/i, '')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary" data-testid="tile-sheet">
          From a sheet…
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-80">
        <div className="flex flex-col gap-2">
          <Select
            size="sm"
            aria-label="Sheet"
            value={source}
            onValueChange={setSource}
            options={[{ value: BUILTIN, label: 'Built-in tiles' }, ...(sources.length ? ['separator' as const] : []), ...sources.map((p) => ({ value: p, label: name(p) }))]}
          />
          {sheet ? (
            <SheetGrid
              sheet={sheet}
              onPick={(x0, y0, w, h) => {
                const cells: (string | null)[] = []
                for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) cells.push(sheet.ref(y * sheet.columns + x))
                if (!cells.some(Boolean)) return
                const label = source === BUILTIN ? (w * h === 1 ? cells[0]!.split('/')[1]!.replace(/-/g, ' ') : 'built-in tiles') : name(source)
                tileTools.getState().patch({ stamp: { w, h, layers: [{ layer: '', cells }], name: w * h === 1 ? label : `${label} ${w} x ${h}` } })
                tileTools.getState().setTool(tileTools.getState().mapId, 'stamp')
                setOpen(false)
              }}
            />
          ) : (
            <p className="py-6 text-center text-xs text-fg-subtle">{source === BUILTIN ? '' : 'Loading the picture…'}</p>
          )}
          <p className="text-xs leading-4 text-fg-subtle">Click a tile to place it; drag over several to place them together.</p>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The sheet with its grid; a drag selects a block of tiles. */
function SheetGrid({ sheet, onPick }: { sheet: Sheet; onPick: (x: number, y: number, w: number, h: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [drag, setDrag] = useState<{ a: [number, number]; b: [number, number] } | null>(null)
  const [tw, th] = sheet.tile
  const sw = sheet.margin * 2 + sheet.columns * tw + (sheet.columns - 1) * sheet.spacing
  const sh = sheet.margin * 2 + sheet.rows * th + (sheet.rows - 1) * sheet.spacing
  const scale = Math.max(1, Math.floor(VIEW_W / sw)) || VIEW_W / sw
  const k = sw * scale > VIEW_W ? VIEW_W / sw : scale
  useEffect(() => {
    const c = ref.current
    if (!c) return
    c.width = Math.round(sw * k)
    c.height = Math.round(sh * k)
    const ctx = c.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.drawImage(sheet.image, 0, 0, sw, sh, 0, 0, c.width, c.height)
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    for (let x = 0; x <= sheet.columns; x++) {
      const px = Math.round((sheet.margin + x * (tw + sheet.spacing)) * k) + 0.5
      ctx.beginPath()
      ctx.moveTo(px, 0)
      ctx.lineTo(px, c.height)
      ctx.stroke()
    }
    for (let y = 0; y <= sheet.rows; y++) {
      const py = Math.round((sheet.margin + y * (th + sheet.spacing)) * k) + 0.5
      ctx.beginPath()
      ctx.moveTo(0, py)
      ctx.lineTo(c.width, py)
      ctx.stroke()
    }
    if (drag) {
      const x0 = Math.min(drag.a[0], drag.b[0])
      const y0 = Math.min(drag.a[1], drag.b[1])
      const x1 = Math.max(drag.a[0], drag.b[0])
      const y1 = Math.max(drag.a[1], drag.b[1])
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 2
      ctx.strokeRect((sheet.margin + x0 * (tw + sheet.spacing)) * k + 1, (sheet.margin + y0 * (th + sheet.spacing)) * k + 1, (x1 - x0 + 1) * (tw + sheet.spacing) * k - 2, (y1 - y0 + 1) * (th + sheet.spacing) * k - 2)
      ctx.lineWidth = 1
    }
  }, [sheet, drag, k, sw, sh, tw, th])
  const cellAt = (e: React.PointerEvent): [number, number] => {
    const r = (e.target as HTMLCanvasElement).getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) / k - sheet.margin) / (tw + sheet.spacing))
    const y = Math.floor(((e.clientY - r.top) / k - sheet.margin) / (th + sheet.spacing))
    return [Math.max(0, Math.min(sheet.columns - 1, x)), Math.max(0, Math.min(sheet.rows - 1, y))]
  }
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-line bg-app">
      <canvas
        ref={ref}
        data-testid="tile-sheet-grid"
        className="block cursor-crosshair [image-rendering:pixelated]"
        onPointerDown={(e) => {
          ;(e.target as HTMLCanvasElement).setPointerCapture(e.pointerId)
          const c = cellAt(e)
          setDrag({ a: c, b: c })
        }}
        onPointerMove={(e) => drag && setDrag({ a: drag.a, b: cellAt(e) })}
        onPointerUp={() => {
          if (!drag) return
          const x0 = Math.min(drag.a[0], drag.b[0])
          const y0 = Math.min(drag.a[1], drag.b[1])
          onPick(x0, y0, Math.abs(drag.b[0] - drag.a[0]) + 1, Math.abs(drag.b[1] - drag.a[1]) + 1)
          setDrag(null)
        }}
      />
    </div>
  )
}
