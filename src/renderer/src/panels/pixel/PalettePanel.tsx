/**
 * The document's palette as the source of every color: swatches grouped by
 * ramp (darkest to lightest, the order shading follows), click for the
 * first color, Shift+click for the second. Colors are added, edited,
 * reordered, built into ramps, swapped for a built-in or project style
 * palette, shown where they are used and replaced everywhere, all through
 * the document operations, so staying on the palette is the natural path.
 */
import { useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import { Eye, LayoutGrid, Palette as PaletteIcon, Pencil, Plus, Rows3, SwatchBook, Trash2, Waypoints } from 'lucide-react'
import { toHex } from '@shared/pixel/color'
import type { PaletteColor, Ramp } from '@shared/pixel/format'
import { buildPaletteModel } from '@shared/pixel/palette-model'
import { BUILTIN_PALETTES } from '@shared/pixel/palettes'
import { BUILTIN_STYLES, PIXEL_STYLE_SUFFIX, parsePixelStyle } from '@shared/pixel/styles'
import {
  Button,
  ColorPicker,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Section,
  Tooltip,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { readProjectText } from '@/lib/project-files'
import { beginPixelGesture, file as pixelFile } from '@/store/pixel'
import { useProjectStore } from '@/store/project'
import { userApply } from './actions'
import { useDocField, useDocUi } from './hooks'
import { useStudioContext } from './studio-context'
import { useStudio } from './studio-store'
import { RampCycleControl } from './RampCycleControl'

type Layout = 'ramps' | 'all'

export function PalettePanel({ path }: { path: string }) {
  const palette = useDocField(path, (d) => d.palette) ?? []
  const ramps = useDocField(path, (d) => d.ramps) ?? []
  const ui = useDocUi(path)
  const patchDoc = useStudio((s) => s.patchDoc)
  const { usage, setUsage } = useStudioContext()
  const [layout, setLayout] = useState<Layout>('ramps')
  const [editing, setEditing] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [drag, setDrag] = useState<number | null>(null)

  // Ramps the document defines, then the colors in none of them (grouped by hue like the helpers do).
  const groups = useMemo(() => {
    const model = buildPaletteModel(palette.map((p) => p.color), ramps)
    const named = new Map(model.ramps.map((r, i) => [i, ramps.find((x) => x.colors.length && x.colors.every((c) => r.includes(c)) && r.every((c) => x.colors.includes(c)))?.name ?? null]))
    return model.ramps.map((values, i) => ({ name: named.get(i) ?? null, explicit: !!model.explicit[values[0]!], values }))
  }, [palette, ramps])

  const rampNamed = (name: string) => ramps.find((r) => r.name === name)
  const pick = (value: number, secondary: boolean) => patchDoc(path, secondary ? { secondary: value } : { primary: value })

  const reorder = (from: number, to: number) => {
    if (from === to) return
    const order = palette.map((_, i) => i)
    order.splice(from, 1)
    order.splice(to, 0, from)
    // Pixels and ramps follow their colors exactly (moveColor), and so do the two current colors.
    const position = new Map(order.map((old, i) => [old + 1, i + 1]))
    if (userApply(path, [{ op: 'moveColor', color: from + 1, index: to + 1 }], 'Reorder colors')) {
      patchDoc(path, (u) => ({ primary: position.get(u.primary) ?? u.primary, secondary: position.get(u.secondary) ?? u.secondary }))
    }
  }

  const swatch = (value: number) => {
    const c = palette[value - 1]
    if (!c) return null
    return (
      <Swatch
        key={value}
        path={path}
        value={value}
        color={c}
        palette={palette}
        primary={ui.primary === value}
        secondary={ui.secondary === value}
        showing={usage === value}
        editing={editing === value}
        draggable={layout === 'all'}
        dropTarget={drag !== null && drag !== value}
        onPick={pick}
        onEdit={(open) => setEditing(open ? value : null)}
        onShowUsage={() => setUsage(usage === value ? null : value)}
        onDragStart={() => setDrag(value)}
        onDrop={() => {
          if (drag !== null) reorder(drag - 1, value - 1)
          setDrag(null)
        }}
      />
    )
  }

  return (
    <Section
      title="Colors"
      icon={PaletteIcon}
      storageKey="pixel.palette"
      actions={
        <>
          <IconButton label={layout === 'ramps' ? 'Show all colors in order (drag to reorder)' : 'Group colors by ramp'} icon={layout === 'ramps' ? LayoutGrid : Rows3} onClick={() => setLayout(layout === 'ramps' ? 'all' : 'ramps')} />
          <AddColor path={path} open={adding} onOpenChange={setAdding} />
          <PaletteMenu path={path} />
        </>
      }
      contentClassName="flex flex-col gap-1.5 px-3 pb-3"
    >
      <div className="flex items-center gap-2 text-xs text-fg-subtle">
        <span className="flex items-center gap-1.5">
          <span className={cn('size-3.5 rounded-sm border border-line-strong', !ui.primary && 'pixel-transparent')} style={ui.primary && palette[ui.primary - 1] ? { background: toHex(palette[ui.primary - 1]!.color) } : undefined} />
          <span className="max-w-24 truncate text-fg-muted">{ui.primary ? palette[ui.primary - 1]?.name : 'transparent'}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn('size-3.5 rounded-sm border border-line-strong', !ui.secondary && 'pixel-transparent')} style={ui.secondary && palette[ui.secondary - 1] ? { background: toHex(palette[ui.secondary - 1]!.color) } : undefined} />
          <span className="max-w-24 truncate">{ui.secondary ? palette[ui.secondary - 1]?.name : 'transparent'}</span>
        </span>
        <span className="flex-1" />
        <Tooltip content="Transparent: erase with the pencil or fill">
          <button
            type="button"
            aria-label="Transparent"
            aria-pressed={ui.primary === 0}
            onClick={(e) => pick(0, e.shiftKey)}
            className={cn('pixel-transparent size-4 rounded-sm border', ui.primary === 0 ? 'border-accent ring-1 ring-accent' : 'border-line-strong')}
          />
        </Tooltip>
      </div>
      {!palette.length ? (
        <p className="py-2 text-xs text-fg-subtle">No colors yet. Add one, or pick a ready-made palette from the menu.</p>
      ) : layout === 'ramps' ? (
        <div className="flex flex-col gap-1" role="listbox" aria-label="Palette by ramp">
          {groups.map((g, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <div className="flex flex-wrap gap-px rounded-sm bg-app p-px">{g.values.map(swatch)}</div>
              {g.explicit && g.name ? <span className="min-w-0 flex-1 truncate text-2xs text-fg-faint">{g.name}</span> : null}
              {/* Color cycling (RampCycleControl): water, lava, runes moving along the ramp. */}
              {g.explicit && g.name && rampNamed(g.name) ? <RampCycleControl path={path} ramp={rampNamed(g.name)!} palette={palette} /> : null}
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-px rounded-sm bg-app p-px" role="listbox" aria-label="Palette in order" onDragEnd={() => setDrag(null)}>
          {palette.map((_, i) => swatch(i + 1))}
        </div>
      )}
      <p className="text-2xs text-fg-faint">Click: first color · Shift+click: second · Right-click for more</p>
    </Section>
  )
}

function Swatch(props: {
  path: string
  value: number
  color: PaletteColor
  palette: PaletteColor[]
  primary: boolean
  secondary: boolean
  showing: boolean
  editing: boolean
  draggable: boolean
  dropTarget: boolean
  onPick(value: number, secondary: boolean): void
  onEdit(open: boolean): void
  onShowUsage(): void
  onDragStart(): void
  onDrop(): void
}) {
  const { path, value, color, palette } = props
  const hex = toHex(color.color)
  const [over, setOver] = useState(false)
  const gesture = useMemo(() => ({ current: null as ReturnType<typeof beginPixelGesture> | null }), [])
  const onDragOver = (e: DragEvent) => {
    if (!props.dropTarget) return
    e.preventDefault()
    setOver(true)
  }
  return (
    <Popover open={props.editing} onOpenChange={props.onEdit}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <PopoverAnchor asChild>
            <button
              type="button"
              role="option"
              aria-selected={props.primary}
              aria-label={`${color.name} ${hex}${props.primary ? ', first color' : ''}${props.secondary ? ', second color' : ''}`}
              title={`${value} · ${color.name} · ${hex}`}
              draggable={props.draggable}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                props.onDragStart()
              }}
              onDragOver={onDragOver}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setOver(false)
                props.onDrop()
              }}
              onClick={(e) => props.onPick(value, e.shiftKey)}
              onDoubleClick={() => props.onEdit(true)}
              className={cn(
                'relative size-[18px] shrink-0 rounded-[2px] outline-none focus-visible:ring-2 focus-visible:ring-accent',
                props.primary && 'z-10 ring-2 ring-fg ring-offset-1 ring-offset-app',
                props.secondary && !props.primary && 'z-10 ring-1 ring-fg-muted',
                over && 'ring-2 ring-accent',
              )}
              style={{ background: hex }}
            >
              {props.showing ? <span aria-hidden className="absolute inset-[5px] rounded-full border-2 border-white mix-blend-difference" /> : null}
            </button>
          </PopoverAnchor>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-56">
          <ContextMenuItem icon={Pencil} onSelect={() => props.onEdit(true)}>
            Edit color…
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => props.onPick(value, true)}>Use as second color</ContextMenuItem>
          <ContextMenuItem icon={Eye} onSelect={props.onShowUsage}>
            {props.showing ? 'Stop showing where it’s used' : 'Show where it’s used'}
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={SwatchBook}>Replace it everywhere with</ContextMenuSubTrigger>
            <ContextMenuSubContent className="max-h-80 overflow-y-auto">
              {palette.map((p, i) =>
                i + 1 === value ? null : (
                  <ContextMenuItem key={i} onSelect={() => replaceEverywhere(path, value, i + 1)}>
                    <span className="mr-2 inline-block size-3 rounded-[2px] align-middle" style={{ background: toHex(p.color) }} />
                    {p.name}
                  </ContextMenuItem>
                ),
              )}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem
            icon={Waypoints}
            onSelect={() => {
              const name = uniqueRampName(path, color.name)
              userApply(path, [{ op: 'addRamp', name, base: hex, steps: 5 }], 'Build a ramp')
              toast.success(`Added the ramp “${name}”`, { description: 'Five shades from dark to light, hue-shifted like hand-made palettes. The shading brush and helpers step along it.' })
            }}
          >
            Build a ramp from this color
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem icon={Trash2} danger onSelect={() => userApply(path, [{ op: 'removeColor', color: value }], 'Delete color')}>
            Delete color (its pixels become transparent)
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <PopoverContent padded side="left" align="start" className="w-64">
        <Input
          size="sm"
          defaultValue={color.name}
          aria-label="Color name"
          className="mb-2"
          onKeyDown={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const name = e.target.value.trim()
            if (name && name !== color.name) userApply(path, [{ op: 'setColor', color: value, name }], 'Rename color')
          }}
        />
        <ColorPicker
          value={hex}
          presets={[]}
          onChangeStart={() => {
            gesture.current = beginPixelGesture(path, 'Edit color', 'user')
          }}
          onChange={(v) => {
            try {
              if (gesture.current) gesture.current.apply([{ op: 'setColor', color: value, value: v }])
            } catch {
              /* invalid while typing */
            }
          }}
          onChangeEnd={() => {
            gesture.current?.end()
            gesture.current = null
          }}
          onCommit={(v) => userApply(path, [{ op: 'setColor', color: value, value: v }], 'Edit color')}
        />
        <p className="mt-2 text-2xs text-fg-subtle">Every pixel of this color changes with it.</p>
      </PopoverContent>
    </Popover>
  )
}

