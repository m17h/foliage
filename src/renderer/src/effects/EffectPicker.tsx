/**
 * Add > Effect: every effect with a moving picture, the project's own first
 * ("This project"), then My effects (the person's own, kept for every
 * project: my-effects.ts; picking one copies it into the project), then
 * the built-ins by kind (Fire, Smoke, Water, Magic,
 * Nature, Impacts). Picking one places it in the middle of the view, on the
 * ground, playing. The same picker swaps the effect of a selected object and
 * chooses a behavior's effect setting: then it shows the current choice on
 * top, with "Make my own from this" (a built-in becomes the project's own
 * copy, which is then chosen and opened in the workbench) and, for settings,
 * "No effect".
 *
 * Search covers names, tags, kinds and the about text, best match first;
 * quick filters show only effects that repeat or that play once. Versions of
 * one effect (`family`) are one card with each version on it. The list is
 * virtual: only the rows on screen are drawn, and only their thumbnails are
 * made (effect-thumbs.tsx, kept on disk between sessions), so hundreds of
 * effects stay smooth. The model (items, ranking, cards, rows) is pure:
 * picker-model.ts.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, ChevronDown, Copy, Flame } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { create } from 'zustand'
import { isEffectPath } from '@shared/effects/format'
import { builtinEffect, builtinEffectInfos, CATEGORY_LABELS } from '@shared/effects/library'
import { effectRefOf } from '@shared/effects/refs'
import { Button, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, IconButton, SearchInput, SegmentedControl, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { getFileIndex } from '@/panels/assets/file-index'
import { addEffect, openOwnCopy } from './actions'
import { copyBuiltin, flushEffectSaves } from './effect-files'
import { EffectThumbnail, THUMB_H, THUMB_W, useOnce } from './effect-thumbs'
import { openEffectWorkbench } from './workbench/store'
import { EffectStyleButton } from './EffectStyleCard'
import { groupCards, MINE_GROUP, pickerRows, playFilter, PROJECT_GROUP, rankEffects, type PickerCard, type PickerGroup, type PickerItem, type PickerRow, type PlayFilter } from './picker-model'
import { useEffectName, useProjectEffects } from './project-effects'
import { isMineRef, MINE_PREFIX, mineRef, putMyEffectInProject, refreshMyEffects, useMyEffects } from './my-effects'
import { EffectCardMenu, MyEffectsEmpty, MyEffectsGroupActions } from './MyEffectsUi'

export { EffectThumbnail } from './effect-thumbs'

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

/** Every effect the picker lists: the built-ins and the project's own (read for their names, tags and kinds). */
function useItems(): PickerItem[] {
  const files = useProjectStore((s) => s.files)
  const paths = useMemo(() => getFileIndex(files).all.filter((n) => n.kind === 'file' && isEffectPath(n.path)).map((n) => n.path), [files])
  const reads = useProjectEffects(paths)
  const builtins = useMemo<PickerItem[]>(() => builtinEffectInfos().map((e) => ({ ref: e.ref, name: e.name, description: e.description, category: e.category, tags: e.tags, family: e.family, once: !e.loop, group: CATEGORY_LABELS[e.category] })), [])
  const own = useMemo(() => paths.map((path): PickerItem => {
    const doc = reads.get(path)?.doc ?? null
    const stem = path.split('/').pop()!.replace(/\.effect\.json$/i, '')
    return { ref: path, name: doc?.name ?? stem, description: doc?.description || path, category: doc?.category ?? 'other', tags: doc?.tags ?? [], family: doc?.family ?? null, once: doc ? !doc.loop : null, group: PROJECT_GROUP }
  }), [paths, reads])
  // The person's own collection (My effects, my-effects.ts): in every project.
  const savedList = useMyEffects((s) => s.list)
  const saved = useMemo(() => savedList.map((e): PickerItem => ({ ref: mineRef(e.id), name: e.name, description: `Saved${e.source ? ` from ${e.source.project}` : ''} on ${new Date(e.savedAt).toLocaleDateString()}${e.description ? `. ${e.description}` : ''}`, category: (e.category as PickerItem['category']) ?? 'other', tags: e.tags ?? [], family: e.family ?? null, once: e.once, group: MINE_GROUP })), [savedList])
  return useMemo(() => [...own, ...saved, ...builtins], [own, saved, builtins])
}

function OnceBadge({ item }: { item: PickerItem }) {
  const read = useOnce(item.ref)
  return (item.once ?? read) ? <span className="shrink-0 text-2xs text-fg-subtle">once</span> : null
}

