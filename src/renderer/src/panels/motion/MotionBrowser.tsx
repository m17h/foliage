/**
 * The motion browser: every clip a character can use, from its animation
 * libraries and from the motion packs installed on this computer, with
 * small animated previews ON THAT CHARACTER (retargeted), searchable by
 * description ("heavy two-handed swing", "walk left") over automatic facts.
 *
 * "Use" sets the clip as the selected objects' animation. A clip from a
 * pack is first copied into the project (just that clip, into
 * `assets/motion/<pack>.glb`) and the model starts using that file, so the
 * game keeps working without the pack.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Download, ExternalLink, FolderOpen, Library, Package, Pause, Play, Search, Trash2 } from 'lucide-react'
import { MOTION_CATEGORIES, packClipRef, preferInPlace, searchMotion, wantsRootMotion, type ClipFacts, type MotionCategory, type MotionPackInfo } from '@shared/motion'
import type { ModelTemplate, MotionLibrary } from '@runtime/render/models'
import { Badge, Button, ConfirmDialog, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, SearchInput, Select, Spinner, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { editorModelAssets, useModelAsset } from '@/lib/model-assets'
import { useModelPreview } from '@/viewport/model-preview'
import { commitEntities, describeEntities } from '../inspector/edit'
import { PREVIEW_FRAMES, previewKey, watchPreview } from './clip-previews'
import { libraryLabel, packLibrary, useMotionBrowser, usePacks } from './motion-store'

const CARD = 112
const ALL = '\u0000all'

interface Item {
  facts: ClipFacts
  /** Library path or pack id (for search grouping). */
  source: string
  /** Shown under the name. */
  sourceLabel: string
  /** Name to play: the clip name (attached libraries) or a `pack:` reference. */
  play: string
  /** Pack reference when it comes from an installed pack (needs copying on use). */
  packRef: string | null
  key: string
}

export function MotionBrowser() {
  const { open, target, close } = useMotionBrowser()
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? null : close())}>
      {open && target ? <BrowserBody model={target.model} ids={target.ids} /> : null}
    </Dialog>
  )
}

