/**
 * Add > Effect: every effect with a moving picture, grouped in plain words
 * (Fire, Smoke, Water, Magic, Nature, Impacts) plus the project's own
 * effects. Picking one places it in the middle of the view, on the ground,
 * playing. The same picker swaps the effect of a selected object.
 *
 * Thumbnails are short strips of frames rendered once per session by the
 * runtime (stage.ts) and played back by CSS, so the open picker costs no
 * GPU time; they are made one per animation frame so the dialog opens at
 * once.
 */
import { useEffect, useMemo, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { create } from 'zustand'
import { EFFECT_CATEGORIES, isEffectPath, type EffectCategory } from '@shared/effects/format'
import { builtinEffect, builtinEffectInfos, CATEGORY_LABELS } from '@shared/effects/library'
import { Dialog, DialogContent, SearchInput } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { getFileIndex } from '@/panels/assets/file-index'
import { renderThumbnailStrip } from './stage'
import { loadEffectFresh } from './effect-handlers'
import { addEffect } from './actions'

interface PickerState {
  open: boolean
  /** Replacing the effect of these objects instead of adding one. */
  onPick: ((ref: string) => void) | null
  show(onPick?: (ref: string) => void): void
  hide(): void
}

export const useEffectPicker = create<PickerState>((set) => ({
  open: false,
  onPick: null,
  show: (onPick) => set({ open: true, onPick: onPick ?? null }),
  hide: () => set({ open: false, onPick: null }),
}))

/** Opens the picker (Add > Effect…). */
export function openEffectPicker(onPick?: (ref: string) => void): void {
  useEffectPicker.getState().show(onPick)
}

const THUMB_W = 132
const THUMB_H = 92
const FRAMES = 14

interface Strip {
  url: string
  seconds: number
}

const strips = new Map<string, Strip>()
const listeners = new Set<() => void>()
const queue: { key: string; ref: string; pixel: boolean }[] = []
let pumping = false

function pump(): void {
  if (pumping) return
  pumping = true
  const next = async () => {
    const job = queue.shift()
    if (!job) {
      pumping = false
      return
    }
    if (!strips.has(job.key)) {
      try {
        const doc = job.ref.startsWith('builtin:') ? builtinEffect(job.ref.slice(8)) : (await loadEffectFresh(job.ref)).doc
        if (doc) strips.set(job.key, renderThumbnailStrip(doc, THUMB_W * 2, THUMB_H * 2, FRAMES, { pixel: job.pixel, pixelsPerUnit: 16 }))
      } catch {
        // A broken file shows its name without a picture.
      }
      for (const fn of listeners) fn()
    }
    requestAnimationFrame(() => void next())
  }
  requestAnimationFrame(() => void next())
}

/** A moving thumbnail of an effect (made once per session). */
function useStrip(ref: string, pixel: boolean): Strip | null {
  const key = `${ref}|${pixel ? 'p' : 's'}`
  const [, bump] = useState(0)
  useEffect(() => {
    const fn = () => bump((n) => n + 1)
    listeners.add(fn)
    if (!strips.has(key) && !queue.some((j) => j.key === key)) {
      queue.push({ key, ref, pixel })
      pump()
    }
    return () => void listeners.delete(fn)
  }, [key, ref, pixel])
  return strips.get(key) ?? null
}

const STYLE_ID = 'foliage-effect-strip'
function ensureStripStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `@keyframes foliage-effect-strip { from { background-position: 0% 0; } to { background-position: 100% 0; } }
@media (prefers-reduced-motion: reduce) { [data-effect-strip] { animation-play-state: paused !important; } }`
  document.head.appendChild(style)
}

