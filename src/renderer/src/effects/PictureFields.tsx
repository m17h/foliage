/**
 * The Particles section's Picture and Palette rows (also the workbench's).
 *
 * Picture: a button showing the part's picture and its name; it opens a
 * picker of picture tiles, each with its preview: the engine's shapes
 * (drawn smooth, pixelated in 2D), the engine's own pixel art
 * (`builtin:sparkle`; "Edit a copy" makes one editable), the project's own
 * particle pictures, "Draw your own…" (a small pixel art document started
 * from what the part looks like now, opened in Pixel Studio; Back returns to
 * the effect, which follows every stroke as the document saves) and "Your
 * own picture…" (any pixel art document or image of the project). The picker
 * fits the window and scrolls.
 *
 * Palette: moves the whole effect onto a built-in palette or a project's
 * (a pixel art document's or a pixel style's), one undo step; each shows its
 * colors. Pixel art drawn as particle pictures is not offered as a palette.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Brush, ChevronDown, ChevronLeft, ImagePlus } from 'lucide-react'
import { isBuiltinEffect, isEffectPath, PARTICLE_SHAPES, type EffectDoc, type Emitter, type ParticleShape } from '@shared/effects/format'
import { BUILTIN_PALETTE_NAMES, isPaletteFile } from '@shared/effects/picture'
import { BUILTIN_PICTURES, builtinPicture, builtinPictureDoc, isBuiltinPicture } from '@shared/effects/builtin-pictures'
import type { FileNode } from '@shared/project'
import { buttonFieldSurface, IconButton, Popover, PopoverAnchor, PopoverContent, Select, toast, Tooltip, type SelectOptionEntry } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore, projectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { createPixelDocFile } from '@/store/pixel'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { shellStore } from '@/shell/shell-store'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { getFileIndex } from '@/panels/assets/file-index'
import { scenePixelsPerUnit } from '@/world/placed-art'
import type { EffectGesture } from './effect-files'
import { picturePath, pictureSide, startingPicture, effectPaletteColors } from './draw-picture'
import { editorPictures } from './pictures'
import { effectStyleNow, useProjectEffectStyle } from './effect-style'
import { isParticlePicture } from './palette-files'
import { shapePreview, usePicturePreview } from './picture-previews'
import { paletteName, paletteOption, usePaletteColors, useProjectPalettes } from './palette-options'
import { useProjectEffects } from './project-effects'
import type { PaletteChoice, ParticleField } from './particle-fields'

const NONE = '\u0000none'

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const isShape = (value: string) => (PARTICLE_SHAPES as readonly string[]).includes(value)
/** Pixel Studio's Back goes where the picture was chosen: the workbench, or the world. A particle picture is not placed in the scene by itself. */
const returnTo = () => ({ ...(shellStore.getState().screen === 'effect' ? { screen: 'effect' as const, label: 'the effect workbench' } : { screen: 'world' as const, label: 'the effect' }), noPlace: true })

/**
 * Names of the engine's pixel art, told apart from the engine's shapes of the same name ("Pixel
 * star" next to the smooth "Star"), so no two pictures share a name.
 */
function builtinPictureLabels(shapeLabels: ReadonlySet<string>): Map<string, string> {
  return new Map(BUILTIN_PICTURES.map((p) => [`builtin:${p.name}`, shapeLabels.has(p.label.toLowerCase()) ? `Pixel ${p.label.toLowerCase()}` : p.label]))
}

function allPaths(nodes: readonly FileNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    out.add(node.path.replaceAll('\\', '/'))
    if (node.children) allPaths(node.children, out)
  }
  return out
}

/** "coin" for a pixel art document, "runes.png" for an image. */
const fileLabel = (path: string) => basename(path).replace(/\.pixel\.json$/i, '')

/** The project's particle pictures: those its effects use, and pixel art kept next to its effects. */
function useProjectPictures(current: string): string[] {
  const files = useProjectStore((s) => s.files)
  const all = useMemo(() => getFileIndex(files).all.filter((n) => n.kind === 'file').map((n) => n.path.replaceAll('\\', '/')), [files])
  const effects = useMemo(() => all.filter((p) => isEffectPath(p)), [all])
  const reads = useProjectEffects(effects)
  return useMemo(() => {
    const used = new Set<string>()
    for (const read of reads.values()) for (const e of read.doc?.emitters ?? []) if (e.render.picture?.file && !isBuiltinPicture(e.render.picture.file)) used.add(e.render.picture.file)
    const out = new Set([...all.filter((p) => isParticlePicture(p, effects, used)), ...[...used].filter((p) => all.includes(p))])
    if (current && !isShape(current) && !isBuiltinPicture(current)) out.add(current)
    return [...out].sort((a, b) => fileLabel(a).localeCompare(fileLabel(b)))
  }, [all, effects, reads, current])
}

