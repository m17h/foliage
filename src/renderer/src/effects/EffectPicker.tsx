/**
 * Add > Effect: every effect with a moving picture, grouped in plain words
 * (Fire, Smoke, Water, Magic, Nature, Impacts) plus the project's own
 * effects, and My effects (the person's own, kept for every project:
 * my-effects.ts; using one copies it into the project). Picking one places
 * it in the middle of the view, on the ground, playing. The same picker swaps the effect of a selected object and
 * chooses a behavior's effect setting: then it shows the current choice on
 * top, with "Make my own from this" (a built-in becomes the project's own
 * copy, which is then chosen) and, for settings, "No effect".
 *
 * Thumbnails are short strips of frames rendered by the runtime (stage.ts)
 * and played back by CSS, so the open picker costs no GPU time; they are
 * made one per animation frame so the dialog opens at once. A project
 * effect's strip is made again when its file changes (by hand or by the AI),
 * the old one showing until the new one is ready.
 */
import { useEffect, useMemo, useState } from 'react'
import { Copy, Flame, Sparkles } from 'lucide-react'
import { create } from 'zustand'
import { EFFECT_CATEGORIES, isEffectPath, type EffectCategory } from '@shared/effects/format'
import { builtinEffect, builtinEffectInfos, CATEGORY_LABELS } from '@shared/effects/library'
import { Button, Dialog, DialogContent, IconButton, SearchInput, toast } from '@/components/ui'
import { effectDisplayName, effectRefOf } from '@shared/effects/refs'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { getFileIndex } from '@/panels/assets/file-index'
import { bridge } from '@/lib/bridge'
import { renderThumbnailStrip } from './stage'
import { loadEffectFresh } from './effect-handlers'
import { addEffect } from './actions'
import { copyBuiltin, flushEffectSaves } from './effect-files'
import { openEffectWorkbench } from './workbench/store'
import { EffectStyleButton } from './EffectStyleCard'
import { isMineRef, MINE_PREFIX, mineRef, myEffectPreview, putMyEffectInProject, refreshMyEffects, useMyEffects } from './my-effects'
import { EffectCardMenu, MyEffectsEmpty, MyEffectsGroupActions } from './MyEffectsUi'
import type { MyEffectInfo } from '@shared/effects/my-effects'

export interface EffectPickerOptions {
  /** The dialog's title and the line under it (default: choosing the selected object's effect). */
  title?: string
  description?: string
  /** The effect chosen now ("" for none): shown on top with "Make my own from this". */
  current?: string
  /** Offer "No effect" (a behavior's effect setting); the pick is then "". */
  none?: boolean
  /** The objects being chosen for: "Open in workbench" uses a copy of a built-in on them when it is changed. */
  ids?: readonly string[]
}

interface PickerState {
  open: boolean
  /** Replacing the effect of these objects (or a setting) instead of adding one. */
  onPick: ((ref: string) => void) | null
  options: EffectPickerOptions
  show(onPick?: (ref: string) => void, options?: EffectPickerOptions): void
  hide(): void
}

export const useEffectPicker = create<PickerState>((set) => ({
  open: false,
  onPick: null,
  options: {},
  show: (onPick, options) => set({ open: true, onPick: onPick ?? null, options: options ?? {} }),
  hide: () => set({ open: false, onPick: null, options: {} }),
}))

/** Opens the picker (Add > Effect…, or choosing with `onPick`). */
export function openEffectPicker(onPick?: (ref: string) => void, options?: EffectPickerOptions): void {
  useEffectPicker.getState().show(onPick, options)
}

const THUMB_W = 132
const THUMB_H = 92
const FRAMES = 14

interface Strip {
  url: string
  seconds: number
}

