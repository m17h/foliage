/**
 * The inspector section of a decal: which image it shows (built-in decals
 * first, then the project's images), how strongly, and its tint; how it
 * changes the surface (color, bumps, shine, wetness), how it fades and its
 * draw order are under More. The object's box is the decal: scale it to
 * resize, turn it to put the decal on a wall.
 */
import { memo, useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import { ChevronDown, Ellipsis, Image as ImageIcon, Stamp, Trash } from 'lucide-react'
import { BUILTIN_DECALS, DECAL_INFO, DecalComponentSchema, builtinDecalName, resolveDecal, type DecalComponent } from '@shared/surface/decal'
import { isTextureImagePath } from '@shared/material'
import type { Entity } from '@shared/scene'
import type { FileNode } from '@shared/project'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, More, Popover, PopoverContent, PopoverTrigger, Section, toast } from '@/components/ui'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { useProjectStore } from '@/store/project'
import { BoundCheckbox, BoundColor, BoundNumber, BoundSlider, type Apply } from '@/panels/inspector/bound-fields'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { decalSwatch } from './swatches'
import { MaterialField } from '@/panels/inspector/MaterialField'

const DEFAULTS = DecalComponentSchema.parse({})

function setDecal<F extends keyof DecalComponent>(field: F): Apply<DecalComponent[F] | undefined> {
  return (entity: Entity, value) => {
    const current = entity.components.decal as DecalComponent | undefined
    if (!current || current[field] === value) return null
    const next: Record<string, unknown> = { ...current, [field]: value }
    if (value === undefined) delete next[field]
    const parsed = DecalComponentSchema.safeParse(next)
    return parsed.success ? { components: { decal: parsed.data } } : null
  }
}

function imageLabel(ref: string): string {
  const builtin = builtinDecalName(ref)
  if (builtin) return DECAL_INFO[builtin].label
  return ref.slice(ref.lastIndexOf('/') + 1).replace(/\.[a-z0-9]+$/i, '')
}

function collectImages(nodes: FileNode[], out: string[]): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') collectImages(node.children ?? [], out)
    else if (isTextureImagePath(node.path) && !node.path.endsWith('.paint.png')) out.push(node.path)
  }
  return out
}

function DecalThumb({ image, className }: { image: string; className?: string }) {
  const url = decalSwatch(image, 48) ?? (isTextureImagePath(image) ? projectFileUrl(image) : null)
  return <span aria-hidden className={cn('shrink-0 rounded-sm border border-line bg-raised bg-cover bg-center', className)} style={url ? { backgroundImage: `url(${url})` } : undefined} />
}