/** A picture's preview on a dark square (pixel art kept crisp). */
function PicturePreview({ value, className }: { value: string; className?: string }) {
  const shape = isShape(value)
  const url = usePicturePreview(shape ? null : value)
  const src = shape ? shapePreview(value as ParticleShape) : url
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-sm bg-[#22262e]', className)}>
      {src ? <img src={src} alt="" draggable={false} className={cn('size-[78%] object-contain', !shape && '[image-rendering:pixelated]')} /> : null}
    </span>
  )
}

function Tile({ value, label, selected, onPick, hint }: { value: string; label: string; selected: boolean; onPick: () => void; hint?: string }) {
  return (
    <Tooltip content={hint ?? label}>
      <button
        type="button"
        onClick={onPick}
        aria-label={label}
        aria-pressed={selected}
        data-picture={value}
        className={cn('group flex min-w-0 flex-col items-center gap-0.5 rounded-md p-1 text-2xs text-fg-muted hover:bg-hover hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent', selected && 'bg-accent-soft text-fg')}
      >
        <PicturePreview value={value} className={cn('size-10 border', selected ? 'border-accent' : 'border-transparent group-hover:border-line-strong')} />
        <span className="w-full truncate text-center">{label}</span>
      </button>
    </Tooltip>
  )
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="flex items-baseline gap-1.5 px-1 text-xs font-medium text-fg-muted">
        {title}
        {note ? <span className="truncate font-normal text-fg-subtle">{note}</span> : null}
      </h4>
      <div className="grid grid-cols-5 gap-0.5">{children}</div>
    </section>
  )
}

function ActionTile({ icon: Icon, label, hint, onClick, busy, testId }: { icon: typeof Brush; label: string; hint: string; onClick: () => void; busy?: boolean; testId?: string }) {
  return (
    <Tooltip content={hint}>
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        data-testid={testId}
        className="col-span-2 flex h-[58px] min-w-0 items-center gap-2 rounded-md border border-dashed border-line px-2 text-left text-xs text-fg-muted hover:border-line-strong hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50"
      >
        <Icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
        <span className="min-w-0 leading-4">{label}</span>
      </button>
    </Tooltip>
  )
}