const strips = new Map<string, Strip>()
/** The newest strip of each effect and style, shown while a changed file's new one is made. */
const latest = new Map<string, Strip>()
/** Whether each effect plays once (read with its strip: project effects say so in their file). */
const plays = new Map<string, { once: boolean }>()
/** Each project effect's version: one more each time its file changes. */
const versions = new Map<string, number>()
const listeners = new Set<() => void>()
const queue: { key: string; ref: string; pixel: boolean }[] = []
let pumping = false
const notify = () => {
  for (const fn of listeners) fn()
}

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')
const changeTimers = new Map<string, ReturnType<typeof setTimeout>>()
let watching = false

/** Watches project effect files: a change makes their pictures again (once it settles: a slider drag saves often). */
function watchFiles(): void {
  if (watching || typeof window === 'undefined' || !(window as { bridge?: unknown }).bridge) return
  watching = true
  bridge.on('project:fileChanged', (event) => {
    const path = normalize(event.path)
    if (event.isDirectory || !isEffectPath(path) || !versions.has(path)) return
    clearTimeout(changeTimers.get(path))
    changeTimers.set(
      path,
      setTimeout(() => {
        changeTimers.delete(path)
        versions.set(path, (versions.get(path) ?? 0) + 1)
        for (const key of [...strips.keys()]) if (key.startsWith(`${path}|`)) strips.delete(key)
        notify()
      }, 350),
    )
  })
}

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
        // A saved effect (My effects) is drawn with its own saved pictures.
        const saved = isMineRef(job.ref) ? await myEffectPreview(job.ref.slice(MINE_PREFIX.length)) : null
        const doc = saved ? saved.doc : job.ref.startsWith('builtin:') ? builtinEffect(job.ref.slice(8)) : (await loadEffectFresh(job.ref)).doc
        if (doc) {
          const strip = renderThumbnailStrip(doc, THUMB_W * 2, THUMB_H * 2, FRAMES, { pixel: job.pixel, pixelsPerUnit: 16, ...(saved ? { pictures: saved.pictures } : {}) })
          strips.set(job.key, strip)
          latest.set(baseKey(job.ref, job.pixel), strip)
          plays.set(job.ref, { once: !doc.loop })
        }
      } catch {
        // A broken file shows its name without a picture.
      }
      notify()
    }
    requestAnimationFrame(() => void next())
  }
  requestAnimationFrame(() => void next())
}

const baseKey = (ref: string, pixel: boolean) => `${ref}|${pixel ? 'p' : 's'}`

