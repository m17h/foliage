/**
 * The 2D kit picker (Add > Reusable objects > 2D kit…, Find "2D kit"):
 * every item of the kit in the scene's view, grouped (Nature, Village,
 * Indoors and dungeon, Items and pickups, Platformer pieces, Characters and
 * creatures), searchable, in the Classic or Rich look. Clicking places it in
 * the middle of the view; its menu paints it with the place brush or makes
 * a project copy to redraw. Thumbnails are stills drawn one per animation
 * frame, kept for the session.
 */
import { useEffect, useMemo, useState } from 'react'
import { Boxes, Brush, Compass, PaintbrushVertical, Plus } from 'lucide-react'
import { create } from 'zustand'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger, Dialog, DialogContent, SearchInput, SegmentedControl } from '@/components/ui'
import { cn } from '@/lib/cn'
import { KIT_CATEGORIES, KIT_CATEGORY_LABELS, type KitCategory } from '@shared/kit2d/item'
import { itemsForView, kit2dItem, kitStill, parseKitObjectPath, type KitLookId, type KitRef, type KitView } from '@shared/kit2d/catalog'
import { KIT_LOOKS } from '@shared/kit2d/looks'
import { usePlacing } from '@/world/placing-store'
import { worldViewport } from '@/world/viewport-tools'
import { ensureFeetSort, kitPathFor, makeOwnFromKit, placeKitItem, useKitLook, useSceneKit } from './actions'
import { useKitContactFiles } from './contact-files'

interface PickerState {
  open: boolean
  show(): void
  hide(): void
}

export const useKitPicker = create<PickerState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}))

/** Opens the 2D kit picker. */
export function openKitPicker(): void {
  useKitPicker.getState().show()
}

// --- thumbnails ---------------------------------------------------------------------------------

const thumbs = new Map<string, { url: string; w: number; h: number }>()
const listeners = new Set<() => void>()
const queue: KitRef[] = []
let pumping = false

const keyOf = (r: KitRef) => `${r.look}/${r.view}/${r.id}`

function pump(): void {
  if (pumping) return
  pumping = true
  const next = () => {
    const ref = queue.shift()
    if (!ref) {
      pumping = false
      return
    }
    const key = keyOf(ref)
    if (!thumbs.has(key)) {
      try {
        const still = kitStill(ref)
        const canvas = document.createElement('canvas')
        canvas.width = still.frame.width
        canvas.height = still.frame.height
        const ctx = canvas.getContext('2d')!
        const data = new ImageData(still.frame.width, still.frame.height)
        for (let y = 0; y < still.frame.height; y++) data.data.set(still.image.data.subarray(y * still.image.width * 4, y * still.image.width * 4 + still.frame.width * 4), y * still.frame.width * 4)
        ctx.putImageData(data, 0, 0)
        thumbs.set(key, { url: canvas.toDataURL(), w: still.frame.width, h: still.frame.height })
      } catch {
        thumbs.set(key, { url: '', w: 1, h: 1 })
      }
      for (const fn of listeners) fn()
    }
    requestAnimationFrame(next)
  }
  requestAnimationFrame(next)
}

/** A still picture of a kit item (pixel-sharp, scaled to fit). */
export function KitThumb({ kitRef, box, className }: { kitRef: KitRef; box: number; className?: string }) {
  const key = keyOf(kitRef)
  const [, bump] = useState(0)
  useEffect(() => {
    const fn = () => bump((n) => n + 1)
    listeners.add(fn)
    if (!thumbs.has(key) && !queue.some((r) => keyOf(r) === key)) {
      queue.push(kitRef)
      pump()
    }
    return () => void listeners.delete(fn)
  }, [key, kitRef])
  const thumb = thumbs.get(key)
  const url = thumb?.url
  // Whole-pixel zoom (crisp, and small things stay smaller than trees); big art shrinks to fit.
  const fit = thumb ? Math.min(box / thumb.w, box / thumb.h) : 1
  const zoom = fit >= 1 ? Math.min(3, Math.floor(fit)) : fit
  return (
    <span className={cn('flex shrink-0 items-end justify-center overflow-hidden', className)} style={{ width: box, height: box }}>
      {url && thumb ? <img src={url} alt="" draggable={false} className="[image-rendering:pixelated]" style={{ width: thumb.w * zoom, height: thumb.h * zoom }} /> : <Boxes size={Math.min(20, box * 0.4)} strokeWidth={1.5} aria-hidden className="m-auto text-fg-subtle" />}
    </span>
  )
}