/** The choice now, on top of the picker: its moving picture and name, "Make my own from this" for a built-in, "No effect". */
function CurrentChoice({ current, pixel, none, ids, onPick, onOpen }: { current: string; pixel: boolean; none: boolean; ids: readonly string[]; onPick: (ref: string) => void; onOpen: (ref: string) => void }) {
  const ref = effectRefOf(current)
  const name = useEffectName(ref)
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
    // Chosen here (the object or the setting plays it now), then opened in the workbench to change it.
    onPick(path)
    openOwnCopy(path, ids)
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
        <div className="truncate text-sm text-fg">{ref ? name : 'No effect'}</div>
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

const FILTERS: { value: PlayFilter; label: string; tooltip: string }[] = [
  { value: 'all', label: 'All', tooltip: 'Every effect' },
  { value: 'loops', label: 'Repeats', tooltip: 'Effects that play again and again: fire, fountains, fireflies' },
  { value: 'once', label: 'Once', tooltip: 'Effects that play once: hits, explosions, pickups' },
]

export function EffectPicker() {
  const open = useEffectPicker((s) => s.open)
  const onPick = useEffectPicker((s) => s.onPick)
  const options = useEffectPicker((s) => s.options)
  const hide = useEffectPicker((s) => s.hide)
  const pixel = useSceneStore((s) => s.doc?.mode === '2d')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<PlayFilter>('all')
  useEffect(() => {
    if (!open) return
    setQuery('')
    void refreshMyEffects()
  }, [open])

  const pick = async (item: PickerItem) => {
    // One of my effects: copied into the project first (or found there, used before), then chosen like a project effect.
    const ref = isMineRef(item.ref) ? await putMyEffectInProject(item.ref.slice(MINE_PREFIX.length)) : item.ref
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
        {onPick && options.current !== undefined ? <CurrentChoice current={options.current} pixel={pixel} none={!!options.none} ids={options.ids ?? []} onPick={pickRef} onOpen={openInWorkbench} /> : null}
        <div className="mb-3 flex items-center gap-2">
          <SearchInput value={query} onValueChange={setQuery} placeholder="Search effects: name, kind or a word like hit, coin, magic" autoFocus className="min-w-0 flex-1" data-testid="effect-picker-search" />
          <SegmentedControl<PlayFilter> value={filter} options={FILTERS} aria-label="Show" onValueChange={setFilter} />
        </div>
        {open ? <Results query={query} filter={filter} pixel={pixel} chosen={chosen} onPick={(item) => void pick(item)} onOpen={openInWorkbench} onLeave={hide} /> : null}
      </DialogContent>
    </Dialog>
  )
}

const GAP = 8
const MIN_CARD = 124
/** The name line under a thumbnail. */
const CAPTION = 24
const HEADER = 30
/** My effects while there are none: what it is for. */
const MINE_EMPTY = 64

type Row = PickerRow | { kind: 'mine-empty'; key: string }

/** The effects, searched, filtered and grouped, as a virtual grid. */
function Results({ query, filter, pixel, chosen, onPick, onOpen, onLeave }: { query: string; filter: PlayFilter; pixel: boolean; chosen: string | null; onPick: (item: PickerItem) => void; onOpen: (ref: string) => void; onLeave: () => void }) {
  const items = useItems()
  const savedCount = useMyEffects((s) => s.list.length)
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth - 8)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const searching = query.trim().length > 0
  const groups = useMemo(() => {
    const shown = rankEffects(playFilter(items, filter), query)
    // A search shows the best matches first, in one list; browsing shows the groups.
    if (searching) return shown.length ? [{ group: `${shown.length} effect${shown.length === 1 ? '' : 's'} match`, cards: groupCards(shown.map((i) => ({ ...i, group: 'found' })), true)[0]!.cards }] : []
    const browsing: PickerGroup[] = groupCards(shown)
    // My effects shows while there are none too (how to fill it), after the project's own.
    if (!savedCount) browsing.splice(browsing[0]?.group === PROJECT_GROUP ? 1 : 0, 0, { group: MINE_GROUP, cards: [] })
    return browsing
  }, [items, filter, query, searching, savedCount])
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)))
  const cardWidth = width ? (width - GAP * (columns - 1)) / columns : MIN_CARD
  const rows = useMemo<Row[]>(() => pickerRows(groups, columns).flatMap((r): Row[] => (r.kind === 'header' && r.group === MINE_GROUP && r.count === 0 ? [r, { kind: 'mine-empty', key: 'mine-empty' }] : [r])), [groups, columns])
  const cardRow = Math.round((cardWidth * THUMB_H) / THUMB_W + CAPTION + 2 + GAP)
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i]?.kind === 'header' ? HEADER : rows[i]?.kind === 'mine-empty' ? MINE_EMPTY : cardRow),
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 2,
  })
  useEffect(() => virtual.measure(), [cardRow, columns, rows]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => virtual.scrollToOffset(0), [query, filter]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={scroller} className="-mx-1 h-[60vh] overflow-y-auto px-1" data-testid="effect-picker">
      {rows.every((r) => r.kind !== 'cards') && (searching || filter !== 'all' || !items.length) ? (
        <p className="py-6 text-center text-sm text-fg-muted">{searching ? `No effect matches “${query.trim()}”.` : filter === 'once' ? 'No effect plays once.' : 'No effect repeats.'}</p>
      ) : null}
      <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {width
          ? virtual.getVirtualItems().map((v) => {
              const row = rows[v.index]!
              return (
                <div key={v.key} data-index={v.index} ref={virtual.measureElement} className="absolute top-0 left-0 w-full" style={{ transform: `translateY(${v.start}px)` }}>
                  {row.kind === 'header' ? (
                    <h3 className="flex h-[30px] items-end gap-1.5 pb-1.5 text-xs font-medium text-fg-muted" data-testid="effect-picker-group">
                      {row.group}
                      {!searching ? <span className="font-normal text-fg-subtle tabular">{row.count}</span> : null}
                      {row.group === MINE_GROUP && !searching ? (
                        <span className="ml-auto self-center">
                          <MyEffectsGroupActions />
                        </span>
                      ) : null}
                    </h3>
                  ) : row.kind === 'mine-empty' ? (
                    <div className="pb-3">
                      <MyEffectsEmpty />
                    </div>
                  ) : (
                    <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: GAP, paddingBottom: GAP }}>
                      {row.cards.map((card) => (
                        <EffectCard key={card.key} card={card} pixel={pixel} chosen={chosen} onPick={onPick} onOpen={onOpen} onLeave={onLeave} />
                      ))}
                    </div>
                  )}
                </div>
              )
            })
          : null}
      </div>
    </div>
  )
}

