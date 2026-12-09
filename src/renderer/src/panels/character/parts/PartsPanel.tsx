/**
 * The parts of the character as a tree (what hangs from what) or in draw
 * order (what is in front). Click to select (Shift / Ctrl for several), drag
 * a part onto another to hang it there (tree) or between two to change what
 * is in front (draw order), double-click or F2 to rename, the eye to hide.
 * Image files dropped on a part replace its image; dropped on the list they
 * become new parts. Keyboard: Up / Down, F2, H, Delete.
 */
import { memo, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import {
  Anchor,
  ArrowDownWideNarrow,
  Brush,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  ListTree,
  PaintbrushVertical,
  Plus,
  Replace,
  Shirt,
  Trash2,
  Wind,
  X,
  Link2,
} from 'lucide-react'
import {
  ConfirmDialog,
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
  DropdownMenuTrigger,
  ICON_STROKE,
  IconButton,
  InlineText,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Tooltip,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { getAssetDrag, hasAssetDrag } from '@/lib/asset-drag'
import { copyText } from '@/panels/hierarchy/commands'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { droppedPaths, importPaths, isFileManagerDrag } from '@/panels/assets/import'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useProjectStore } from '@/store/project'
import { isRigPath, type RigPart } from '@shared/rig/format'
import { SPRING_PRESETS, setFollowThrough, springPreset, type SpringPreset } from '@shared/rig/craft'
import { CHAIN_PRESETS, chainPreset, presetChain, type ChainPreset } from '@shared/rig/motion-presets'
import { treeOrder } from '@shared/rig/compose'
import { getFileIndex } from '@/panels/assets/file-index'
import { characterStore, useCharacter } from '../character-store'
import { addImagePart, commit, deleteParts, freePartName, renamePartAction, reorder, reparent, setPartField } from '../actions'
import { partNameFromFile, relativeTo } from '../model/paths'
import { redrawFilledRequest } from '../model/requests'
import { viewRigOf } from '../model/frames'
import { useSession, type Session } from '../session'
import { addPart } from '@shared/rig/ops'
import { PartThumb } from './PartThumb'
import { drawTarget, openDrawTarget } from './studio-link'

type Order = 'tree' | 'draw'

interface Row {
  part: RigPart
  depth: number
}

function rowsOf(parts: readonly RigPart[], order: Order): Row[] {
  if (order === 'draw') return parts.map((p, i) => ({ p, i })).sort((a, b) => b.p.order - a.p.order || b.i - a.i).map(({ p }) => ({ part: p, depth: 0 }))
  const byParent = new Map<string | null, RigPart[]>()
  for (const p of parts) byParent.set(p.parent, [...(byParent.get(p.parent) ?? []), p])
  const out: Row[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const p of byParent.get(parent) ?? []) {
      out.push({ part: p, depth })
      walk(p.name, depth + 1)
    }
  }
  walk(null, 0)
  // Parts whose parent is missing (should not happen after reading) still show.
  for (const p of treeOrder(parts)) if (!out.some((r) => r.part === p)) out.push({ part: p, depth: 0 })
  return out
}

/** Project image paths from a drop (Assets or the file manager, imported first). */
async function droppedImages(event: DragEvent, folder: string): Promise<string[]> {
  const asset = getAssetDrag(event.dataTransfer)
  if (asset) return /\.(png|webp|gif|jpe?g)$/i.test(asset.path) ? [asset.path] : []
  if (isFileManagerDrag(event.dataTransfer)) {
    const paths = droppedPaths(event.dataTransfer)
    const imported = await importPaths(paths, folder, { reveal: false, offerNextStep: false })
    return imported.filter((p) => /\.(png|webp|gif|jpe?g)$/i.test(p))
  }
  return []
}