function BrowserBody({ model, ids }: { model: string; ids: readonly string[] }) {
  const { asset, version } = useModelAsset(model)
  const template = asset?.data ?? null
  const packs = usePacks()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string>(ALL)
  const [source, setSource] = useState<string>(ALL)
  const [packLibs, setPackLibs] = useState<Map<string, MotionLibrary>>(new Map())
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const close = useMotionBrowser((s) => s.close)

  // Once per opening (the packs store changes while it loads, so it is not a dependency).
  useEffect(() => {
    const state = usePacks.getState()
    if (!state.loaded && !state.loading) void state.refresh()
  }, [])
  // Pack files load (once) when the browser shows them, for previews on this character.
  useEffect(() => {
    let live = true
    for (const pack of packs.packs) {
      for (const file of pack.manifest.files) {
        const key = `${pack.manifest.id}/${file}`
        if (packLibs.has(key)) continue
        void packLibrary(pack.manifest.id, file).then((lib) => {
          if (live) setPackLibs((m) => new Map(m).set(key, lib))
        })
      }
    }
    return () => {
      live = false
    }
  }, [packs.packs]) // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo<Item[]>(() => {
    const out: Item[] = []
    for (const lib of template?.motion?.libraries ?? []) {
      const facts = lib.facts()
      for (const f of facts) {
        if (!template?.motion?.clipInfo.some((c) => c.name === f.name && c.source === lib.path)) continue
        out.push({ facts: f, source: lib.path, sourceLabel: libraryLabel(lib.path), play: f.name, packRef: null, key: `${lib.path}#${f.name}` })
      }
    }
    // Clips already copied from a pack into this model's libraries are shown once (as the project's copy).
    const attached = new Set(out.map((i) => `${libraryLabel(i.source)}#${i.facts.name}`))
    for (const pack of packs.packs) {
      for (const clip of pack.index?.clips ?? []) {
        if (attached.has(`${pack.manifest.id}#${clip.name}`)) continue
        const ref = packClipRef(pack.manifest.id, clip.file, clip.name)
        out.push({ facts: clip, source: `${pack.manifest.id}/${clip.file}`, sourceLabel: `${pack.manifest.name} · ${clip.file.replace(/\.(glb|gltf)$/i, '')}`, play: ref, packRef: ref, key: ref })
      }
    }
    return out
  }, [template, version, packs.packs]) // eslint-disable-line react-hooks/exhaustive-deps

  const sources = useMemo(() => {
    const list: { value: string; label: string }[] = [{ value: ALL, label: 'All sources' }]
    for (const lib of template?.motion?.libraries ?? []) list.push({ value: lib.path, label: `${libraryLabel(lib.path)} (this model)` })
    for (const pack of packs.packs) list.push({ value: pack.manifest.id, label: `${pack.manifest.name} (pack)` })
    return list
  }, [template, packs.packs])

  const hits = useMemo(() => {
    const pool = preferInPlace(items.filter((i) => source === ALL || i.source === source || i.source.startsWith(`${source}/`)), wantsRootMotion(query))
    return searchMotion(pool, query, { category: category === ALL ? null : (category as MotionCategory) })
  }, [items, query, category, source])
  const current = hits.find((h) => h.item.key === selected)?.item ?? items.find((i) => i.key === selected) ?? null

  const previewIds = useModelPreview((s) => s.ids)
  const previewing = current && ids.some((id) => previewIds.includes(id)) && useModelPreview.getState().clips[ids[0]!] === current.play

  const ready = (item: Item) => !item.packRef || packLibs.has(item.packRef.slice(5, item.packRef.indexOf('#')))

  const togglePreview = () => {
    if (!current) return
    const store = useModelPreview.getState()
    for (const id of ids) {
      if (previewing) store.set(id, false)
      else store.play(id, current.play)
    }
  }

  const use = async (item: Item | null = current) => {
    if (!item || !template) return
    setBusy(true)
    try {
      let name = item.facts.name
      if (item.packRef) {
        const result = await bridge.invoke('motion:useClip', { ref: item.packRef, model })
        if (!result.ok) {
          toast.error('Couldn’t bring the animation into the project', { description: result.error })
          return
        }
        name = result.value.clip
        // The model reloads with its new library; set the animation once the clip is there.
        await waitForClip(model, name)
        toast.success(`${name} is now in the project`, { description: `${result.value.added ? 'Copied into' : 'Already in'} ${result.value.library} (${result.value.clips} animation${result.value.clips === 1 ? '' : 's'}, ${(result.value.bytes / 1024).toFixed(0)} KB).` })
      }
      for (const id of ids) useModelPreview.getState().set(id, false)
      commitEntities(
        () => `Set animation of ${describeEntities(ids)}`,
        ids,
        (e) => (e.components.model && e.components.model.animation !== name ? { components: { model: { ...e.components.model, animation: name } } } : null),
      )
      close()
    } finally {
      setBusy(false)
    }
  }

  const install = async (how: 'zip' | 'folder') => {
    const result = await bridge.invoke('motion:installPack', null, how)
    if (!result.ok) toast.error('Couldn’t install the animation pack', { description: result.error })
    else if (result.value) {
      toast.success(`Installed ${result.value.manifest.name}`, { description: `${result.value.clips} animations${result.value.manifest.license ? ` · ${result.value.manifest.license}` : ''}` })
      void packs.refresh()
    }
  }

  return (
    <DialogContent
      title={`Animations for ${model.split('/').pop()}`}
      description="Animations this model already plays and the animation packs on this computer, previewed on this character."
      size="lg"
      className="max-w-[980px]! h-[min(760px,85vh)]"
      bodyClassName="flex flex-col gap-2 px-5! pb-3!"
      footer={
        <>
          <div className="mr-auto flex items-center gap-1">
            <PacksMenu install={(how) => void install(how)} />
          </div>
          {ids.length ? (
            <Button variant="secondary" icon={previewing ? Pause : Play} disabled={!current || !template || !ready(current)} onClick={togglePreview}>
              {previewing ? 'Stop preview' : 'Preview in viewport'}
            </Button>
          ) : null}
          <Button variant="primary" disabled={!current || !template || busy || (!ids.length && !current?.packRef)} loading={busy} onClick={() => void use()}>
            {!ids.length ? (current && !current.packRef ? 'Already on this model' : 'Add to the model') : current?.packRef ? 'Use (copies the animation)' : 'Use'}
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-2">
        <SearchInput value={query} onValueChange={setQuery} placeholder="Describe it: heavy two-handed swing, walk left, idle loop…" aria-label="Search animations" className="flex-1" autoFocus />
        <Select<string>
          value={category}
          onValueChange={setCategory}
          options={[{ value: ALL, label: 'Any kind' }, 'separator', ...MOTION_CATEGORIES.map((c) => ({ value: c, label: c.charAt(0).toUpperCase() + c.slice(1) }))]}
          aria-label="Kind of animation"
          className="w-36"
        />
        <Select<string> value={source} onValueChange={setSource} options={sources} aria-label="Source" className="w-56" />
      </div>
      <div className="flex items-center gap-2 text-xs text-fg-subtle">
        <span className="tabular">{hits.length} of {items.length} animations</span>
        {current ? (
          <span className="min-w-0 flex-1 truncate text-right">
            <span className="text-fg">{current.facts.name}</span> · {current.facts.summary}
          </span>
        ) : null}
      </div>
      {!template ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size={16} label="Loading the model" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Library}
          title="No animations yet"
          description="Install an animation pack (a .zip of .glb animation files, such as Quaternius’ Universal Animation Library), or add an animation file to this model."
          className="flex-1"
        />
      ) : hits.length === 0 ? (
        <EmptyState icon={Search} title="Nothing matches" description="Try other words, or another kind." className="flex-1" />
      ) : (
        <ClipGrid
          count={hits.length}
          resetKey={JSON.stringify([query, category, source])}
          card={(index) => {
            const hit = hits[index]!
            return (
            <ClipCard
              key={hit.item.key}
              item={hit.item}
              template={template}
              model={model}
              version={version}
              ready={ready(hit.item)}
              selected={hit.item.key === selected}
              why={hit.why}
              onSelect={() => setSelected(hit.item.key)}
              onUse={() => {
                setSelected(hit.item.key)
                void use(hit.item)
              }}
            />
            )
          }}
        />
      )}
    </DialogContent>
  )
}

