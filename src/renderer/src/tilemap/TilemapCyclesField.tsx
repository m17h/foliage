/**
 * A tile map's color cycles (the Tilemap section's More; shared/color-cycle.ts):
 * colors of its tiles that move along a ramp over time, so water and lava
 * flow without extra frames. Colors are picked from the tiles the map uses;
 * "Flowing water" and "Glowing lava" start from the built-in tiles' own
 * colors. Saved in the map file (`cycles`), one undo step per change.
 */
import { useEffect, useState } from 'react'
import { Waves } from 'lucide-react'
import { colorCycle, type ColorCycle } from '@shared/color-cycle'
import type { TilemapDoc } from '@shared/tilemap/format'
import type { TileAtlas } from '@shared/tilemap/art/atlas'
import { tonesOf } from '@shared/tilemap/art/ground'
import { tileLook } from '@shared/tilemap/look'
import { requestBuiltinAtlas } from '@runtime/tilemap/atlas-cache'
import { Button } from '@/components/ui'
import { CyclesField, type PickerArt } from '@/color-cycles/CyclesField'
import { pushWorldStep } from '@/terrain/store'
import { getTilemap, tilemapDocChanged } from './store'

/** Sets a map's cycles without an undo step (live drags). */
function setCycles(file: string, cycles: ColorCycle[] | undefined): void {
  const m = getTilemap(file)
  if (!m) return
  const { cycles: _old, ...rest } = m.doc
  m.doc = cycles?.length ? { ...rest, cycles } : rest
  tilemapDocChanged(file)
}

/** Sets a map's color cycles. One undo step (`before`: the value a drag started from). */
export function setTilemapCycles(file: string, cycles: ColorCycle[] | undefined, label = 'Color cycles', drag?: { before: ColorCycle[] | undefined }): void {
  const map = getTilemap(file)
  if (!map) return
  const old = drag ? drag.before : map.doc.cycles
  if (JSON.stringify(old ?? []) === JSON.stringify(cycles ?? []) && JSON.stringify(map.doc.cycles ?? []) === JSON.stringify(cycles ?? [])) return
  setCycles(file, cycles)
  pushWorldStep(file, label, { undo: () => setCycles(file, old), redo: () => setCycles(file, cycles) })
}

/** One picture per terrain the map uses (built-in ones), side by side, for the eyedropper. */
function terrainArt(doc: TilemapDoc, atlas: TileAtlas): PickerArt | null {
  const pics: number[] = []
  for (const t of doc.terrains) {
    const source = t.source ?? t.id
    if (source.includes('#')) continue
    const p = atlas.terrains.get(source)
    if (!p) continue
    const pic = p.full[0] ?? p.variants[0] ?? p.face[0]?.[0] ?? (p.single >= 0 ? p.single : undefined)
    if (pic !== undefined && pic >= 0) pics.push(pic)
  }
  if (!pics.length) return null
  const slots = pics.slice(0, 18).map((pic) => atlas.slots[atlas.pics[pic]!.frames[0]!]!)
  const gap = 2
  const columns = Math.min(6, slots.length)
  const cell = Math.max(...slots.map((s) => Math.max(s.w, s.h)))
  const rows = Math.ceil(slots.length / columns)
  const width = columns * cell + (columns - 1) * gap
  const height = rows * cell + (rows - 1) * gap
  const data = new Uint8ClampedArray(width * height * 4)
  slots.forEach((s, i) => {
    const ox = (i % columns) * (cell + gap)
    const oy = Math.floor(i / columns) * (cell + gap)
    for (let y = 0; y < s.h; y++) {
      const from = ((s.y + y) * atlas.width + s.x) * 4
      data.set(atlas.pixels.subarray(from, from + s.w * 4), ((oy + y) * width + ox) * 4)
    }
  })
  return { width, height, data }
}

/** A color halfway to glowing hot orange. */
const hotter = (c: readonly number[]) => [255, 176, 48].map((hot, i) => Math.round(c[i]! + (hot - c[i]!) * 0.5))

/**
 * Ready-made cycles from the built-in tiles' own colors: shimmering water
 * (its glints and light patches run along the water's tones) and glowing lava
 * (its orange swells to a hotter one and back, unevenly, like a living surface; its own light tone is
 * too pale to swell to: the whole pool would turn beige).
 */
function presets(doc: TilemapDoc): { label: string; cycle: ColorCycle }[] {
  const uses = (id: string) => doc.terrains.some((t) => (t.source ?? t.id) === id)
  const out: { label: string; cycle: ColorCycle }[] = []
  const hex = (c: readonly number[]) => `#${[c[0]!, c[1]!, c[2]!].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  const look = tileLook(doc.look)
  if (uses('water') || uses('side-water')) {
    const c = tonesOf(look, 'water')
    out.push({ label: 'Shimmering water', cycle: colorCycle({ name: 'water', colors: [hex(c.half), hex(c.light)], speed: 1.5, mode: 'back-and-forth', unevenness: 0.4, smooth: true }) })
  }
  if (uses('deep-water')) {
    const c = tonesOf(look, 'water-deep')
    out.push({ label: 'Shimmering deep water', cycle: colorCycle({ name: 'deep water', colors: [hex(c.half), hex(c.light)], speed: 1.2, mode: 'back-and-forth', unevenness: 0.4, smooth: true }) })
  }
  if (uses('lava')) {
    const c = tonesOf(look, 'lava')
    out.push({ label: 'Glowing lava', cycle: colorCycle({ name: 'lava', colors: [hex(c.base), hex(hotter(c.base))], speed: 2, mode: 'back-and-forth', unevenness: 0.5, smooth: true }) })
  }
  return out.filter((p) => new Set(p.cycle.colors).size >= 2)
}

export function TilemapCyclesField({ file, doc, fixed }: { file: string; doc: TilemapDoc; fixed: readonly ColorCycle[] }) {
  const [art, setArt] = useState<PickerArt | null>(null)
  const terrainKey = doc.terrains.map((t) => t.source ?? t.id).join(',')
  useEffect(() => {
    let live = true
    void requestBuiltinAtlas(doc.look, doc.view).then((atlas) => {
      if (live) setArt(terrainArt(doc, atlas))
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.look, doc.view, terrainKey])
  const own = doc.cycles ?? []
  const [dragFrom, setDragFrom] = useState<{ before: ColorCycle[] | undefined } | undefined>(undefined)
  const missing = presets(doc).filter((p) => !own.some((c) => c.name === p.cycle.name))
  return (
    <>
      <CyclesField
        hint="Colors of the tiles that move along a ramp over time, so water and lava flow without extra frames"
        fixed={fixed}
        fixedNote="Comes with the tileset file"
        own={own}
        art={art}
        edit={{
          commit: (next) => setTilemapCycles(file, next.length ? next : undefined),
          begin: () => setDragFrom({ before: getTilemap(file)?.doc.cycles }),
          live: (next) => setCycles(file, next),
          end: (next) => {
            setTilemapCycles(file, next.length ? next : undefined, 'Color cycles', dragFrom)
            setDragFrom(undefined)
          },
        }}
      />
      {missing.length ? (
        <div className="flex flex-wrap gap-1 pl-[var(--field-label-width,80px)]">
          {missing.map((p) => (
            <Button key={p.label} size="sm" variant="ghost" icon={Waves} onClick={() => setTilemapCycles(file, [...own, p.cycle], p.label)}>
              {p.label}
            </Button>
          ))}
        </div>
      ) : null}
    </>
  )
}
