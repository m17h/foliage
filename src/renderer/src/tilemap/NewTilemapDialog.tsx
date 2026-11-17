/**
 * "New tilemap": pick a starting map (a meadow, a village, a dungeon, hills
 * for a platformer...), see it, and create it already painted, decorated
 * and dressed, as a base to paint further. Size, look and variation are
 * the only choices; everything else can be changed later.
 */
import { useEffect, useState } from 'react'
import { Dices } from 'lucide-react'
import { create } from 'zustand'
import { generateMap, STARTS, type StartId } from '@shared/tilemap/generate'
import { MapResolver } from '@shared/tilemap/autotile'
import { builtinAtlas } from '@shared/tilemap/art/atlas'
import { renderMap } from '@shared/tilemap/render'
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'
import { Button, Dialog, DialogContent, Field, IconButton, NumberField, SegmentedControl, Select, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { sceneStore } from '@/store/scene'
import { requestBuiltinAtlas } from '@runtime/tilemap/atlas-cache'
import { createTilemap, sceneLook } from './actions'

interface DialogState {
  open: boolean
  show(): void
  hide(): void
}

export const useNewTilemapDialog = create<DialogState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}))

export function newTilemap(): void {
  useNewTilemapDialog.getState().show()
}

/** Side view: how rough the ground is (the generator's 0..1 knob). */
const GROUNDS = [
  { value: '0.2', label: 'Gentle', tooltip: 'Long runs and ramps, few jumps' },
  { value: '0.5', label: 'Varied', tooltip: 'Runs, ramps, some ledges and pits' },
  { value: '0.85', label: 'Rough', tooltip: 'More ledges, pits and jumps' },
]

const SIZES = [
  { value: '0.5', label: 'Small' },
  { value: '1', label: 'Medium' },
  { value: '2', label: 'Large' },
  { value: '4', label: 'Huge' },
]

function sceneView(): TilemapView {
  const g = sceneStore.getState().doc?.gravity
  return g && Math.abs(g[1]) > 0.01 ? 'side' : 'top'
}

function preview(start: StartId, seed: number, look: TilemapLook, rough: number, edges: boolean): string {
  const { doc, data } = generateMap({ start, seed, look, rough, edges })
  const resolver = new MapResolver(doc, { atlases: [builtinAtlas(look, doc.view)] })
  const cell = Math.max(1, Math.floor(200 / Math.max(doc.size[0], doc.size[1])))
  const img = renderMap(doc, data, resolver, { cell, background: [24, 26, 31] })
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  return canvas.toDataURL()
}