/** A pack's license in a few words ("CC0 (public domain)"). */
const licenseLabel = (license: string) => (/^CC0\b/i.test(license) ? 'CC0 (public domain)' : license)

/** Animation packs on this computer: install another, remove one (packs that come with the app stay, credited to their author). */
function PacksMenu({ install }: { install(how: 'zip' | 'folder'): void }) {
  const packs = usePacks()
  const [removing, setRemoving] = useState<MotionPackInfo | null>(null)
  const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" icon={Package}>
            Animation packs
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-72 max-w-md">
          {packs.packs.length ? <DropdownMenuLabel>On this computer</DropdownMenuLabel> : null}
          {packs.packs.map((p) =>
            p.bundled ? (
              <DropdownMenuItem
                key={p.manifest.id}
                icon={Library}
                disabled={!(p.manifest.authorUrl || p.manifest.homepage)}
                title={`Comes with Foliage: ${p.clips} animations${p.manifest.author ? ` by ${p.manifest.author}` : ''}${p.manifest.license ? `, ${p.manifest.license}` : ''}. Opens ${p.manifest.authorUrl || p.manifest.homepage}`}
                onSelect={() => window.open(p.manifest.authorUrl || p.manifest.homepage, '_blank')}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 truncate">{p.manifest.name}{p.manifest.author ? ` · ${p.manifest.author}` : ''}</span>
                  {p.manifest.license ? <span className="shrink-0 text-xs text-fg-subtle">{licenseLabel(p.manifest.license)}</span> : null}
                  <ExternalLink size={12} className="ml-auto shrink-0 text-fg-subtle" />
                </span>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem key={p.manifest.id} icon={Trash2} danger onSelect={() => setRemoving(p)}>
                Remove {p.manifest.name} ({mb(p.bytes)})…
              </DropdownMenuItem>
            ),
          )}
          {packs.packs.length ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem icon={Download} onSelect={() => install('zip')}>
            Install a pack (.zip)…
          </DropdownMenuItem>
          <DropdownMenuItem icon={FolderOpen} onSelect={() => install('folder')}>
            Install from a folder…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? null : setRemoving(null))}
        title={`Remove ${removing?.manifest.name ?? 'the pack'}?`}
        description={`Frees ${mb(removing?.bytes ?? 0)} on this computer. Projects keep the animations they already use; its other animations stop showing here until you install it again.`}
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          if (!removing) return
          const result = await bridge.invoke('motion:removePack', removing.manifest.id)
          if (!result.ok) {
            toast.error('Couldn’t remove the pack', { description: result.error })
            throw new Error(result.error)
          }
          toast.success(`Removed ${removing.manifest.name}`)
          await packs.refresh()
        }}
      />
    </>
  )
}