export function PartsPanel({ onClose }: { onClose?: () => void }) {
  const s = useSession()
  const [order, setOrder] = useState<Order>('tree')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const [picker, setPicker] = useState<{ mode: 'add' | 'replace' | 'variant'; part: string | null } | null>(null)
  const [drop, setDrop] = useState<{ part: string | null; place: 'on' | 'above' | 'below' } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const flash = useCharacter((st) => (st.flash?.path === s.path ? st.flash : null))
  const rig = viewRigOf(s.doc, s.view)
  const rows = useMemo(() => rowsOf(rig.parts, order), [rig.parts, order])
  const selection = s.ui.selection
  const folder = s.path.slice(0, s.path.lastIndexOf('/'))
  const exists = useExists()

  const select = (name: string, event?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => {
    characterStore.getState().patchUi(s.path, (ui) => {
      if (event?.shiftKey && ui.selection.length) {
        const names = rows.map((r) => r.part.name)
        const a = names.indexOf(ui.selection[ui.selection.length - 1]!)
        const b = names.indexOf(name)
        const [lo, hi] = a < b ? [a, b] : [b, a]
        return { selection: [...new Set([...ui.selection, ...names.slice(lo, hi + 1)])] }
      }
      if (event?.ctrlKey || event?.metaKey) return { selection: ui.selection.includes(name) ? ui.selection.filter((n) => n !== name) : [...ui.selection, name] }
      return { selection: [name] }
    })
  }

  const placed = () => s.frames.placeUnmirrored(s.view, null, '', 0)

  const onDropAt = async (event: DragEvent, target: string | null, place: 'on' | 'above' | 'below') => {
    event.preventDefault()
    setDrop(null)
    const moving = event.dataTransfer.getData('application/x-foliage-rig-part')
    if (moving) {
      if (moving === target) return
      if (order === 'draw' && target) reorder(s, moving, target, place === 'below' ? 'below' : 'above')
      else reparent(s, moving, place === 'on' ? target : (rig.parts.find((p) => p.name === target)?.parent ?? null), placed())
      return
    }
    const images = await droppedImages(event, folder || 'assets')
    if (!images.length) return
    if (target && place === 'on') {
      setPartField(s, target, `Replace the image of ${target}`, { image: relativeTo(s.path, images[0]!), filled: undefined })
      return
    }
    for (const image of images) addImagePart(s, relativeTo(s.path, image), partNameFromFile(image), target ? (rig.parts.find((p) => p.name === target)?.parent ?? null) : null)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (renaming) return
    const names = rows.map((r) => r.part.name)
    const current = selection.length ? names.indexOf(selection[selection.length - 1]!) : -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = names[Math.max(0, Math.min(names.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))]
      if (next) {
        select(next, { shiftKey: event.shiftKey })
        listRef.current?.querySelector(`[data-part="${next}"]`)?.scrollIntoView({ block: 'nearest' })
      }
    } else if (event.key === 'F2' && selection.length === 1) {
      event.preventDefault()
      setRenaming(selection[0]!)
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && selection.length) {
      event.preventDefault()
      event.stopPropagation()
      setDeleting([...selection])
    } else if ((event.key === 'h' || event.key === 'H') && selection.length) {
      event.preventDefault()
      event.stopPropagation()
      for (const n of selection) {
        const p = s.doc.parts.find((x) => x.name === n)
        if (p) setPartField(s, n, `${p.visible ? 'Hide' : 'Show'} ${n}`, { visible: !p.visible })
      }
    }
  }

  return (
    <aside aria-label="Parts" className="flex w-56 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line pr-1 pl-3">
        <ListTree size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
        <h3 className="text-sm font-semibold text-fg">Parts</h3>
        <span className="text-xs text-fg-subtle tabular">{s.doc.parts.length}</span>
        <span className="flex-1" />
        <IconButton
          label={order === 'tree' ? 'Show in draw order (front first)' : 'Show as a tree (what hangs from what)'}
          icon={order === 'tree' ? ArrowDownWideNarrow : ListTree}
          onClick={() => setOrder(order === 'tree' ? 'draw' : 'tree')}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Add a part" icon={Plus} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-60">
            <DropdownMenuItem icon={ImagePlus} onSelect={() => setPicker({ mode: 'add', part: selection[0] ?? null })}>
              Add a part from an image…
            </DropdownMenuItem>
            <DropdownMenuItem
              icon={Anchor}
              onSelect={() => {
                const parent = selection[0] ?? null
                commit(s.path, 'Add a joint', (doc) => addPart(doc, { name: freePartName(doc, 'joint'), parent, image: '', at: [0, 0], order: 0 }))
              }}
            >
              Add an empty joint (for held items and hats)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {onClose ? <IconButton label="Close parts" icon={X} onClick={onClose} /> : null}
      </div>
      <Popover open={picker !== null} onOpenChange={(open) => !open && setPicker(null)}>
        <PopoverAnchor asChild>
          <div className="h-0" />
        </PopoverAnchor>
        <PopoverContent side="right" align="start" className="w-80 p-0">
          {picker ? (
            <ImagePicker
              value={null}
              sheets={false}
              aria-label={picker.mode === 'add' ? 'Image for the new part' : picker.mode === 'replace' ? 'New image for the part' : 'Image of the variant'}
              onPick={(path) => {
                const p = picker
                setPicker(null)
                if (!path) return
                if (isRigPath(path)) {
                  toast.info('Pick an image', { description: 'A part shows a PNG image, not another character.' })
                  return
                }
                const rel = relativeTo(s.path, path)
                if (p.mode === 'add') {
                  const name = addImagePart(s, rel, partNameFromFile(path), p.part)
                  if (name) characterStore.getState().patchUi(s.path, { selection: [name] })
                } else if (p.mode === 'replace' && p.part) setPartField(s, p.part, `Replace the image of ${p.part}`, { image: rel, filled: undefined })
                else if (p.mode === 'variant' && p.part) {
                  const part = s.doc.parts.find((x) => x.name === p.part)
                  if (!part) return
                  let name = partNameFromFile(path)
                  for (let i = 2; part.variants[name]; i++) name = `${partNameFromFile(path)}${i}`
                  setPartField(s, p.part, `Add variant ${name} to ${p.part}`, { variants: { ...part.variants, [name]: rel } })
                }
              }}
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <div
        ref={listRef}
        role="tree"
        aria-label={order === 'tree' ? 'Parts, as a tree' : 'Parts, front first'}
        aria-multiselectable
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 overflow-y-auto py-1 outline-none"
        onDragOver={(e) => {
          if (hasAssetDrag(e.dataTransfer) || isFileManagerDrag(e.dataTransfer) || e.dataTransfer.types.includes('application/x-foliage-rig-part')) {
            e.preventDefault()
            if (e.target === e.currentTarget) setDrop({ part: null, place: 'on' })
          }
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDrop(null)
        }}
        onDrop={(e) => void onDropAt(e, null, 'on')}
      >
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
            <ImagePlus size={20} strokeWidth={1.5} aria-hidden className="text-fg-faint" />
            <p className="text-xs text-fg-subtle">No parts yet. Drop images here, add them with +, or ask the AI to draw the character in parts.</p>
          </div>
        ) : null}
        {rows.map(({ part, depth }) => (
          <PartRow
            key={part.name}
            s={s}
            part={part}
            depth={depth}
            order={order}
            selected={selection.includes(part.name)}
            changed={!!flash?.parts.includes(part.name)}
            renaming={renaming === part.name}
            drop={drop?.part === part.name ? drop.place : null}
            onSelect={select}
            onRename={(to) => {
              setRenaming(null)
              if (to) renamePartAction(s, part.name, to)
            }}
            onStartRename={() => setRenaming(part.name)}
            onDropState={(place) => setDrop(place ? { part: part.name, place } : null)}
            onDrop={(e, place) => void onDropAt(e, part.name, place)}
            onPick={(mode) => setPicker({ mode, part: part.name })}
            onDelete={() => setDeleting(selection.includes(part.name) ? [...selection] : [part.name])}
            drawable={drawTarget(s.path, part, null, part.variants, exists)}
          />
        ))}
        {drop?.part === null ? <div className="mx-2 mt-1 rounded-md border border-dashed border-accent-line px-2 py-1.5 text-center text-xs text-accent-hover">Drop to add as new parts, or to hang at the top</div> : null}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting && deleting.length === 1 ? `Delete “${deleting[0]}”?` : `Delete ${deleting?.length ?? 0} parts?`}
        description="Parts hanging from it move up to its parent, and its keys leave every animation. You can undo this."
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (deleting) deleteParts(s, deleting)
          setDeleting(null)
        }}
      />
    </aside>
  )
}