export function NewTilemapDialog() {
  const open = useNewTilemapDialog((s) => s.open)
  const hide = useNewTilemapDialog((s) => s.hide)
  const [view, setView] = useState<TilemapView>('top')
  const [start, setStart] = useState<StartId>('meadow')
  const [seed, setSeed] = useState(() => 1 + Math.floor(Math.random() * 9999))
  const [size, setSize] = useState('1')
  const [look, setLook] = useState<TilemapLook>('classic')
  const [ground, setGround] = useState('0.5')
  const [ends, setEnds] = useState<'walls' | 'open'>('walls')
  const [busy, setBusy] = useState(false)
  const [previews, setPreviews] = useState<Partial<Record<string, string>>>({})

  // Opening: the scene's kind (top-down or side by gravity) and its camera's look.
  useEffect(() => {
    if (!open) return
    const v = sceneView()
    setView(v)
    setLook(sceneLook())
    setStart(v === 'side' ? 'hills' : 'meadow')
  }, [open])

  const starts = STARTS.filter((s) => s.view === view && s.id !== 'blank')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setPreviews({})
    const queue = [...starts.map((s) => s.id)]
    const next = () => {
      const item = queue.shift()
      if (!item || cancelled) return
      try {
        const url = preview(item, seed, look, Number(ground), ends === 'walls')
        setPreviews((p) => ({ ...p, [item]: url }))
      } catch (error) {
        console.warn('tilemap preview', error)
      }
      setTimeout(next, 0)
    }
    // The pictures need the look's atlas (built in a worker or kept from an earlier session).
    void requestBuiltinAtlas(look, view).then(() => {
      if (!cancelled) setTimeout(next, 30)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seed, look, view, ground, ends])

  const info = STARTS.find((s) => s.id === start)
  const k = Number(size)
  const dims: [number, number] | undefined = info ? [Math.max(16, Math.round(info.size[0] * Math.sqrt(k))), Math.max(16, Math.round(info.size[1] * Math.sqrt(k)))] : undefined

  const make = async () => {
    setBusy(true)
    try {
      await createTilemap({ start, seed, look, size: dims, ...(view === 'side' ? { rough: Number(ground), edges: ends === 'walls' } : {}) })
      hide()
    } catch (error) {
      toast.error('Could not make the tilemap', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && hide()}>
      <DialogContent
        title="New tilemap"
        description="Pick a starting map. It comes painted and decorated; paint it from there."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={hide} data-testid="new-tilemap-cancel">
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void make()} data-testid="new-tilemap-create">
              Create tilemap
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <SegmentedControl
            value={view}
            onValueChange={(v) => {
              setView(v as TilemapView)
              setStart(v === 'side' ? 'hills' : 'meadow')
            }}
            options={[
              { value: 'top', label: 'Top-down' },
              { value: 'side', label: 'Side view' },
            ]}
          />
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Starting map">
            {starts.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={start === s.id}
                data-testid={`new-tilemap-${s.id}`}
                onClick={() => setStart(s.id)}
                className={cn('flex flex-col overflow-hidden rounded-lg border text-left transition-colors', start === s.id ? 'border-accent bg-active' : 'border-line hover:border-line-strong')}
              >
                <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-app">
                  {previews[s.id] ? <img src={previews[s.id]} alt="" className="max-h-full max-w-full [image-rendering:pixelated]" /> : null}
                </span>
                <span className="px-2 pt-1.5 text-sm font-medium text-fg">{s.name}</span>
                <span className="px-2 pb-2 text-xs leading-4 text-fg-subtle">{s.description}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-x-6 gap-y-2 [--field-label-width:64px]">
            <Field label="Size">
              <Select value={size} onValueChange={setSize} options={SIZES.map((o) => ({ ...o, label: `${o.label}${info ? `, ${Math.round(info.size[0] * Math.sqrt(Number(o.value)))} x ${Math.round(info.size[1] * Math.sqrt(Number(o.value)))}` : ''}` }))} />
            </Field>
            <Field label="Look">
              <SegmentedControl
                value={look}
                onValueChange={(v) => setLook(v as TilemapLook)}
                options={[
                  { value: 'classic', label: 'Classic', tooltip: '16-pixel tiles: bold, old-school' },
                  { value: 'rich', label: 'Rich', tooltip: '32-pixel tiles: more detail' },
                ]}
              />
            </Field>
            <Field label="Variation">
              <div className="flex flex-1 items-center gap-1.5">
                <NumberField aria-label="Seed" value={seed} min={1} max={999999} step={1} precision={0} onChange={(v) => setSeed(Math.max(1, Math.round(v)))} className="flex-1" />
                <IconButton label="Another one" icon={Dices} onClick={() => setSeed(1 + Math.floor(Math.random() * 999999))} />
              </div>
            </Field>
          </div>
          {view === 'side' ? (
            <div className="grid grid-cols-3 gap-x-6 gap-y-2 [--field-label-width:64px]">
              <Field label="Ground">
                <SegmentedControl value={ground} onValueChange={setGround} options={GROUNDS} />
              </Field>
              <Field label="Ends">
                <SegmentedControl
                  value={ends}
                  onValueChange={(v) => setEnds(v as 'walls' | 'open')}
                  options={[
                    { value: 'walls', label: 'Walls', tooltip: 'Walls at both ends: the player can not run off the map' },
                    { value: 'open', label: 'Open', tooltip: 'No walls at the ends' },
                  ]}
                />
              </Field>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