/** Resolves once the model (reloaded) has the clip, or after a few seconds. */
async function waitForClip(model: string, name: string): Promise<void> {
  const assets = editorModelAssets()
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const data = assets.get(model).data
    if (data?.hasClip(name) && !data.motion?.sourceOf(name)?.path.startsWith('pack:')) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

// --- grid -------------------------------------------------------------------------------------

const GAP = 8
const MIN_CARD = 132
/** Name, kind and source lines under the square preview, plus the card padding. */
const CARD_TEXT = 74

/**
 * The cards in rows, only the rows on screen (and one either side) mounted:
 * hundreds of clips scroll smoothly and only visible cards ask for previews.
 */
function ClipGrid({ count, resetKey, card }: { count: number; resetKey: string; card: (index: number) => ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth - 4)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)))
  const cardWidth = width ? (width - GAP * (columns - 1)) / columns : MIN_CARD
  const rows = Math.ceil(count / columns)
  const virtual = useVirtualizer({
    count: rows,
    getScrollElement: () => scroller.current,
    estimateSize: () => Math.round(cardWidth + CARD_TEXT + GAP),
    overscan: 1,
  })
  useEffect(() => virtual.measure(), [cardWidth, columns]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => virtual.scrollToOffset(0), [resetKey]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pr-1" role="listbox" aria-label="Animations">
      <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {width
          ? virtual.getVirtualItems().map((row) => (
              <div
                key={row.key}
                data-index={row.index}
                ref={virtual.measureElement}
                className="absolute top-0 left-0 grid w-full"
                style={{ transform: `translateY(${row.start}px)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: GAP, paddingBottom: GAP }}
              >
                {Array.from({ length: Math.min(columns, count - row.index * columns) }, (_, i) => card(row.index * columns + i))}
              </div>
            ))
          : null}
      </div>
    </div>
  )
}

// --- card -------------------------------------------------------------------------------------

let tick = 0
const tickers = new Set<() => void>()
let timer: number | null = null
function onTick(fn: () => void): () => void {
  tickers.add(fn)
  if (timer === null) timer = window.setInterval(() => {
    tick++
    for (const t of tickers) t()
  }, 1000 / 8)
  return () => {
    tickers.delete(fn)
    if (!tickers.size && timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
  }
}

const ClipCard = memo(function ClipCard({
  item,
  template,
  model,
  version,
  ready,
  selected,
  why,
  onSelect,
  onUse,
}: {
  item: Item
  template: ModelTemplate
  model: string
  version: number
  ready: boolean
  selected: boolean
  why: string[]
  onSelect(): void
  onUse(): void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // Frames so far; done when the clip is complete (an empty finished list: no preview).
  const [preview, setPreview] = useState<{ frames: readonly ImageBitmap[]; count: number; done: boolean } | undefined>(undefined)
  const size = Math.round(CARD * Math.min(2, window.devicePixelRatio || 1))
  const key = previewKey(model, version, item.play, size)
  // Mounted means on screen (the grid is virtualized): ask while mounted, let go when scrolled away.
  useEffect(() => {
    if (!ready) return
    setPreview(undefined)
    return watchPreview(key, template, item.play, size, (frames, done) => setPreview({ frames, count: frames.length, done }))
  }, [ready, key, template, item.play, size])
  const frames = preview?.frames
  const moving = !!preview?.done && !!frames?.length
  useEffect(() => {
    if (!frames?.length) return
    const draw = () => {
      const c = canvas.current?.getContext('2d')
      if (!c) return
      // Still on the first frame until the clip is complete, then it moves.
      const frame = (moving ? frames[tick % PREVIEW_FRAMES] : null) ?? frames[0]!
      c.clearRect(0, 0, size, size)
      c.drawImage(frame, 0, 0)
    }
    draw()
    return moving ? onTick(draw) : undefined
  }, [frames, preview?.count, moving, size])
  const f = item.facts
  return (
    <button
      type="button"
      role="option"
      data-preview={preview?.done ? 'done' : frames?.length ? 'first-frame' : 'loading'}
      aria-selected={selected}
      onClick={onSelect}
      onDoubleClick={onUse}
      title={`${f.name}\n${f.summary}${why.length ? `\nMatched: ${why.join(', ')}` : ''}\n${item.sourceLabel}`}
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-md border bg-raised p-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-accent-line',
        selected ? 'border-accent ring-1 ring-accent-line' : 'border-line hover:border-line-strong',
      )}
    >
      <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-sm bg-app">
        {frames?.length ? <canvas ref={canvas} width={size} height={size} className="h-full w-full" /> : preview?.done ? <span className="px-2 text-center text-2xs text-fg-subtle">No preview</span> : <Spinner size={12} label="Rendering preview" />}
        {f.loops ? <span className="pointer-events-none absolute top-1 right-1 rounded-sm bg-black/55 px-1 text-2xs leading-4 text-fg-muted">loop</span> : null}
      </div>
      <span className="truncate text-sm text-fg">{f.name}</span>
      <span className="flex min-w-0 items-center gap-1">
        <Badge size="sm" variant={item.packRef ? 'info' : 'neutral'}>
          {f.category}
        </Badge>
        <span className="min-w-0 flex-1 truncate text-2xs text-fg-subtle tabular">
          {f.duration.toFixed(1)} s{f.direction !== 'none' ? ` · ${f.direction}` : ''}
        </span>
      </span>
      <span className="truncate text-2xs text-fg-subtle">{item.sourceLabel}</span>
    </button>
  )
})