export function EffectThumbnail({ effect, pixel, className }: { effect: string; pixel: boolean; className?: string }) {
  const strip = useStrip(effect, pixel)
  useEffect(ensureStripStyle, [])
  return (
    <span
      aria-hidden
      data-effect-strip=""
      className={cn('block bg-[#22262e]', pixel && '[image-rendering:pixelated]', className)}
      style={
        strip
          ? {
              backgroundImage: `url(${strip.url})`,
              backgroundSize: `${FRAMES * 100}% 100%`,
              animation: `foliage-effect-strip ${strip.seconds}s steps(${FRAMES - 1}, jump-none) infinite`,
            }
          : undefined
      }
    >
      {strip ? null : <Sparkles className="m-auto mt-[30%] size-4 text-fg-subtle" strokeWidth={1.75} />}
    </span>
  )
}

interface Item {
  ref: string
  name: string
  description: string
  group: string
  once: boolean
}

const GROUP_ORDER: string[] = [...EFFECT_CATEGORIES.filter((c) => c !== 'other').map((c) => CATEGORY_LABELS[c]), 'Your effects', CATEGORY_LABELS.other]

function useItems(): Item[] {
  const files = useProjectStore((s) => s.files)
  return useMemo(() => {
    const builtins: Item[] = builtinEffectInfos().map((e) => ({ ref: e.ref, name: e.name, description: e.description, group: CATEGORY_LABELS[e.category as EffectCategory], once: !e.loop }))
    const own: Item[] = getFileIndex(files)
      .all.filter((n) => n.kind === 'file' && isEffectPath(n.path))
      .map((n) => ({ ref: n.path, name: n.name.replace(/\.effect\.json$/i, ''), description: n.path, group: 'Your effects', once: false }))
    return [...builtins, ...own]
  }, [files])
}

export function EffectPicker() {
  const open = useEffectPicker((s) => s.open)
  const onPick = useEffectPicker((s) => s.onPick)
  const hide = useEffectPicker((s) => s.hide)
  const pixel = useSceneStore((s) => s.doc?.mode === '2d')
  const [query, setQuery] = useState('')
  const items = useItems()
  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? items.filter((i) => `${i.name} ${i.group} ${i.description}`.toLowerCase().includes(q)) : items
    return GROUP_ORDER.map((group) => ({ group, items: list.filter((i) => i.group === group) })).filter((g) => g.items.length)
  }, [items, query])

  const pick = (item: Item) => {
    hide()
    if (onPick) onPick(item.ref)
    else addEffect(item.ref, item.name)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : hide())}>
      <DialogContent
        title={onPick ? 'Choose an effect' : 'Add an effect'}
        description={onPick ? 'The selected object plays the one you pick.' : 'It goes in the middle of the view, on the ground, playing.'}
        size="lg"
      >
        <SearchInput value={query} onValueChange={setQuery} placeholder="Search effects" autoFocus className="mb-3" />
        <div className="-mx-1 max-h-[60vh] overflow-y-auto px-1" data-testid="effect-picker">
          {shown.length === 0 ? <p className="py-6 text-center text-sm text-fg-muted">No effect matches “{query}”.</p> : null}
          {shown.map(({ group, items: groupItems }) => (
            <section key={group} className="mb-3">
              <h3 className="pb-1.5 text-2xs font-medium uppercase tracking-wide text-fg-subtle">{group}</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-2">
                {groupItems.map((item) => (
                  <button
                    key={item.ref}
                    type="button"
                    title={item.description}
                    data-effect={item.ref}
                    onClick={() => pick(item)}
                    className="group flex min-w-0 flex-col overflow-hidden rounded-md border border-line text-left transition-colors duration-100 ease-out hover:border-line-strong focus-visible:border-accent focus-visible:outline-none"
                  >
                    <EffectThumbnail effect={item.ref} pixel={pixel} className="aspect-[132/92] w-full" />
                    <span className="flex items-center justify-between gap-1 bg-raised px-2 py-1 text-xs text-fg-muted group-hover:text-fg">
                      <span className="truncate">{item.name}</span>
                      {item.once ? <span className="shrink-0 text-2xs text-fg-subtle">once</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
