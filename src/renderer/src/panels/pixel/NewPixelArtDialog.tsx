/**
 * "New pixel art…": a small dialog (name, what it is for, size, style,
 * view) that creates a `*.pixel.json` document through the same path as the
 * AI's `pixel_create` and opens it in the Pixel Studio.
 */
import { useEffect, useMemo, useState } from 'react'
import { byUser } from '@/engine-rpc/origin'
import { create } from 'zustand'
import { BUILTIN_PALETTES, builtinPalette } from '@shared/pixel/palettes'
import { TEXTURE_KINDS, type TextureKind } from '@shared/pixel/tiles'
import { EFFECT_KINDS, type EffectKind } from '@shared/pixel/fx'
import { pixelCraftHandlers } from '@/engine-rpc/pixel-craft-handlers'
import { defaultPixelStyle } from '@shared/art-guide'
import { readProjectText } from '@/lib/project-files'
import { BUILTIN_STYLES } from '@shared/pixel/styles'
import { Button, Dialog, DialogContent, Field, Input, NumberField, SegmentedControl, Select, toast } from '@/components/ui'
import { pixelHandlers } from '@/engine-rpc/pixel-handlers'
import { pixelStore } from '@/store/pixel'
import { useProjectStore } from '@/store/project'
import { friendlyError } from './actions'
import { openPixelStudio } from './studio-store'

interface NewArtState {
  folder: string | null
  open(folder?: string): void
  close(): void
}

export const useNewPixelArt = create<NewArtState>((set) => ({
  folder: null,
  open: (folder = 'art') => set({ folder }),
  close: () => set({ folder: null }),
}))

/** Shows the "New pixel art" dialog; the document goes into `folder` (default "art"). */
export function newPixelArt(folder?: string): void {
  useNewPixelArt.getState().open(folder || 'art')
}

type Kind = 'item' | 'character' | 'tile' | 'custom'
type Start = 'blank' | 'texture' | 'tiles' | 'effect'

const START_HINTS: Record<Start, string> = {
  blank: 'Draw it yourself, or ask the AI once it is open.',
  texture: 'A seamless texture plus variants as frames, so large areas don’t show a repeating pattern.',
  tiles: 'Every edge and corner piece of a terrain, ready for painting levels (a layout file comes with it).',
  effect: 'A ready animated effect you can redraw or polish.',
}

/** The palette ramp a material is made from (by name, else the first ramp). */
export function rampFor(texture: TextureKind, palette: string | undefined): string | undefined {
  const ramps = builtinPalette(palette ?? 'meadow')?.ramps.map((r) => r.name) ?? []
  const wanted: Record<TextureKind, string[]> = {
    grass: ['leaf', 'grass', 'green', 'moss'],
    dirt: ['wood', 'dirt', 'earth', 'brown', 'soil'],
    stone: ['stone', 'rock', 'gray', 'grey'],
    sand: ['sand', 'gold', 'yellow'],
    water: ['sky', 'water', 'blue', 'sea'],
    bricks: ['red', 'brick', 'clay', 'stone'],
    planks: ['wood', 'plank', 'brown'],
  }
  return wanted[texture].map((w) => ramps.find((r) => r.toLowerCase().includes(w))).find(Boolean) ?? ramps[0]
}
type View = 'side' | 'topdown' | 'isometric'

const PRESETS: Record<Exclude<Kind, 'custom'>, { label: string; sizes: [number, number][]; hint: string }> = {
  item: { label: 'Item', sizes: [[16, 16], [24, 24], [32, 32]], hint: 'Coins, keys, potions, icons' },
  character: { label: 'Character', sizes: [[16, 24], [24, 32], [32, 32], [32, 48], [48, 64]], hint: 'Heroes, enemies, people' },
  tile: { label: 'Tile', sizes: [[16, 16], [32, 32], [32, 16]], hint: 'Ground, walls, platforms' },
}

