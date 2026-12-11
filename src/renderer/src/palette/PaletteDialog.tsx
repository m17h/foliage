/**
 * "Game palette": the colors of the built-in tiles and 2D kit things in
 * every scene of the game (shared/kit2d/palette.ts). Pick a mood to start
 * from, then change any group's color (grass, leaves, paths, stone...);
 * More holds saturation, brightness, the light's tint and the ground art.
 * The picture shows the choice on a piece of map with a house; the world
 * behind follows too. Save writes art/palette.json; Cancel changes nothing.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, ColorField, Dialog, DialogContent, Field, More, SegmentedControl, Slider, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { requestBuiltinAtlas } from '@runtime/tilemap/atlas-cache'
import { generateMap } from '@shared/tilemap/generate'
import { MapResolver } from '@shared/tilemap/autotile'
import { renderMap } from '@shared/tilemap/render'
import { builtinAtlas } from '@shared/tilemap/art/atlas'
import { kitSheetAsync } from '@shared/kit2d/catalog'
import { groupColor, PALETTE_GROUPS, PALETTE_PRESETS, PaletteDocSchema, paletteKey, presetDoc, type PaletteDoc } from '@shared/kit2d/palette'
import { cancelPalettePreview, closePaletteDialog, paletteStore, previewPalette, savePalette } from './store'

/** The swatches a preset card shows. */
const CARD_GROUPS = ['grass', 'leaves', 'earth', 'stone', 'water', 'roofs']

/** A piece of a meadow (grass, a path, water with a shore), found once. */
const SAMPLE = (() => {
  let memo: { region: { x: number; y: number; w: number; h: number }; start: ReturnType<typeof generateMap> } | null = null
  return () => {
    if (memo) return memo
    const start = generateMap({ start: 'village', seed: 11, look: 'rich', size: [64, 48] })
    const { doc, data } = start
    const w = 18
    const h = 9
    let best = { x: 0, y: 0, score: -1 }
    for (let y = 0; y + h <= doc.size[1]; y += 2) for (let x = 0; x + w <= doc.size[0]; x += 2) {
      const seen = new Set<number>()
      for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) seen.add(data.get(0, xx, yy))
      const score = seen.size * 10 - Math.abs(x + w / 2 - doc.size[0] / 2) * 0.05
      if (score > best.score) best = { x, y, score }
    }
    memo = { region: { x: best.x, y: best.y, w, h }, start }
    return memo
  }
})()

async function drawSample(canvas: HTMLCanvasElement): Promise<void> {
  const key = paletteKey()
  await requestBuiltinAtlas('rich', 'top')
  if (key !== paletteKey()) return
  const { region, start } = SAMPLE()
  const resolver = new MapResolver(start.doc, { atlases: [builtinAtlas('rich', 'top')] })
  const img = renderMap(start.doc, start.data, resolver, { region, cell: 32 })
  canvas.width = img.width
  canvas.height = img.height
  const g = canvas.getContext('2d')!
  g.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  // A cottage and a barrel in the same palette, standing on it.
  for (const [id, fx, fy] of [['cottage', 0.3, 0.8], ['barrel', 0.52, 0.86], ['oak', 0.82, 0.92]] as const) {
    const sheet = await kitSheetAsync({ look: 'rich', view: 'top', id })
    if (key !== paletteKey()) return
    const f = sheet.frame
    const fw = f.width
    const fh = f.height
    const tmp = document.createElement('canvas')
    tmp.width = sheet.image.width
    tmp.height = sheet.image.height
    tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(sheet.image.data), sheet.image.width, sheet.image.height), 0, 0)
    g.imageSmoothingEnabled = false
    g.drawImage(tmp, 0, 0, fw, fh, Math.round(img.width * fx - f.ox), Math.round(img.height * fy - f.oy), fw, fh)
  }
}

