/**
 * The inspector section of a splat (a captured or generated place or
 * object made of soft points): which file, how bright, whether it follows
 * the scene's mood, and a one-click fix when it stands the wrong way up.
 * Tint, opacity, colour, detail, turn, real size and recentring are under
 * More. While a big file loads the section says how far it is.
 */
import { memo, useEffect, useMemo, useState } from 'react'
import { ChevronDown, Ellipsis, FlipHorizontal2, Import, LocateFixed, RotateCw, Sparkle, Trash } from 'lucide-react'
import { SPLAT_UP_AXES, SplatComponentSchema, normalizeSplat, withTurnOrScale, type SplatComponent, type SplatUpAxis } from '@shared/splat/component'
import type { Entity } from '@shared/scene'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, More, Popover, PopoverContent, PopoverTrigger, Section, Switch, toast } from '@/components/ui'
import { getAssetDrag, hasAssetDrag } from '@/lib/asset-drag'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { BoundColor, BoundNumber, BoundSlider, type Apply } from '@/panels/inspector/bound-fields'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { isSplatFileName } from '@shared/splat/io'
import { importWithPicker } from '@/panels/assets/import'
import { SplatThumb } from './SplatThumb'
import { editorSplats, projectSplatFiles, recentreSplat, setSplatUp, splatName, toggleSplatMirror, SPLATS_FOLDER } from './actions'

const DEFAULTS = SplatComponentSchema.parse({ file: 'x' })

/** Writes one field (tagged so the field offers "Make a slider for this"). */
function setSplat<F extends keyof SplatComponent>(field: F): Apply<SplatComponent[F]> {
  const apply = (entity: Entity, value: SplatComponent[F]) => {
    const current = normalizeSplat(entity.components.splat)
    if (!current || current[field] === value) return null
    const parsed = SplatComponentSchema.safeParse({ ...current, [field]: value })
    return parsed.success ? { components: { splat: parsed.data } } : null
  }
  return Object.assign(apply, { sliderField: { component: 'splat', field } })
}

/**
 * Turn and Real size: the offset turns and scales with them, so the splat keeps standing where it
 * stood (withTurnOrScale; sliders on them do the same). Tagged so they offer "Make a slider for this".
 */
function setFixNumber(field: 'turn' | 'scale'): Apply<number> {
  const apply = (entity: Entity, value: number) => {
    const current = normalizeSplat(entity.components.splat)
    if (!current || current.fix[field] === value || (field === 'scale' && !(value > 0))) return null
    return { components: { splat: { ...current, fix: withTurnOrScale(current.fix, { [field]: value }) } } }
  }
  return Object.assign(apply, { sliderField: { component: 'splat', field: `fix.${field}`, ...(field === 'turn' ? { min: 0, max: 360, step: 1, unit: '°' } : { min: 0.1, max: 5, step: 0.01 }) } })
}
const setTurn = setFixNumber('turn')
const setScale = setFixNumber('scale')

const UP_LABELS: Record<SplatUpAxis, string> = { y: 'Y up', '-y': 'Y down', z: 'Z up', '-z': 'Z down', x: 'X up', '-x': 'X down' }

/** Live status of the primary object's splat (loading, error, counts), polled while it changes. */
function useSplatStatus(id: string | undefined): { state: string; progress: number; error: string | null; count: number } | null {
  const [, tick] = useState(0)
  const instance = id ? editorSplats()?.instance(id) : null
  const cloud = instance?.cloud
  const busy = !!cloud && (cloud.state === 'loading' || cloud.state === 'coarse')
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(timer)
  }, [busy])
  if (!cloud) return null
  return { state: cloud.state, progress: cloud.progress, error: cloud.error, count: cloud.data?.originalCount ?? 0 }
}