export function PictureControl({
  field,
  value,
  gesture,
  doc,
  emitter,
  effect,
}: {
  field: ParticleField
  value: string
  gesture: EffectGesture<unknown>
  doc: EffectDoc
  emitter: Emitter
  /** The effect's file (or built-in) at the moment. */
  effect: string
}) {
  const [open, setOpen] = useState(false)
  /** The tiles, or the project's files ("Your own picture…"). */
  const [view, setView] = useState<'tiles' | 'files'>('tiles')
  const [drawing, setDrawing] = useState(false)
  const own = !isShape(value)
  const builtin = isBuiltinPicture(value)
  const c = field.control as Extract<ParticleField['control'], { kind: 'picture' }>
  const shapeLabels = useMemo(() => new Set(c.options.map((o) => o.label.toLowerCase())), [c.options])
  const pixelLabels = useMemo(() => builtinPictureLabels(shapeLabels), [shapeLabels])
  const project = useProjectPictures(value)
  const labelOf = (v: string) => (isShape(v) ? (c.options.find((o) => o.value === v)?.label ?? v) : (pixelLabels.get(v) ?? fileLabel(v)))
  const show = (next: boolean) => {
    setOpen(next)
    if (next) setView('tiles')
  }
  const pick = (v: string) => {
    show(false)
    if (v !== value) gesture.commit(v)
  }

  const draw = async () => {
    if (drawing) return
    setDrawing(true)
    show(false)
    try {
      const scene = useSceneStore.getState().doc
      const ppu = doc.pixel.pixelsPerUnit ?? scenePixelsPerUnit(scene) ?? 16
      // The effect's palette, else the project's effect style's, else the effect's own colors.
      const style = effectStyleNow()
      const palette =
        typeof doc.pixel.palette === 'string' && isPaletteFile(doc.pixel.palette)
          ? await editorPictures.paletteColors(doc.pixel.palette)
          : !doc.pixel.palette && style.colors?.length
            ? style.colors
            : effectPaletteColors(doc)
      const taken = allPaths(projectStore.getState().files)
      const path = picturePath(isBuiltinEffect(effect) ? 'effects/x' : effect, doc, emitter, taken)
      const made = startingPicture(emitter, pictureSide(emitter, ppu), palette, basename(path).replace(/\.pixel\.json$/i, ''))
      await createPixelDocFile(path, made)
      gesture.commit(path)
      // A particle picture, not a sprite: Pixel Studio offers no "Place in scene" for it.
      openPixelStudio(path, { returnTo: returnTo() })
    } catch (error) {
      toast.error('Could not make the picture', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setDrawing(false)
    }
  }

  /** An engine picture can't be changed: a copy in the project can, and the part draws the copy from now on. */
  const editCopy = async () => {
    const picture = builtinPicture(value)
    if (!picture || drawing) return
    setDrawing(true)
    try {
      const taken = allPaths(projectStore.getState().files)
      let path = `effects/${picture.name}.pixel.json`
      for (let n = 2; taken.has(path); n++) path = `effects/${picture.name}-${n}.pixel.json`
      await createPixelDocFile(path, builtinPictureDoc(picture))
      gesture.commit(path)
      openPixelStudio(path, { returnTo: returnTo() })
    } catch (error) {
      toast.error('Could not copy the picture', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setDrawing(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverAnchor asChild>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            onClick={() => show(!open)}
            aria-label={`${field.label}: ${labelOf(value)}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            data-testid="picture-choose"
            className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-0.5 text-left text-sm text-fg')}
          >
            <PicturePreview value={value} className="size-5" />
            <span className="min-w-0 flex-1 truncate">{labelOf(value)}</span>
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
          {own && value.toLowerCase().endsWith('.pixel.json') ? <IconButton label="Edit in Pixel Studio…" icon={Brush} onClick={() => openPixelStudio(value, { returnTo: returnTo() })} /> : null}
          {builtin ? <IconButton label="Edit a copy in Pixel Studio…" icon={Brush} onClick={() => void editCopy()} /> : null}
        </div>
      </PopoverAnchor>
      <PopoverContent
        padded={false}
        align="end"
        collisionPadding={12}
        className="flex w-[min(356px,calc(100vw-32px))] flex-col overflow-hidden"
        style={{ maxHeight: 'min(520px, var(--radix-popover-content-available-height))' }}
        data-testid="picture-picker"
      >
        {view === 'files' ? (
          <>
            <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line px-1">
              <IconButton label="Back to the pictures" icon={ChevronLeft} onClick={() => setView('tiles')} />
              <span className="text-xs font-medium text-fg-muted">Your own picture</span>
            </div>
            <ImagePicker value={own && !builtin ? value : null} pixelDocs aria-label="Your pictures" onPick={(path) => (path ? pick(path) : show(false))} />
          </>
        ) : (
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-2">
            <Group title="Shapes" note="smooth in 3D, pixelated in 2D">
              {c.options.map((o) => (
                <Tile key={o.value} value={o.value} label={o.label} selected={value === o.value} onPick={() => pick(o.value)} />
              ))}
            </Group>
            <Group title="Pixel art" note="tinted by the part's colors">
              {BUILTIN_PICTURES.map((p) => {
                const v = `builtin:${p.name}`
                return <Tile key={v} value={v} label={pixelLabels.get(v) ?? p.label} hint={p.description} selected={value === v} onPick={() => pick(v)} />
              })}
            </Group>
            <Group title="This project">
              {project.map((path) => (
                <Tile key={path} value={path} label={fileLabel(path)} hint={path} selected={value === path} onPick={() => pick(path)} />
              ))}
              <ActionTile icon={Brush} label="Draw your own…" hint="Draw this particle in Pixel Studio, started from how it looks now" onClick={() => void draw()} busy={drawing} testId="picture-draw" />
              <ActionTile icon={ImagePlus} label="Your own picture…" hint="Any pixel art or image of the project" onClick={() => setView('files')} testId="picture-own" />
            </Group>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function PaletteControl({ field, value, gesture }: { field: ParticleField; value: string; gesture: EffectGesture<unknown> }) {
  // The project's effect style's palette is marked, so moving an effect onto it is one obvious pick.
  const stylePalette = useProjectEffectStyle().style.palette
  const styleSpec = typeof stylePalette === 'string' ? stylePalette : null
  const [busy, setBusy] = useState(false)
  const project = useProjectPalettes()
  const other = value && value !== 'colors' && !BUILTIN_PALETTE_NAMES.includes(value) && !project.includes(value) ? value : null
  const colors = usePaletteColors(useMemo(() => [...BUILTIN_PALETTE_NAMES, ...project, ...(other ? [other] : [])], [project, other]))
  const options = useMemo<SelectOptionEntry[]>(() => {
    const out: SelectOptionEntry[] = [{ value: NONE, label: 'Its own colors' }]
    if (value === 'colors') out.push({ value: 'colors', label: 'Its own list of colors' })
    if (other) out.push(paletteOption(other, colors))
    const styled = (v: string) => (v === styleSpec ? `${paletteName(v)} (effect style)` : paletteName(v))
    out.push('separator', { group: 'Built-in palettes', options: BUILTIN_PALETTE_NAMES.map((n) => paletteOption(n, colors, styled(n))) })
    if (project.length) out.push({ group: 'This project', options: project.map((p) => paletteOption(p, colors, styled(p))) })
    return out
  }, [value, other, project, styleSpec, colors])

  const pick = async (v: string) => {
    if (v === NONE) return gesture.commit('')
    if (v === 'colors') return
    if (!isPaletteFile(v)) return gesture.commit(v)
    setBusy(true)
    try {
      const list = await editorPictures.paletteColors(v)
      if (!list?.length) {
        toast.error('That palette could not be read', { description: `${basename(v)} has no colors the effect can use.` })
        return
      }
      const choice: PaletteChoice = { spec: v, colors: list }
      gesture.commit(choice)
    } finally {
      setBusy(false)
    }
  }

  return <Select value={value || NONE} options={options} disabled={busy} className="flex-1" aria-label={field.label} onValueChange={(v) => void pick(v)} />
}