export function PaletteDialog() {
  const open = paletteStore((s) => s.dialogOpen)
  const saved = paletteStore((s) => s.saved)
  const [draft, setDraft] = useState<PaletteDoc>(() => saved ?? presetDoc('storybook'))
  const [busy, setBusy] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)

  // Opening: start from what the file says (or a gentle preset for a game without one).
  useEffect(() => {
    if (!open) return
    setDraft(paletteStore.getState().saved ?? presetDoc('storybook'))
  }, [open])

  // The world behind and the picture follow the draft (after a short pause while dragging a color).
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      previewPalette(draft)
      if (canvas.current) void drawSample(canvas.current).catch((error) => console.warn('palette preview', error))
    }, 180)
    return () => clearTimeout(timer)
  }, [open, draft])

  const close = (keep: boolean) => {
    if (!keep) cancelPalettePreview()
    closePaletteDialog()
  }

  const save = async () => {
    setBusy(true)
    try {
      if (!(await savePalette(PaletteDocSchema.parse(draft)))) throw new Error('The file could not be written.')
      close(true)
      toast.success('Palette saved', { description: 'Built-in tiles and 2D kit things now use it in every scene.' })
    } catch (error) {
      toast.error('Could not save the palette', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  const set = (patch: Partial<PaletteDoc>) => setDraft((d) => ({ ...d, ...patch }))
  const setColor = (group: string, hex: string) => setDraft((d) => ({ ...d, colors: { ...d.colors, [group]: hex } }))
  const swatches = useMemo(() => Object.fromEntries(PALETTE_PRESETS.map((p) => [p.id, CARD_GROUPS.map((g) => groupColor(presetDoc(p.id), PALETTE_GROUPS.find((x) => x.id === g)!))])), [])
  const changedMore = (draft.saturation ?? 1) !== 1 || !!draft.brightness || !!draft.tint || draft.tiles === 'classic'

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && close(false)}>
      <DialogContent
        title="Game palette"
        description="The colors of the built-in tiles and 2D kit things in every scene, so the whole world looks drawn by one hand."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => close(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void save()} loading={busy} data-testid="palette-save">
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4" data-testid="palette-dialog">
          <canvas ref={canvas} className="h-auto w-full rounded border border-line [image-rendering:pixelated]" aria-label="Preview" />
          <div className="grid grid-cols-3 gap-2">
            {PALETTE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                title={p.description}
                onClick={() => setDraft({ ...presetDoc(p.id), ...(draft.tiles ? { tiles: draft.tiles } : {}) })}
                className={cn('flex flex-col gap-1 rounded border px-2 py-1.5 text-left text-xs hover:bg-hover', draft.preset === p.id ? 'border-accent' : 'border-line')}
              >
                <span className="flex gap-0.5">
                  {swatches[p.id]!.map((hex, i) => (
                    <span key={i} className="h-3 flex-1 rounded-sm" style={{ background: hex }} />
                  ))}
                </span>
                <span className="text-fg">{p.name}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            {PALETTE_GROUPS.map((g) => (
              <Field key={g.id} label={g.name}>
                <ColorField value={draft.colors[g.id] ?? groupColor(draft, g)} onChange={(hex) => setColor(g.id, hex)} aria-label={g.name} />
              </Field>
            ))}
          </div>
          <More id="palette.dialog" changed={changedMore}>
            <Field label="Saturation">
              <Slider value={draft.saturation ?? 1} min={0} max={2} step={0.01} withInput marks={[1]} onChange={(v) => set({ saturation: v })} onReset={() => set({ saturation: undefined })} />
            </Field>
            <Field label="Brightness">
              <Slider value={draft.brightness ?? 0} min={-1} max={1} step={0.01} withInput marks={[0]} onChange={(v) => set({ brightness: v })} onReset={() => set({ brightness: undefined })} />
            </Field>
            <Field label="Light tint" hint="Every world color drawn a little toward the light of the place.">
              <div className="flex items-center gap-2">
                <ColorField value={draft.tint ?? '#ffd9a0'} onChange={(hex) => set({ tint: hex, tintAmount: draft.tintAmount ?? 0.1 })} aria-label="Light tint" />
                <Slider value={draft.tint ? (draft.tintAmount ?? 0.1) : 0} min={0} max={0.5} step={0.01} withInput onChange={(v) => set({ tint: draft.tint ?? '#ffd9a0', tintAmount: v })} onReset={() => set({ tint: undefined, tintAmount: undefined })} />
              </div>
            </Field>
            <Field label="Ground art">
              <SegmentedControl
                value={draft.tiles ?? 'painted'}
                onValueChange={(v) => set({ tiles: v === 'classic' ? 'classic' : undefined })}
                options={[
                  { value: 'painted', label: 'Painted', tooltip: 'Crafted ground: grass clumps, warm pebbles, laid cobbles, leafy crowns' },
                  { value: 'classic', label: 'Classic', tooltip: 'The ground as tile maps were drawn before palettes' },
                ]}
              />
            </Field>
          </More>
        </div>
      </DialogContent>
    </Dialog>
  )
}