/** Gives parts a follow-through preset (one undo step). */
export function applySpring(s: Session, parts: string[], id: SpringPreset | null): boolean {
  return commit(s.path, id ? `Follow-through (${SPRING_PRESETS[id].label.toLowerCase()}) on ${parts.length === 1 ? parts[0] : `${parts.length} parts`}` : 'No follow-through', (doc) => {
    const r = setFollowThrough(doc, parts, id ? SPRING_PRESETS[id].spring : null)
    if (!r.ok) throw new Error(r.error)
    return r.value
  })
}

/** Whether a project file exists (for the pixel document beside a part image). */
function useExists(): (path: string) => boolean {
  const files = useProjectStore((st) => st.files)
  return useMemo(() => {
    const index = getFileIndex(files)
    return (path: string) => index.byPath.has(path)
  }, [files])
}

const PartRow = memo(function PartRow({
  s,
  part,
  depth,
  order,
  selected,
  changed,
  renaming,
  drop,
  onSelect,
  onRename,
  onStartRename,
  onDropState,
  onDrop,
  onPick,
  onDelete,
  drawable,
}: {
  s: Session
  part: RigPart
  depth: number
  order: Order
  selected: boolean
  changed: boolean
  renaming: boolean
  drop: 'on' | 'above' | 'below' | null
  onSelect(name: string, event?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): void
  onRename(to: string | null): void
  onStartRename(): void
  onDropState(place: 'on' | 'above' | 'below' | null): void
  onDrop(event: DragEvent, place: 'on' | 'above' | 'below'): void
  onPick(mode: 'replace' | 'variant'): void
  onDelete(): void
  drawable: ReturnType<typeof drawTarget>
}) {
  const filled = part.filled?.reduce((n, r) => n + r[2] * r[3], 0) ?? 0
  const variants = Object.keys(part.variants).length
  const preset = springPreset(part.spring)
  const placeAt = (event: DragEvent): 'on' | 'above' | 'below' => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const y = (event.clientY - rect.top) / rect.height
    if (order === 'draw') return y < 0.5 ? 'above' : 'below'
    return y < 0.25 ? 'above' : y > 0.75 ? 'below' : 'on'
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="treeitem"
          aria-level={depth + 1}
          aria-selected={selected}
          data-part={part.name}
          draggable={!renaming}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-foliage-rig-part', part.name)
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragOver={(e) => {
            if (!(hasAssetDrag(e.dataTransfer) || isFileManagerDrag(e.dataTransfer) || e.dataTransfer.types.includes('application/x-foliage-rig-part'))) return
            e.preventDefault()
            e.stopPropagation()
            const external = !e.dataTransfer.types.includes('application/x-foliage-rig-part')
            onDropState(external ? 'on' : placeAt(e))
          }}
          onDrop={(e) => {
            e.stopPropagation()
            const external = !e.dataTransfer.types.includes('application/x-foliage-rig-part')
            onDrop(e, external ? 'on' : placeAt(e))
          }}
          onClick={(e) => onSelect(part.name, e)}
          onDoubleClick={onStartRename}
          className={cn(
            'group relative flex h-7 cursor-default items-center gap-1.5 pr-1 text-sm',
            selected ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
            changed && 'char-flash-row',
            drop === 'on' && 'outline outline-1 -outline-offset-1 outline-accent',
            !part.visible && 'opacity-55',
          )}
          style={{ paddingLeft: 8 + depth * 12 }}
        >
          {drop === 'above' ? <span aria-hidden className="absolute inset-x-1 top-0 h-0.5 rounded-full bg-accent" /> : null}
          {drop === 'below' ? <span aria-hidden className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
          <PartThumb s={s} part={part} />
          {renaming ? (
            <InlineText value={part.name} autoEdit required onCommit={(v) => onRename(v)} onEditingChange={(e) => {
              if (!e) onRename(null)
            }} aria-label="Part name" className="min-w-0 flex-1 text-sm" />
          ) : (
            <span className="min-w-0 flex-1 truncate">{part.name}</span>
          )}
          {filled ? (
            <Tooltip content={`${filled} pixels here were invented by the automatic split. Check them or redraw them.`}>
              <span className="size-1.5 shrink-0 rounded-full bg-[#f055c8]" aria-label={`${filled} invented pixels`} />
            </Tooltip>
          ) : null}
          {preset ? (
            <Tooltip content={`Follow-through: ${SPRING_PRESETS[preset].label.toLowerCase()} (trails behind and settles)`}>
              <Wind size={12} strokeWidth={2} aria-label="Follow-through" className="shrink-0 text-success" />
            </Tooltip>
          ) : null}
          {variants ? (
            <Tooltip content={`${variants} other ${variants === 1 ? 'look' : 'looks'}: ${Object.keys(part.variants).join(', ')}`}>
              <span className="flex shrink-0 items-center gap-0.5 text-2xs text-fg-subtle tabular">
                <Shirt size={11} strokeWidth={2} aria-hidden />
                {variants}
              </span>
            </Tooltip>
          ) : null}
          {order === 'draw' ? <span className="w-6 shrink-0 text-right text-2xs text-fg-faint tabular">{part.order}</span> : null}
          <button
            type="button"
            aria-label={part.visible ? `Hide ${part.name}` : `Show ${part.name}`}
            className={cn('flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-active hover:text-fg', part.visible && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
            onClick={(e) => {
              e.stopPropagation()
              setPartField(s, part.name, `${part.visible ? 'Hide' : 'Show'} ${part.name}`, { visible: !part.visible })
            }}
          >
            {part.visible ? <Eye size={12} strokeWidth={2} /> : <EyeOff size={12} strokeWidth={2} />}
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56">
        <ContextMenuItem icon={Brush} disabled={!drawable.ok} onSelect={() => drawable.ok && openDrawTarget(drawable, s.path, s.doc.name || part.name)}>
          {drawable.ok ? 'Draw this part…' : 'Draw this part (not available)'}
        </ContextMenuItem>
        <ContextMenuItem icon={Replace} onSelect={() => onPick('replace')}>
          Replace image…
        </ContextMenuItem>
        <ContextMenuItem icon={Shirt} onSelect={() => onPick('variant')}>
          Add another look (variant)…
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={Wind}>Follow-through</ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-60">
            {(Object.keys(SPRING_PRESETS) as SpringPreset[]).map((id) => (
              <ContextMenuItem
                key={id}
                onSelect={() => applySpring(s, [part.name], id)}
              >
                <span className="flex flex-col">
                  <span>{SPRING_PRESETS[id].label}{preset === id ? ' ✓' : ''}</span>
                  <span className="text-2xs text-fg-subtle">{SPRING_PRESETS[id].hint}</span>
                </span>
              </ContextMenuItem>
            ))}
            {part.spring ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => setPartField(s, part.name, `No follow-through on ${part.name}`, { spring: undefined })}>None</ContextMenuItem>
              </>
            ) : null}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={Link2}>Chain</ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-60">
            {(Object.keys(CHAIN_PRESETS) as ChainPreset[]).map((id) => (
              <ContextMenuItem key={id} onSelect={() => setPartField(s, part.name, `Make ${part.name} a ${CHAIN_PRESETS[id].label.toLowerCase()}`, { chain: presetChain(id, part.chain), spring: undefined })}>
                <span className="flex flex-col">
                  <span>{CHAIN_PRESETS[id].label}{chainPreset(part.chain) === id ? ' ✓' : ''}</span>
                  <span className="text-2xs text-fg-subtle">{CHAIN_PRESETS[id].hint}</span>
                </span>
              </ContextMenuItem>
            ))}
            {part.chain ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => setPartField(s, part.name, `No chain on ${part.name}`, { chain: undefined })}>Off (one piece)</ContextMenuItem>
              </>
            ) : null}
          </ContextMenuSubContent>
        </ContextMenuSub>
        {filled ? (
          <ContextMenuItem icon={PaintbrushVertical} onSelect={() => draftAgentRequest(redrawFilledRequest({ path: s.path, doc: s.doc }, [{ name: part.name, pixels: filled }]))}>
            Ask AI to redraw the invented pixels
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onStartRename}>Rename</ContextMenuItem>
        <ContextMenuItem icon={Copy} onSelect={() => void copyText(part.name, 'name')}>
          Copy name
        </ContextMenuItem>
        <ContextMenuItem icon={part.visible ? EyeOff : Eye} onSelect={() => setPartField(s, part.name, `${part.visible ? 'Hide' : 'Show'} ${part.name}`, { visible: !part.visible })}>
          {part.visible ? 'Hide at rest' : 'Show at rest'}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash2} danger onSelect={onDelete}>
          Delete…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
})