export function NewPixelArtDialog() {
  const folder = useNewPixelArt((s) => s.folder)
  const close = useNewPixelArt((s) => s.close)
  const project = useProjectStore((s) => s.project)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Kind>('character')
  const [size, setSize] = useState<[number, number]>([24, 32])
  const [style, setStyle] = useState('bright-platformer')
  const [suggestion, setSuggestion] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [view, setView] = useState<View>('side')
  const [busy, setBusy] = useState(false)
  const [start, setStart] = useState<Start>('blank')
  const [texture, setTexture] = useState<TextureKind>('grass')
  const [effect, setEffect] = useState<EffectKind>('slash')

  useEffect(() => {
    if (folder === null) return
    let active = true
    setName('')
    setBusy(false)
    setStart('blank')
    setLoading(true)
    void defaultPixelStyle(readProjectText).then((saved) => {
      if (!active) return
      setSuggestion(saved)
      setStyle(saved ?? 'bright-platformer')
      setLoading(false)
    })
    return () => { active = false }
  }, [folder, project?.path])

  const styleDef = BUILTIN_STYLES.find((s) => s.name === style)
  // A style suggests sizes and a view.
  useEffect(() => {
    if (!styleDef) return
    setView(styleDef.view)
    if (kind === 'character') setSize(styleDef.sizes.character)
    else if (kind === 'item') setSize([styleDef.sizes.item, styleDef.sizes.item])
    else if (kind === 'tile') setSize(styleDef.sizes.tile)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, kind])

  const options = useMemo(
    () => [
      { group: 'Styles (palette, light and drawing rules)', options: BUILTIN_STYLES.map((s) => ({ value: s.name, label: s.description.split(':')[0]! })) },
      { group: 'Palettes only', options: BUILTIN_PALETTES.map((p) => ({ value: `palette:${p.name}`, label: `${p.name} (${p.colors.length} colors)` })) },
    ],
    [],
  )

  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const path = `${folder ? `${folder.replace(/\/+$/, '')}/` : ''}${slug || 'untitled'}.pixel.json`
  const exists = pixelStore.getState().paths.includes(path)

  const create = async () => {
    if (!slug || exists || loading) return
    setBusy(true)
    try {
      const isPalette = style.startsWith('palette:')
      const notes = view !== (styleDef?.view ?? 'side') || isPalette ? `View ${view}.` : undefined
      if (start !== 'blank') {
        // Generators from the pixel core (the AI's pixel_generate), with this dialog's style and size.
        const look = isPalette ? { palette: style.slice(8) } : { style }
        const ramp = rampFor(texture, isPalette ? style.slice(8) : (styleDef?.palette as string | undefined)) ?? 'ramp'
        const tile = Math.max(8, Math.min(64, size[0]))
        if (start === 'texture') await pixelCraftHandlers['pixel.generate'](byUser({ kind: 'texture', path, ...look, texture, ramp, size: tile }))
        else if (start === 'effect') await pixelCraftHandlers['pixel.generate'](byUser({ kind: 'effect', path, ...look, effect, size: Math.max(16, Math.min(128, size[0])) }))
        else if (view === 'isometric') await pixelCraftHandlers['pixel.generate'](byUser({ kind: 'iso-ground', path, ...look, tile: tile % 2 ? tile + 1 : tile, fill: { texture, ramp } }))
        else await pixelCraftHandlers['pixel.generate'](byUser({ kind: 'autotile', path, ...look, tile, view: view === 'side' ? 'side' : 'topdown', fill: { texture, ramp } }))
        close()
        openPixelStudio(path)
        return
      }
      await pixelHandlers['pixel.create']({
        path,
        width: size[0],
        height: size[1],
        ...(isPalette ? { palette: style.slice(8) } : { style }),
        layers: ['Art'],
        ...(notes ? { notes } : {}),
        ...(kind === 'tile' ? { pivot: [0.5, 0.5] as [number, number] } : {}),
        mustBeNew: true,
      })
      close()
      openPixelStudio(path)
    } catch (err) {
      toast.error('Couldn’t create the picture', { description: friendlyError(err) })
      setBusy(false)
    }
  }

  return (
    <Dialog open={folder !== null && !!project} onOpenChange={(open) => !open && close()}>
      <DialogContent
        title="New pixel art"
        description="A picture you can draw and animate, here and with the AI. It becomes a sprite sheet the game can use."
        size="md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" loading={busy} disabled={!slug || exists || loading} onClick={() => void create()}>
              Create and open
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-3 [--field-label-width:88px]"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <Field label="Name" hint={exists ? `${path} exists already. Pick another name.` : slug ? path : 'For example “hero”, “coin” or “grass”.'}>
            <Input size="sm" autoFocus value={name} placeholder="hero" aria-label="Name" invalid={exists} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="It’s for">
            <SegmentedControl<Kind>
              size="sm"
              fullWidth
              aria-label="What it is for"
              value={kind}
              onValueChange={setKind}
              options={[
                { value: 'character', label: 'Character', tooltip: PRESETS.character.hint },
                { value: 'item', label: 'Item', tooltip: PRESETS.item.hint },
                { value: 'tile', label: 'Tile', tooltip: PRESETS.tile.hint },
                { value: 'custom', label: 'Other' },
              ]}
            />
          </Field>
          <Field label="Size" hint="In pixels. Small is normal for pixel art: a 32 pixel hero is already detailed.">
            <div className="flex flex-wrap items-center gap-1.5">
              {kind !== 'custom'
                ? PRESETS[kind].sizes.map(([w, h]) => (
                    <Button key={`${w}x${h}`} size="sm" variant={size[0] === w && size[1] === h ? 'primary' : 'secondary'} onClick={() => setSize([w, h])}>
                      {w} × {h}
                    </Button>
                  ))
                : null}
              <span className="w-16">
                <NumberField value={size[0]} min={1} max={1024} step={1} precision={0} aria-label="Width" onChange={(v) => setSize([Math.round(v), size[1]])} />
              </span>
              <span className="text-xs text-fg-subtle">×</span>
              <span className="w-16">
                <NumberField value={size[1]} min={1} max={1024} step={1} precision={0} aria-label="Height" onChange={(v) => setSize([size[0], Math.round(v)])} />
              </span>
            </div>
          </Field>
          <Field label="Look" hint={styleDef ? styleDef.rules[0] : 'Only the colors; no drawing rules.'}>
            <div className="flex flex-col gap-1.5">
              <Select value={style} disabled={loading} onValueChange={setStyle} options={options} aria-label="Style or palette" />
              {suggestion && <span data-testid="direction-suggestion" className="text-xs text-fg-muted">
                {suggestion === style ? 'From Art direction' : 'Override for this picture only'}
              </span>}
            </div>
          </Field>
          <Field label="Seen from">
            <SegmentedControl<View>
              size="sm"
              fullWidth
              aria-label="View"
              value={view}
              onValueChange={setView}
              options={[
                { value: 'side', label: 'The side', tooltip: 'Platformers' },
                { value: 'topdown', label: 'Above', tooltip: 'Top-down and old-school RPGs (16 px tile guides)' },
                { value: 'isometric', label: 'Isometric', tooltip: 'City builders and tactics games (2:1 guides)' },
              ]}
            />
          </Field>
          <Field label="Start with" hint={START_HINTS[start]}>
            <div className="flex flex-col gap-1.5">
              <SegmentedControl<Start>
                size="sm"
                fullWidth
                aria-label="Start with"
                value={start}
                onValueChange={setStart}
                options={[
                  { value: 'blank', label: 'Empty', tooltip: 'An empty canvas' },
                  { value: 'texture', label: 'Texture', tooltip: 'A seamless ground or wall texture with variants' },
                  { value: 'tiles', label: 'Tile set', tooltip: view === 'isometric' ? 'Isometric ground tiles' : 'Terrain tiles that join up automatically' },
                  { value: 'effect', label: 'Effect', tooltip: 'An animated effect: slash, explosion, sparkle…' },
                ]}
              />
              {start === 'texture' || start === 'tiles' ? (
                <Select<TextureKind> size="sm" aria-label="Material" value={texture} onValueChange={setTexture} options={TEXTURE_KINDS.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))} />
              ) : start === 'effect' ? (
                <Select<EffectKind> size="sm" aria-label="Effect" value={effect} onValueChange={setEffect} options={EFFECT_KINDS.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))} />
              ) : null}
            </div>
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  )
}