/** Thumbnail for a 2D kit object path ("2D kit/rich/top/oak.object.json"), or null when the path is not one. */
export function kitThumbFor(path: string, box: number, className?: string) {
  const ref = parseKitObjectPath(path)
  return ref ? <KitThumb kitRef={ref} box={box} className={className} /> : null
}

// --- picker -------------------------------------------------------------------------------------

export function KitPicker() {
  useKitContactFiles()
  const open = useKitPicker((s) => s.open)
  const hide = useKitPicker((s) => s.hide)
  const scene = useSceneKit()
  const choose = useKitLook((s) => s.choose)
  const [query, setQuery] = useState('')
  const [look, setLook] = useState<KitLookId>(scene.look)
  useEffect(() => {
    if (open) {
      setQuery('')
      setLook(scene.look)
    }
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const view: KitView = scene.view
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items = itemsForView(view).filter((d) => !q || `${d.name} ${d.id} ${d.tags.join(' ')} ${KIT_CATEGORY_LABELS[d.category]}`.toLowerCase().includes(q))
    return KIT_CATEGORIES.map((c: KitCategory) => ({ category: c, items: items.filter((d) => d.category === c) })).filter((g) => g.items.length)
  }, [query, view])

  const place = (id: string, directions?: 8) => {
    hide()
    choose(look)
    void placeKitItem(id, { look, view, directions })
  }
  const brush = (id: string) => {
    hide()
    choose(look)
    ensureFeetSort(look)
    usePlacing.getState().openBrush([kitPathFor(id, { look, view })])
    void worldViewport()?.readyBrush()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : hide())}>
      <DialogContent title="2D kit" description={`Art drawn by Foliage, ${view === 'top' ? 'seen from above' : 'seen from the side'}. Click to place; right-click to paint or redraw.`} size="lg">
        <div className="mb-3 flex items-center gap-2">
          <SearchInput value={query} onValueChange={setQuery} placeholder="Search the kit (tree, fence, chest, slime…)" autoFocus className="min-w-0 flex-1" />
          <SegmentedControl
            value={look}
            onValueChange={(v) => setLook(v as KitLookId)}
            options={[
              { value: 'classic', label: 'Classic', tooltip: KIT_LOOKS.classic.description },
              { value: 'rich', label: 'Rich', tooltip: KIT_LOOKS.rich.description },
            ]}
          />
        </div>
        <div className="-mx-1 max-h-[62vh] overflow-y-auto px-1" data-testid="kit-picker">
          {groups.length === 0 ? <p className="py-6 text-center text-sm text-fg-muted">Nothing in the kit matches “{query}”.</p> : null}
          {groups.map(({ category, items }) => (
            <section key={category} className="mb-3">
              <h3 className="pb-1.5 text-2xs font-medium tracking-wide text-fg-subtle uppercase">{KIT_CATEGORY_LABELS[category]}</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
                {items.map((d) => (
                  <ContextMenu key={d.id}>
                    <ContextMenuTrigger asChild>
                      <button
                        type="button"
                        title={d.description ?? d.tags.join(', ')}
                        data-kit-item={d.id}
                        onClick={() => place(d.id)}
                        className="group flex min-w-0 flex-col overflow-hidden rounded-md border border-line text-left transition-colors duration-100 ease-out hover:border-line-strong focus-visible:border-accent focus-visible:outline-none"
                      >
                        <span className="flex h-[84px] items-end justify-center bg-[#3d5a37] p-1.5">
                          <KitThumb kitRef={{ look, view, id: d.id }} box={72} />
                        </span>
                        <span className="truncate bg-raised px-2 py-1 text-xs text-fg-muted group-hover:text-fg">{d.name}</span>
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuItem icon={Plus} onSelect={() => place(d.id)}>
                        Place in the world
                      </ContextMenuItem>
                      {d.facings && view === 'top' ? (
                        <ContextMenuItem icon={Compass} onSelect={() => place(d.id, 8)}>
                          Place, drawn in 8 directions
                        </ContextMenuItem>
                      ) : null}
                      <ContextMenuItem icon={PaintbrushVertical} onSelect={() => brush(d.id)}>
                        Paint with the place brush
                      </ContextMenuItem>
                      <ContextMenuItem
                        icon={Brush}
                        onSelect={() => {
                          hide()
                          void makeOwnFromKit({ look, view, id: d.id })
                        }}
                      >
                        Make my own from this…
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Name of a kit object path, for menus. */
export function kitItemName(path: string): string | null {
  const ref = parseKitObjectPath(path)
  return ref ? (kit2dItem(ref.id)?.name ?? null) : null
}