function FilePicker({ ids, value, mixed }: { ids: readonly string[]; value: string; mixed: boolean }) {
  const [open, setOpen] = useState(false)
  const [drop, setDrop] = useState(false)
  const files = useProjectStore((s) => s.files)
  const list = useMemo(() => (open ? projectSplatFiles(files) : []), [files, open])
  const use = (file: string) => {
    setOpen(false)
    commitEntities(() => `Show ${splatName(file)} on ${describeEntities(ids)}`, ids, (e) => setSplat('file')(e, file))
  }
  return (
    <div
      className={cn('min-w-0 flex-1 rounded-md', drop && 'ring-1 ring-accent')}
      onDragOver={(e) => {
        if (!hasAssetDrag(e.dataTransfer)) return
        e.preventDefault()
        setDrop(true)
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        setDrop(false)
        const payload = getAssetDrag(e.dataTransfer)
        if (!payload) return
        e.preventDefault()
        if (!isSplatFileName(payload.path)) {
          toast.warning('That is not a splat file', { description: 'Use a .ply, .spz, .splat or .ksplat file.' })
          return
        }
        use(payload.path)
      }}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Splat file" className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-1.5 text-left text-sm text-fg hover:border-line-strong">
            <SplatThumb file={mixed ? '' : value} className="size-4" />
            <span className="min-w-0 flex-1 truncate">{mixed ? 'Mixed' : splatName(value)}</span>
            <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
        </PopoverTrigger>
        <PopoverContent padded align="start" className="w-72">
          {list.length ? (
            <div className="flex max-h-56 flex-col overflow-y-auto">
              {list.map((path) => (
                <button key={path} type="button" title={path} onClick={() => use(path)} className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-raised', value === path && 'bg-accent-soft')}>
                  <SplatThumb file={path} className="size-8" />
                  <span className="min-w-0 flex-1 truncate">{splatName(path)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="pb-1 text-xs text-fg-subtle">No splat files in this project yet.</p>
          )}
          <div className="pt-2">
            <Button
              size="sm"
              variant="secondary"
              icon={Import}
              fullWidth
              onClick={() => {
                setOpen(false)
                void importWithPicker(SPLATS_FOLDER).then((paths) => {
                  const file = paths.find(isSplatFileName)
                  if (file) use(file)
                })
              }}
            >
              Import from this computer…
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function UprightFix({ ids, up, mirror }: { ids: readonly string[]; up: SplatUpAxis; mirror: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="truncate text-left text-xs text-fg-subtle underline-offset-2 hover:text-fg hover:underline">
          Stands the wrong way up?
        </button>
      </PopoverTrigger>
      <PopoverContent padded align="start" className="w-64">
        <p className="pb-2 text-xs text-fg-subtle">Which way is up in the file? Most scans are "Y down". The file is not changed.</p>
        <div className="grid grid-cols-2 gap-1">
          {SPLAT_UP_AXES.map((axis) => (
            <button
              key={axis}
              type="button"
              onClick={() => setSplatUp(ids, axis)}
              className={cn('rounded-md border px-2 py-1 text-left text-sm', axis === up ? 'border-accent bg-accent-soft text-fg' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg')}
            >
              {UP_LABELS[axis]}
            </button>
          ))}
        </div>
        <div className="flex gap-1 pt-2">
          <Button size="sm" variant="ghost" icon={FlipHorizontal2} onClick={() => toggleSplatMirror(ids)}>
            {mirror ? 'Unmirror' : 'Mirror'}
          </Button>
          <Button size="sm" variant="ghost" icon={RotateCw} onClick={() => commitEntities('Turn the splat', ids, (e) => { const c = normalizeSplat(e.components.splat); return c ? setTurn(e, (c.fix.turn + 90) % 360) : null })}>
            Turn 90°
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export const SplatSection = memo(function SplatSection({ ids }: { ids: readonly string[] }) {
  // The stored values (stable references), filled in with defaults once per change.
  const raw = useEntitySlice(ids, (e) => e.components.splat)
  const comps = useMemo(() => raw.map((c) => normalizeSplat(c)).filter((c): c is SplatComponent => !!c), [raw])
  const primary = comps[comps.length - 1]
  const status = useSplatStatus(ids[ids.length - 1])
  if (!primary) return null
  const label = () => `Edit ${describeEntities(ids)} splat`
  const pick = <F extends keyof SplatComponent>(f: F) => comps.map((c) => c[f])
  const remove = () => commitEntities(() => `Remove splat from ${describeEntities(ids)}`, ids, (e) => (e.components.splat ? { components: { splat: null } } : null))
  const changedMore = comps.some(
    (c) => c.tint !== DEFAULTS.tint || c.opacity !== 1 || c.saturation !== 1 || c.detail !== 1 || c.fix.turn !== 0 || c.fix.scale !== 1,
  )
  const loading = status && (status.state === 'loading' || status.state === 'coarse')
  return (
    <Section
      title={<span title="A captured or generated place or object, made of soft points of colour">Splat</span>}
      icon={Sparkle}
      storageKey="inspector.splat"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Splat options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={LocateFixed} onSelect={() => recentreSplat(ids)}>
              Recentre on the object
            </DropdownMenuItem>
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove splat
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Field label="File">
        <FilePicker ids={ids} value={primary.file} mixed={new Set(pick('file')).size > 1} />
      </Field>
      {status?.state === 'error' ? <SectionNote tone="warning">{status.error}</SectionNote> : null}
      {loading ? <SectionNote>{status.state === 'coarse' ? 'Showing a quick preview while the full splat loads' : 'Reading the file'}… {Math.round(status.progress * 100)}%</SectionNote> : null}
      <Field label="Brightness">
        <BoundSlider ids={ids} values={pick('brightness')} label={label} apply={setSplat('brightness') as Apply<number>} min={0} max={3} step={0.01} aria-label="Splat brightness" />
      </Field>
      <Field label="Mood" hint="The scene's light (dusk, night, storms) tints it. Turn off for splats whose light is already the scene's.">
        <Switch
          checked={primary.followMood}
          onCheckedChange={(on) => commitEntities(() => (on ? 'Splat follows the mood' : 'Splat keeps its own light'), ids, (e) => setSplat('followMood')(e, on))}
          label="Follows the scene's mood"
        />
      </Field>
      <div className="flex gap-2">
        <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
        <div className="flex min-w-0 flex-1 items-center pb-0.5">
          <UprightFix ids={ids} up={primary.fix.up} mirror={primary.fix.mirror} />
        </div>
      </div>
      <More id="inspector.splat" changed={changedMore}>
        {status?.count ? <SectionNote>{status.count.toLocaleString('en-US')} splats in this file.</SectionNote> : null}
        <Field label="Tint">
          <BoundColor ids={ids} values={pick('tint')} label={label} apply={setSplat('tint') as Apply<string>} aria-label="Splat tint" />
        </Field>
        <Field label="Opacity">
          <BoundSlider ids={ids} values={pick('opacity')} label={label} apply={setSplat('opacity') as Apply<number>} min={0} max={1} step={0.01} aria-label="Splat opacity" />
        </Field>
        <Field label="Color" hint="0 grey, 1 as captured">
          <BoundSlider ids={ids} values={pick('saturation')} label={label} apply={setSplat('saturation') as Apply<number>} min={0} max={2} step={0.01} aria-label="Splat color" />
        </Field>
        <Field label="Detail" hint="Share of the Quality level's splats this one gets (more: sharper far away, slower)">
          <BoundSlider ids={ids} values={pick('detail')} label={label} apply={setSplat('detail') as Apply<number>} min={0.25} max={3} step={0.05} aria-label="Splat detail" />
        </Field>
        <Field label="Turn" hint="Around its up axis">
          <BoundNumber ids={ids} values={comps.map((c) => c.fix.turn)} label={label} apply={setTurn} min={-360} max={360} step={1} unit="°" precision={1} aria-label="Splat turn" />
        </Field>
        <Field label="Real size" hint="Scales the file to metres: 2 makes it twice as big">
          <BoundNumber ids={ids} values={comps.map((c) => c.fix.scale)} label={label} apply={setScale} min={0.001} max={1000} step={0.01} precision={3} aria-label="Splat real size" />
        </Field>
      </More>
    </Section>
  )
})
