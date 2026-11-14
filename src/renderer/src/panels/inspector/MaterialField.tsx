/**
 * The mesh section's Material field: what the surface is made of. A button
 * shows the current material (a swatch made from its texture); it opens a
 * picker with the built-in materials (no files needed) and the project's
 * material files and images. Images and material files dragged from Assets
 * can be dropped on it. "Plain color" goes back to the mesh's own color.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { ChevronDown, FileJson, FilePlus, Image as ImageIcon, Palette } from 'lucide-react'
import { createMaterialFile, fieldsFrom } from './material-files'
import {
  BUILTIN_INFO,
  BUILTIN_MATERIALS,
  BUILTIN_PREFIX,
  LAYER_ONLY_BUILTINS,
  builtinName,
  isMaterialPath,
  isTextureImagePath,
  type BuiltinMaterial,
} from '@shared/material'
import { PRESET_INFO, PRESET_MATERIALS, presetName } from '@shared/surface/presets'
import { refSwatch } from '@/surfaces/swatches'
import type { FileNode } from '@shared/project'
import { builtinPixels } from '@runtime/render/materials/builtin-textures'
import { Popover, PopoverContent, PopoverTrigger, toast } from '@/components/ui'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { useProjectStore } from '@/store/project'

const swatches = new Map<BuiltinMaterial, string>()

/** A small picture of a built-in material (its texture tinted by its color), made once. */
function builtinSwatch(name: BuiltinMaterial): string {
  let url = swatches.get(name)
  if (url) return url
  const pixels = builtinPixels(name)
  const size = 48
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(size, size)
  const tint = BUILTIN_INFO[name].fields.color ?? '#ffffff'
  const n = Number.parseInt(tint.slice(1), 16)
  const t = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const step = pixels.size / size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (Math.floor(y * step) * pixels.size + Math.floor(x * step)) * 4
      const o = (y * size + x) * 4
      for (let c = 0; c < 3; c++) image.data[o + c] = Math.round((pixels.color[i + c]! * t[c]!) / 255 / 0.8)
      image.data[o + 3] = name === 'glass' ? 120 : 255
    }
  }
  ctx.putImageData(image, 0, 0)
  url = canvas.toDataURL()
  swatches.set(name, url)
  return url
}

function fileName(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return base.replace(/\.material\.json$/i, '').replace(/\.[a-z0-9]+$/i, '')
}

/** Name shown for a material reference. */
export function materialLabel(ref: string | undefined): string {
  if (!ref) return 'Plain color'
  const builtin = builtinName(ref)
  if (builtin) return BUILTIN_INFO[builtin].label
  const preset = presetName(ref)
  if (preset) return PRESET_INFO[preset].label
  return fileName(ref)
}

/** Built-ins offered as whole materials (layer-only ones like cracks show in the layers list). */
const OFFERED_BUILTINS = BUILTIN_MATERIALS.filter((name) => !LAYER_ONLY_BUILTINS.includes(name))

function Swatch({ source: value, color, className }: { source?: string; color: string; className?: string }) {
  const classic = value ? builtinName(value) : null
  // Ready-made and built-in materials (but water and glass): lit pictures made from their layers.
  const rich = value && (presetName(value) || (classic && classic !== 'water' && classic !== 'glass')) ? value : null
  const builtin = rich ? null : classic
  const [richUrl, setRichUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!rich) return
    const id = window.setTimeout(() => setRichUrl(refSwatch(rich, 64)), 0)
    return () => window.clearTimeout(id)
  }, [rich])
  const [url, setUrl] = useState<string | null>(builtin ? (swatches.get(builtin) ?? null) : null)
  useEffect(() => {
    if (!builtin) return
    if (swatches.has(builtin)) {
      setUrl(swatches.get(builtin)!)
      return
    }
    // Made off the click that opened the picker.
    const id = window.setTimeout(() => setUrl(builtinSwatch(builtin)), 0)
    return () => window.clearTimeout(id)
  }, [builtin])
  const base = cn('shrink-0 rounded-sm border border-line bg-cover bg-center', className)
  if (!value) return <span aria-hidden className={base} style={{ background: color }} />
  if (rich) return <span aria-hidden className={base} style={{ backgroundImage: richUrl ? `url(${richUrl})` : undefined, backgroundColor: '#555' }} />
  if (builtin) return <span aria-hidden className={base} style={{ backgroundImage: url ? `url(${url})` : undefined, backgroundColor: BUILTIN_INFO[builtin].fields.color }} />
  if (isTextureImagePath(value)) return <span aria-hidden className={base} style={{ backgroundImage: `url(${projectFileUrl(value)})` }} />
  return (
    <span aria-hidden className={cn(base, 'flex items-center justify-center text-fg-subtle')}>
      <FileJson size={12} strokeWidth={1.75} />
    </span>
  )
}