/** Re-renders when a strip is made or an effect file changes. */
function useStripBump(): void {
  const [, bump] = useState(0)
  useEffect(() => {
    const fn = () => bump((n) => n + 1)
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, [])
}

/** A moving thumbnail of an effect (a built-in's made once per session, a project effect's again when its file changes). */
function useStrip(ref: string, pixel: boolean): Strip | null {
  useStripBump()
  const builtin = ref.startsWith('builtin:')
  const mine = isMineRef(ref)
  const savedVersion = useMyEffects((s) => (mine ? (s.versions[ref.slice(MINE_PREFIX.length)] ?? 0) : 0))
  if (!builtin && !mine && !versions.has(ref)) versions.set(ref, 0)
  const key = `${baseKey(ref, pixel)}|${builtin ? 0 : mine ? savedVersion : versions.get(ref)}`
  useEffect(() => {
    if (!builtin && !mine) watchFiles()
    if (!strips.has(key) && !queue.some((j) => j.key === key)) {
      queue.push({ key, ref, pixel })
      pump()
    }
  }, [key, ref, pixel, builtin, mine])
  return strips.get(key) ?? latest.get(baseKey(ref, pixel)) ?? null
}

/** Whether a project effect plays once, known once its picture is made (null until then). */
function useOnce(ref: string): boolean | null {
  useStripBump()
  return plays.get(ref)?.once ?? null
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
  /** Plays once; null: a project effect not read yet (its card asks `useOnce`). */
  once: boolean | null
  /** One of my effects. */
  saved?: MyEffectInfo
}

const PROJECT_GROUP = 'This project'
const MINE_GROUP = 'My effects'
const GROUP_ORDER: string[] = [PROJECT_GROUP, MINE_GROUP, ...EFFECT_CATEGORIES.filter((c) => c !== 'other').map((c) => CATEGORY_LABELS[c]), CATEGORY_LABELS.other]

const savedLine = (e: MyEffectInfo) => `Saved${e.source ? ` from ${e.source.project}` : ''} on ${new Date(e.savedAt).toLocaleDateString()}${e.description ? `. ${e.description}` : ''}`

function useItems(): Item[] {
  const files = useProjectStore((s) => s.files)
  const savedList = useMyEffects((s) => s.list)
  return useMemo(() => {
    const builtins: Item[] = builtinEffectInfos().map((e) => ({ ref: e.ref, name: e.name, description: e.description, group: CATEGORY_LABELS[e.category as EffectCategory], once: !e.loop }))
    const own: Item[] = getFileIndex(files)
      .all.filter((n) => n.kind === 'file' && isEffectPath(n.path))
      .map((n) => ({ ref: n.path, name: n.name.replace(/\.effect\.json$/i, ''), description: n.path, group: PROJECT_GROUP, once: null }))
    const saved: Item[] = savedList.map((e) => ({ ref: mineRef(e.id), name: e.name, description: savedLine(e), group: MINE_GROUP, once: e.once, saved: e }))
    return [...builtins, ...own, ...saved]
  }, [files, savedList])
}

function OnceBadge({ item }: { item: Item }) {
  const read = useOnce(item.ref)
  return (item.once ?? read) ? <span className="shrink-0 text-2xs text-fg-subtle">once</span> : null
}

/** The choice now, on top of the picker: its moving picture and name, "Make my own from this" for a built-in, "No effect". */
function CurrentChoice({ current, pixel, none, onPick, onOpen }: { current: string; pixel: boolean; none: boolean; onPick: (ref: string) => void; onOpen: (ref: string) => void }) {
  const ref = effectRefOf(current)
  const builtin = ref.startsWith('builtin:') && !!builtinEffect(ref.slice(8))
  const [copying, setCopying] = useState(false)
  const makeOwn = async () => {
    setCopying(true)
    const path = copyBuiltin(ref)
    if (!path) {
      setCopying(false)
      toast.error('Could not copy the effect')
      return
    }
    await flushEffectSaves(path)
    setCopying(false)
    onPick(path)
    toast.success('Your own copy is in the project', { description: `${path} plays here now. Ask the AI to change it, or place it in the scene to tune it by hand.` })
  }
  return (
    <div className="mb-3 flex items-center gap-3 rounded-md border border-line bg-raised p-2" data-testid="effect-picker-current">
      {ref ? (
        <EffectThumbnail effect={ref} pixel={pixel} className="h-[46px] w-[66px] shrink-0 rounded-sm" />
      ) : (
        <span aria-hidden className="h-[46px] w-[66px] shrink-0 rounded-sm border border-dashed border-line" />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-2xs text-fg-subtle">Now</div>
        <div className="truncate text-sm text-fg">{ref ? effectDisplayName(ref) : 'No effect'}</div>
      </div>
      {ref ? (
        <Button size="sm" variant="ghost" icon={Flame} onClick={() => onOpen(ref)} data-testid="effect-picker-open-current">
          Open in workbench
        </Button>
      ) : null}
      {builtin ? (
        <Button size="sm" variant="secondary" icon={Copy} loading={copying} onClick={() => void makeOwn()}>
          Make my own from this
        </Button>
      ) : null}
      {none && ref ? (
        <Button size="sm" variant="ghost" onClick={() => onPick('')}>
          No effect
        </Button>
      ) : null}
    </div>
  )
}

export function EffectPicker() {
  const open = useEffectPicker((s) => s.open)
  const onPick = useEffectPicker((s) => s.onPick)
  const options = useEffectPicker((s) => s.options)
  const hide = useEffectPicker((s) => s.hide)
  const pixel = useSceneStore((s) => s.doc?.mode === '2d')
  const [query, setQuery] = useState('')
  const items = useItems()
  useEffect(() => {
    if (!open) return
    setQuery('')
    void refreshMyEffects()
  }, [open])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? items.filter((i) => `${i.name} ${i.group} ${i.description}`.toLowerCase().includes(q)) : items
    // My effects shows while there are none too (how to fill it), unless searching.
    return GROUP_ORDER.map((group) => ({ group, items: list.filter((i) => i.group === group) })).filter((g) => g.items.length || (g.group === MINE_GROUP && !q))
  }, [items, query])

  const pick = async (item: Item) => {
    // One of my effects: copied into the project first (or found there), then chosen like a project effect.
    const ref = item.saved ? await putMyEffectInProject(item.saved.id) : item.ref
    if (!ref) return
    hide()
    if (onPick) onPick(ref)
    else addEffect(ref, item.name)
  }
  const chosen = options.current !== undefined ? effectRefOf(options.current) : null
  const pickRef = (ref: string) => {
    hide()
    onPick?.(ref)
  }
  const openInWorkbench = (ref: string) => {
    const ids = options.ids ?? []
    hide()
    openEffectWorkbench(ref, { ids })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : hide())}>
      <DialogContent
        title={options.title ?? (onPick ? 'Choose an effect' : 'Add an effect')}
        description={options.description ?? (onPick ? 'The selected object plays the one you pick.' : 'It goes in the middle of the view, on the ground, playing.')}
        size="lg"
        footer={<EffectStyleButton />}
      >
        {onPick && options.current !== undefined ? <CurrentChoice current={options.current} pixel={pixel} none={!!options.none} onPick={pickRef} onOpen={openInWorkbench} /> : null}
        <SearchInput value={query} onValueChange={setQuery} placeholder="Search effects" autoFocus className="mb-3" />
        <div className="-mx-1 max-h-[60vh] overflow-y-auto px-1" data-testid="effect-picker">
          {shown.length === 0 ? <p className="py-6 text-center text-sm text-fg-muted">No effect matches “{query}”.</p> : null}
          {shown.map(({ group, items: groupItems }) => (
            <section key={group} className="mb-3">
              <h3 className="flex min-h-6 items-center justify-between pb-1.5 text-2xs font-medium uppercase tracking-wide text-fg-subtle">
                {group}
                {group === MINE_GROUP ? <MyEffectsGroupActions /> : null}
              </h3>
              {group === MINE_GROUP && !groupItems.length ? <MyEffectsEmpty /> : null}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-2">
                {groupItems.map((item) => (
                  <div key={item.ref} className="group/card relative min-w-0">
                    <button
                      type="button"
                      title={item.description}
                      data-effect={item.ref}
                      aria-pressed={chosen !== null ? chosen === item.ref : undefined}
                      onClick={() => void pick(item)}
                      className={cn(
                        'group flex w-full min-w-0 flex-col overflow-hidden rounded-md border text-left transition-colors duration-100 ease-out hover:border-line-strong focus-visible:border-accent focus-visible:outline-none',
                        chosen === item.ref ? 'border-accent' : 'border-line',
                      )}
                    >
                      <EffectThumbnail effect={item.ref} pixel={pixel} className="aspect-[132/92] w-full" />
                      <span className="flex items-center justify-between gap-1 bg-raised px-2 py-1 text-xs text-fg-muted group-hover:text-fg">
                        <span className="truncate">{item.name}</span>
                        <OnceBadge item={item} />
                      </span>
                    </button>
                    <span className="absolute top-1 right-1 flex gap-0.5 opacity-0 transition-opacity group-hover/card:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
                      {/* Open it on its own, with every setting (effects/workbench); a saved one opens from its menu (it is copied in first). */}
                      {item.saved ? null : <IconButton label="Open in workbench" icon={Flame} variant="subtle" tooltipSide="bottom" data-testid="effect-picker-open" onClick={() => openInWorkbench(item.ref)} />}
                      <EffectCardMenu effect={item.ref} info={item.saved} onLeave={hide} />
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