function ImagePicker({ value, mixed, onChange }: { value: string; mixed: boolean; onChange: (image: string) => void }) {
  const [open, setOpen] = useState(false)
  const [drop, setDrop] = useState(false)
  const files = useProjectStore((s) => s.files)
  const images = useMemo(() => (open ? collectImages(files, []).slice(0, 80) : []), [files, open])
  const choose = (image: string) => {
    setOpen(false)
    onChange(image)
  }
  const onDrop = (e: DragEvent) => {
    setDrop(false)
    const payload = getAssetDrag(e.dataTransfer)
    if (!payload) return
    e.preventDefault()
    if (!isTextureImagePath(payload.path)) {
      toast.warning('A decal needs an image', { description: 'Use a PNG, JPEG or WebP; its transparent parts stay clear.' })
      return
    }
    onChange(payload.path)
  }
  return (
    <div
      className={cn('min-w-0 flex-1 rounded-md', drop && 'ring-1 ring-accent')}
      onDragOver={(e) => {
        if (!hasAssetDrag(e.dataTransfer)) return
        const peek = peekAssetDrag()
        if (peek && !isTextureImagePath(peek.path)) return
        e.preventDefault()
        setDrop(true)
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={onDrop}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Decal image" className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-1.5 text-left text-sm text-fg hover:border-line-strong">
            <DecalThumb image={mixed ? '' : value} className="size-4" />
            <span className="min-w-0 flex-1 truncate">{mixed ? 'Mixed' : imageLabel(value)}</span>
            <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
        </PopoverTrigger>
        <PopoverContent padded align="start" className="w-72">
          <div className="pb-1 text-2xs font-medium uppercase tracking-wide text-fg-subtle">Built in</div>
          <div className="grid grid-cols-4 gap-1.5">
            {BUILTIN_DECALS.map((name) => {
              const ref = `builtin:${name}`
              return (
                <button
                  key={name}
                  type="button"
                  title={DECAL_INFO[name].description}
                  onClick={() => choose(ref)}
                  className={cn('flex min-w-0 flex-col items-center gap-1 rounded-md border p-1', value === ref && !mixed ? 'border-accent bg-accent-soft' : 'border-transparent hover:border-line')}
                >
                  <DecalThumb image={ref} className="size-10" />
                  <span className="w-full truncate text-center text-2xs text-fg-muted">{DECAL_INFO[name].label}</span>
                </button>
              )
            })}
          </div>
          {images.length ? (
            <>
              <div className="pt-2.5 pb-1 text-2xs font-medium uppercase tracking-wide text-fg-subtle">In this project</div>
              <div className="flex max-h-40 flex-col overflow-y-auto">
                {images.map((path) => (
                  <button key={path} type="button" title={path} onClick={() => choose(path)} className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-raised', value === path && 'bg-accent-soft')}>
                    <DecalThumb image={path} className="size-4" />
                    <span className="min-w-0 flex-1 truncate">{imageLabel(path)}</span>
                    <ImageIcon size={12} strokeWidth={1.75} className="shrink-0 text-fg-subtle" aria-hidden />
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <p className="pt-2 text-xs text-fg-subtle">Drop an image from Assets on this field, or Shift-drop one on a surface in the view.</p>
        </PopoverContent>
      </Popover>
    </div>
  )
}

export const DecalSection = memo(function DecalSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.decal as DecalComponent | undefined).filter((c): c is DecalComponent => !!c)
  const label = () => `Edit ${describeEntities(ids)} decal`
  const pick = <F extends keyof DecalComponent>(f: F) => comps.map((c) => c[f])
  const primary = comps[comps.length - 1]
  if (!primary) return null
  const look = resolveDecal(primary)
  const remove = () => commitEntities(() => `Remove decal from ${describeEntities(ids)}`, ids, (e) => (e.components.decal ? { components: { decal: null } } : null))
  const changedMore = comps.some((c) => c.material || c.colorAmount !== DEFAULTS.colorAmount || c.normal !== undefined || c.roughness !== undefined || c.wetness !== undefined || c.angleFade !== DEFAULTS.angleFade || c.order !== DEFAULTS.order)
  return (
    <Section
      title={<span title="Projects an image onto whatever is under it">Decal</span>}
      icon={Stamp}
      storageKey="inspector.decal"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Decal options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove decal
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Field label="Image">
        <ImagePicker
          value={primary.image}
          mixed={new Set(pick('image')).size > 1}
          onChange={(image) => commitEntities(() => `Use ${imageLabel(image)} on ${describeEntities(ids)}`, ids, (e) => setDecal('image')(e, image))}
        />
      </Field>
      <Field label="Strength">
        <BoundSlider ids={ids} values={pick('opacity')} label={label} apply={setDecal('opacity') as Apply<number>} min={0} max={1} step={0.01} aria-label="Decal strength" />
      </Field>
      <Field label="Tint">
        <BoundColor ids={ids} values={pick('color')} label={label} apply={setDecal('color') as Apply<string>} aria-label="Decal tint" />
      </Field>
      <SectionNote>Scale the object to resize it; turn it to put it on a wall.</SectionNote>
      <More id="inspector.decal" changed={changedMore}>
        <Field label="Fill with" hint="A material whose look fills the image's shape (moss, sand, rust…)">
          <MaterialField
            value={primary.material}
            mixed={new Set(comps.map((c) => c.material ?? '')).size > 1}
            color="#808080"
            noneLabel="The image's own colors"
            onChange={(ref) => commitEntities(() => `Fill ${describeEntities(ids)} decal`, ids, (e) => setDecal('material')(e, ref))}
          />
        </Field>
        <Field label="Color" hint="How much it changes the color under it (0: only bumps and shine, like a wet footprint)">
          <BoundSlider ids={ids} values={pick('colorAmount')} label={label} apply={setDecal('colorAmount') as Apply<number>} min={0} max={1} step={0.01} aria-label="Decal color amount" />
        </Field>
        <Field label="Bumps">
          <BoundSlider ids={ids} values={comps.map((c) => resolveDecal(c).normal)} label={label} apply={setDecal('normal') as Apply<number>} min={0} max={2} step={0.01} aria-label="Decal bumps" />
        </Field>
        <Field label="Wet" hint="Darker and glossy, like water">
          <BoundSlider ids={ids} values={comps.map((c) => resolveDecal(c).wetness)} label={label} apply={setDecal('wetness') as Apply<number>} min={0} max={1} step={0.01} aria-label="Decal wetness" />
        </Field>
        <Field label="Shine" hint="Changes how glossy the surface is under it">
          <div className="flex flex-1 items-center gap-3">
            <BoundCheckbox ids={ids} values={comps.map((c) => resolveDecal(c).roughness >= 0)} label={label} apply={((e: Entity, on: boolean) => setDecal('roughness')(e, on ? 0.5 : undefined)) as Apply<boolean>} text="Change" aria-label="Change shine" />
            {look.roughness >= 0 ? (
              <BoundSlider ids={ids} values={comps.map((c) => Math.max(0, resolveDecal(c).roughness))} label={label} apply={setDecal('roughness') as Apply<number>} min={0} max={1} step={0.01} aria-label="Decal roughness" />
            ) : null}
          </div>
        </Field>
        <Field label="Fade on sides" hint="Fades where the surface turns away from the decal">
          <BoundSlider ids={ids} values={pick('angleFade')} label={label} apply={setDecal('angleFade') as Apply<number>} min={0} max={1} step={0.01} aria-label="Fade on sides" />
        </Field>
        <Field label="Draw order" hint="Higher draws over lower">
          <BoundNumber ids={ids} values={pick('order')} label={label} apply={setDecal('order') as Apply<number>} min={-1000} max={1000} step={1} precision={0} aria-label="Decal draw order" />
        </Field>
      </More>
    </Section>
  )
})