function collect(nodes: FileNode[], out: string[]): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') collect(node.children ?? [], out)
    else if (isMaterialPath(node.path) || isTextureImagePath(node.path)) out.push(node.path)
  }
  return out
}

const accepts = (path: string) => isMaterialPath(path) || isTextureImagePath(path)

export function MaterialField({
  value,
  mixed,
  color,
  plain,
  noneLabel = 'Plain color',
  onChange,
}: {
  /** What "no material" is called here (default "Plain color"). */
  noneLabel?: string
  /** The primary selection's material reference (undefined: plain color). */
  value: string | undefined
  mixed: boolean
  /** The mesh's own color (shown for "Plain color"). */
  color: string
  /** The mesh's own plain values (a new material starts from them when there is none). */
  plain?: { metalness: number; roughness: number }
  onChange: (ref: string | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const [drop, setDrop] = useState<'none' | 'ok' | 'bad'>('none')
  const depth = useRef(0)
  const files = useProjectStore((s) => s.files)
  const projectRefs = useMemo(() => (open ? collect(files, []).slice(0, 80) : []), [files, open])
  const materials = projectRefs.filter(isMaterialPath)
  const images = projectRefs.filter(isTextureImagePath)

  const choose = (ref: string | undefined) => {
    setOpen(false)
    onChange(ref)
  }

  const judge = (event: DragEvent) => {
    if (!hasAssetDrag(event.dataTransfer)) return 'none' as const
    const peek = peekAssetDrag()
    return !peek || accepts(peek.path) ? ('ok' as const) : ('bad' as const)
  }

  return (
    <div
      className={cn('min-w-0 flex-1 rounded-md', drop === 'ok' && 'ring-1 ring-accent', drop === 'bad' && 'ring-1 ring-warning')}
      onDragEnter={(e) => {
        const next = judge(e)
        if (next === 'none') return
        depth.current++
        setDrop(next)
      }}
      onDragOver={(e) => {
        const next = judge(e)
        if (next === 'none') return
        e.preventDefault()
        e.dataTransfer.dropEffect = next === 'ok' ? 'copy' : 'none'
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setDrop('none')
      }}
      onDrop={(e) => {
        depth.current = 0
        setDrop('none')
        const payload = getAssetDrag(e.dataTransfer)
        if (!payload) return
        e.preventDefault()
        if (!accepts(payload.path)) {
          toast.warning('That file can’t be a material', { description: 'Use an image (PNG, JPEG, WebP) or a .material.json file.' })
          return
        }
        onChange(payload.path)
      }}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Material"
            className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-1.5 text-left text-sm text-fg hover:border-line-strong"
          >
            <Swatch source={mixed ? undefined : value} color={color} className="size-4" />
            <span className="min-w-0 flex-1 truncate">{mixed ? 'Mixed' : value ? materialLabel(value) : noneLabel}</span>
            <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
        </PopoverTrigger>
        <PopoverContent padded align="start" className="max-h-[min(640px,80vh)] w-72 overflow-y-auto">
          <button
            type="button"
            onClick={() => choose(undefined)}
            className={cn('mb-2 flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-raised', !value && !mixed && 'bg-accent-soft')}
          >
            <Palette size={14} strokeWidth={1.75} className="text-fg-subtle" aria-hidden />
            {noneLabel}
          </button>
          <div className="pb-1 text-2xs font-medium uppercase tracking-wide text-fg-subtle">Ready-made</div>
          <div className="grid grid-cols-4 gap-1.5 pb-2">
            {PRESET_MATERIALS.map((name) => {
              const ref = `${BUILTIN_PREFIX}${name}`
              const checked = value === ref && !mixed
              return (
                <button
                  key={name}
                  type="button"
                  title={PRESET_INFO[name].description}
                  onClick={() => choose(ref)}
                  className={cn('flex min-w-0 flex-col items-center gap-1 rounded-md border p-1', checked ? 'border-accent bg-accent-soft' : 'border-transparent hover:border-line')}
                >
                  <Swatch source={ref} color={color} className="size-10" />
                  <span className="line-clamp-2 w-full text-center text-2xs leading-tight text-fg-muted">{PRESET_INFO[name].label}</span>
                </button>
              )
            })}
          </div>
          <div className="pb-1 text-2xs font-medium uppercase tracking-wide text-fg-subtle">Built in</div>
          <div className="grid grid-cols-4 gap-1.5">
            {OFFERED_BUILTINS.map((name) => {
              const ref = `${BUILTIN_PREFIX}${name}`
              const checked = value === ref && !mixed
              return (
                <button
                  key={name}
                  type="button"
                  title={BUILTIN_INFO[name].description}
                  onClick={() => choose(ref)}
                  className={cn('flex min-w-0 flex-col items-center gap-1 rounded-md border p-1', checked ? 'border-accent bg-accent-soft' : 'border-transparent hover:border-line')}
                >
                  <Swatch source={ref} color={color} className="size-10" />
                  <span className="w-full truncate text-center text-2xs text-fg-muted">{BUILTIN_INFO[name].label}</span>
                </button>
              )
            })}
          </div>
          {materials.length + images.length > 0 ? (
            <>
              <div className="pt-2.5 pb-1 text-2xs font-medium uppercase tracking-wide text-fg-subtle">In this project</div>
              <div className="flex max-h-40 flex-col overflow-y-auto">
                {[...materials, ...images].map((path) => (
                  <button
                    key={path}
                    type="button"
                    title={path}
                    onClick={() => choose(path)}
                    className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-raised', value === path && 'bg-accent-soft')}
                  >
                    <Swatch source={path} color={color} className="size-4" />
                    <span className="min-w-0 flex-1 truncate">{fileName(path)}</span>
                    {isTextureImagePath(path) ? <ImageIcon size={12} strokeWidth={1.75} className="shrink-0 text-fg-subtle" aria-hidden /> : null}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {!mixed ? (
            <button
              type="button"
              onClick={async () => {
                setOpen(false)
                const fields = await fieldsFrom(value, { color, metalness: plain?.metalness ?? 0, roughness: plain?.roughness ?? 0.65 })
                const path = await createMaterialFile(value ? materialLabel(value) : 'material', fields)
                if (!path) return
                onChange(path)
                toast.success(`Made ${path.slice(path.lastIndexOf('/') + 1)}`, { description: 'Adjust it below, or add images to it in any text editor.' })
              }}
              className="mt-2 flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm text-fg-muted hover:bg-raised hover:text-fg"
            >
              <FilePlus size={14} strokeWidth={1.75} className="text-fg-subtle" aria-hidden />
              New material from this…
            </button>
          ) : null}
          <p className="pt-2 text-xs text-fg-subtle">Drop an image or material file from Assets on this field, or Alt-drop an image on a mesh.</p>
        </PopoverContent>
      </Popover>
    </div>
  )
}