/** One effect (or one family of versions: the first shown, each version in its menu). */
function EffectCard({ card, pixel, chosen, onPick, onOpen, onLeave }: { card: PickerCard; pixel: boolean; chosen: string | null; onPick: (item: PickerItem) => void; onOpen: (ref: string) => void; onLeave: () => void }) {
  const item = card.lead
  const saved = useMyEffects((s) => (isMineRef(item.ref) ? s.list.find((e) => mineRef(e.id) === item.ref) : undefined))
  const versions = card.versions.length
  const picked = chosen !== null && card.versions.some((v) => v.ref === chosen)
  const tags = item.tags.length ? ` · ${item.tags.join(', ')}` : ''
  return (
    <div className="group/card relative min-w-0">
      <button
        type="button"
        title={`${item.description}${tags}`}
        data-effect={item.ref}
        aria-pressed={chosen !== null ? picked : undefined}
        onClick={() => onPick(item)}
        className={cn(
          'group flex w-full min-w-0 flex-col overflow-hidden rounded-md border text-left transition-colors duration-100 ease-out hover:border-line-strong focus-visible:border-accent focus-visible:outline-none',
          picked ? 'border-accent' : 'border-line',
        )}
      >
        <EffectThumbnail effect={item.ref} pixel={pixel} className="aspect-[132/92] w-full" />
        <span className="flex h-6 items-center justify-between gap-1 bg-raised px-2 text-xs text-fg-muted group-hover:text-fg">
          <span className="flex min-w-0 items-center gap-1">
            {/* One of my effects (so it reads apart from a project copy in search results). */}
            {saved ? <Bookmark size={11} strokeWidth={2} aria-label="My effects" className="shrink-0 text-accent" /> : null}
            <span className="truncate">{item.name}</span>
          </span>
          <OnceBadge item={item} />
        </span>
      </button>
      {versions > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${versions} versions of ${item.name}`}
              data-testid="effect-picker-versions"
              className="absolute right-1 bottom-7 flex h-5 items-center gap-0.5 rounded-sm bg-black/55 pr-1 pl-1.5 text-2xs text-white/90 hover:bg-black/75 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            >
              {versions} versions <ChevronDown size={10} strokeWidth={2} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuLabel>Versions</DropdownMenuLabel>
            {card.versions.map((v) => (
              <DropdownMenuItem key={v.ref} onSelect={() => onPick(v)}>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <EffectThumbnail effect={v.ref} pixel={pixel} className="h-[23px] w-[33px] shrink-0 rounded-sm" />
                  <span className="truncate">{v.name}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <span className="absolute top-1 right-1 flex gap-0.5 opacity-0 transition-opacity group-hover/card:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
        {/* Open it on its own, with every setting (effects/workbench); a saved one opens from its menu (copied into the project first). */}
        {saved ? null : <IconButton label="Open in workbench" icon={Flame} variant="subtle" tooltipSide="bottom" data-testid="effect-picker-open" onClick={() => onOpen(item.ref)} />}
        {/* Save to my effects, export; a saved one's rename, folder, remove (MyEffectsUi.tsx). */}
        <EffectCardMenu effect={item.ref} info={saved} onLeave={onLeave} />
      </span>
    </div>
  )
}