/** "leaf" -> "leaf", or "leaf 2" when a ramp has that name already. */
function uniqueRampName(path: string, base: string): string {
  const clean = base.replace(/\d+$/, '').trim() || 'ramp'
  const taken = new Set(pixelFile(path)?.doc?.ramps.map((r) => r.name) ?? [])
  if (!taken.has(clean)) return clean
  for (let n = 2; ; n++) if (!taken.has(`${clean} ${n}`)) return `${clean} ${n}`
}

/** Replaces one color by another in every unlocked layer and frame (one undo step). */
function replaceEverywhere(path: string, from: number, to: number) {
  const layers = (pixelFile(path)?.doc?.layers ?? []).filter((l) => !l.locked).map((l) => l.id)
  if (layers.length) userApply(path, layers.map((layer) => ({ op: 'replace' as const, from, to, layer, frames: 'all' as const })), 'Replace color')
}

function AddColor({ path, open, onOpenChange }: { path: string; open: boolean; onOpenChange(open: boolean): void }) {
  const [hex, setHex] = useState('#6e7bff')
  const [name, setName] = useState('')
  const [ramp, setRamp] = useState(false)
  const add = () => {
    const doc = pixelFile(path)?.doc
    const finalName = (name.trim() || `color${(doc?.palette.length ?? 0) + 1}`).slice(0, 60)
    const ok = ramp
      ? userApply(path, [{ op: 'addRamp', name: finalName, base: hex, steps: 5 }], 'Add a ramp')
      : userApply(path, [{ op: 'addColor', name: finalName, color: hex }], 'Add color')
    if (ok) {
      const added = ok.doc.palette.length
      useStudio.getState().patchDoc(path, { primary: ramp ? added - 2 : added })
      onOpenChange(false)
      setName('')
    }
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip content="Add a color to the palette">
        <span>
          <IconButton label="Add a color" icon={Plus} tooltip={false} onClick={() => onOpenChange(!open)} />
        </span>
      </Tooltip>
      <PopoverContent padded side="left" align="start" className="w-64">
        <ColorPicker value={hex} onChange={setHex} onCommit={setHex} presets={[]} />
        <Input size="sm" value={name} placeholder="Name (e.g. leaf, skin)" aria-label="Color name" className="mt-2" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setName(e.target.value)} />
        <label className="mt-2 flex items-center gap-2 text-xs text-fg-muted">
          <input type="checkbox" checked={ramp} onChange={(e) => setRamp(e.target.checked)} className="accent-[var(--color-accent)]" />
          Add a whole ramp (5 shades from dark to light)
        </label>
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="primary" onClick={add}>
            {ramp ? 'Add ramp' : 'Add color'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Swap the palette for a built-in one or a project style's (pixels go to the nearest new color). */
function PaletteMenu({ path }: { path: string }) {
  const files = useProjectStore((s) => s.files)
  const styleFiles = useMemo(() => {
    const out: string[] = []
    const walk = (nodes: readonly { path: string; kind: string; children?: readonly unknown[] }[]) => {
      for (const n of nodes) {
        if (n.kind === 'directory') walk((n.children ?? []) as never)
        else if (n.path.toLowerCase().endsWith(PIXEL_STYLE_SUFFIX)) out.push(n.path.replaceAll('\\', '/'))
      }
    }
    walk(files as never)
    return out.sort()
  }, [files])

  const swap = (name: string, label: string) => {
    if (userApply(path, [{ op: 'setPalette', palette: name, remap: 'nearest' }], `Use the ${label} palette`)) toast.success(`Now using the ${label} palette`, { description: 'Every pixel moved to the closest new color. Undo brings the old palette back.' })
  }

  const swapToStyle = async (file: string) => {
    const text = await readProjectText(file)
    const parsed = text ? parsePixelStyle(text) : null
    if (!parsed?.ok) {
      toast.error('That style can’t be read', { description: parsed && !parsed.ok ? parsed.error : `${file} is missing.` })
      return
    }
    const p = parsed.style.palette
    if (typeof p === 'string') swap(p, parsed.style.name)
    else if (userApply(path, [{ op: 'setPalette', palette: p.map((c) => ({ name: c.name, color: c.color })), remap: 'nearest' }], `Use the ${parsed.style.name} palette`)) toast.success(`Now using the ${parsed.style.name} palette`)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="Palette options" icon={SwatchBook} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
        <DropdownMenuLabel>Use another palette</DropdownMenuLabel>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Ready-made palettes</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-80">
            {BUILTIN_PALETTES.map((p) => (
              <DropdownMenuItem key={p.name} onSelect={() => swap(p.name, p.name)}>
                <span className="flex min-w-0 flex-col gap-1 py-0.5">
                  <span className="flex h-2.5 overflow-hidden rounded-[2px]">
                    {p.colors.slice(0, 32).map((c, i) => (
                      <span key={i} className="h-full w-2" style={{ background: c.color }} />
                    ))}
                  </span>
                  <span className="text-xs text-fg">{p.name}</span>
                  <span className="truncate text-2xs text-fg-subtle">{p.mood.split(':')[0]}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>From a style</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-72">
            {BUILTIN_STYLES.map((s) => (
              <DropdownMenuItem key={s.name} onSelect={() => typeof s.palette === 'string' && swap(s.palette, s.name)}>
                <span className="flex min-w-0 flex-col">
                  <span className="text-xs text-fg">{s.name}</span>
                  <span className="truncate text-2xs text-fg-subtle">{s.description}</span>
                </span>
              </DropdownMenuItem>
            ))}
            {styleFiles.length ? <DropdownMenuSeparator /> : null}
            {styleFiles.map((f) => (
              <DropdownMenuItem key={f} onSelect={() => void swapToStyle(f)}>
                {f.split('/').pop()!.replace(PIXEL_STYLE_SUFFIX, '')} <span className="ml-1 text-2xs text-fg-subtle">(this project)</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={Rows3} onSelect={() => groupIntoRamps(path)}>
          Group colors into ramps automatically
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Saves the hue groups the helpers infer as named ramps, so shading follows them exactly. */
function groupIntoRamps(path: string) {
  const doc = pixelFile(path)?.doc
  if (!doc) return
  const model = buildPaletteModel(doc.palette.map((p) => p.color), doc.ramps)
  const taken = new Set(doc.ramps.flatMap((r) => r.colors))
  const fresh: Ramp[] = model.ramps
    .filter((r) => r.length > 1 && r.every((v) => !taken.has(v)))
    .map((colors) => ({ name: doc.palette[colors[Math.floor(colors.length / 2)]! - 1]!.name.replace(/\d+$/, '') || 'ramp', colors }))
  if (!fresh.length) {
    toast.info('Every color is already in a ramp')
    return
  }
  const names = new Set(doc.ramps.map((r) => r.name))
  const ops = fresh.map((r) => {
    let name = r.name
    for (let n = 2; names.has(name); n++) name = `${r.name}${n}`
    names.add(name)
    return { op: 'setRamp' as const, name, colors: r.colors }
  })
  userApply(path, ops, 'Group into ramps')
}
