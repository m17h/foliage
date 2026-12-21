/**
 * Contents of the current folder (or search results) as a virtualized grid of
 * tiles or a list with columns. Keyboard: arrows move, Enter opens,
 * Backspace goes up, typing jumps to the next name with that prefix.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent, MouseEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { FileNode } from '@shared/project'
import { ICON_STROKE } from '@/components/ui'
import { clearAssetDrag, setAssetDrag } from '@/lib/asset-drag'
import { cn } from '@/lib/cn'
import { isModelPath } from '@shared/scene'
import { AssetThumb } from '../sprites/AssetThumb'
import { ModelThumb } from './ModelThumb'
import { MaterialThumb } from '@/surfaces/MaterialThumb'
import { isMaterialPath } from '@shared/material'
import { splitAssetPath } from '@shared/duplicate/rules'
import { KIND_INFO, fileKind, formatSize, hasThumbnail } from './file-types'
import { parentFolder } from './file-index'
import { ObjectThumb } from '@/world/ui/ObjectThumb'
import { isObjectPath } from '@shared/objects/format'
import { MiddleTruncate } from './MiddleTruncate'
import { SoundThumb } from '@/sound/SoundThumb'
import { UiDocThumb } from '@/ui-docs/UiDocThumb'
import { isUiDocPath } from '@shared/ui-doc/format'
import { isSoundDropPath } from '@/sound/viewport'
import { aiTag } from '@/tags/surfaces'

export type ViewMode = 'grid' | 'list'

const PAD = 8
const GAP = 4
const MIN_TILE = 88
const TILE_H = 86
/** Square area for the icon or picture at the top of a grid tile. */
const TILE_ART = 48
const LIST_ROW = 24

interface ItemProps {
  node: FileNode
  selected: boolean
  /** Files dragged in from the file manager would land in this folder. */
  dropTarget: boolean
  focused: boolean
  open: boolean
  onPointerDown: (event: MouseEvent, path: string) => void
  onOpen: (node: FileNode) => void
  onDragStart: (event: DragEvent, node: FileNode) => void
  /** The name of a fresh duplicate is being typed here: called once with what was typed (the old name: keep it). */
  onName: ((name: string) => void) | null
}

/** The name of a fresh duplicate, selected for typing. Enter or a click elsewhere keeps what is typed, Esc the name it has. */
function NameField({ node, onName, className }: { node: FileNode; onName: (name: string) => void; className?: string }) {
  const { stem, ending } = splitAssetPath(node.path)
  const [name, setName] = useState(stem)
  const done = useRef(false)
  const finish = (value: string, refocus: boolean, field: HTMLElement) => {
    if (done.current) return
    done.current = true
    // The list keeps the keyboard, so arrows and Enter go on from here.
    if (refocus) field.closest<HTMLElement>('[role="listbox"]')?.focus()
    onName(value)
  }
  return (
    <input
      ref={(el) => {
        if (el && document.activeElement !== el && !done.current) {
          el.focus()
          el.select()
        }
      }}
      value={name}
      aria-label={`Name of the copy (${ending})`}
      title={`${name}${ending}`}
      spellCheck={false}
      maxLength={80}
      data-ui-consume-escape
      data-testid="asset-name"
      onChange={(event) => setName(event.target.value)}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={(event) => finish(event.currentTarget.value, false, event.currentTarget)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') finish(event.currentTarget.value, true, event.currentTarget)
        else if (event.key === 'Escape') finish(stem, true, event.currentTarget)
      }}
      className={cn('h-5 rounded-sm border border-accent-line bg-raised px-1 text-xs text-fg outline-none', className)}
    />
  )
}

const Tile = memo(function Tile({ node, selected, dropTarget, focused, open, onPointerDown, onOpen, onDragStart, onName, width, left, top }: ItemProps & { width: number; left: number; top: number }) {
  const info = KIND_INFO[fileKind(node)]
  const Icon = info.icon
  const picture = hasThumbnail(node)
  return (
    <div
      role="option"
      id={optionId(node.path)}
      aria-selected={selected}
      data-path={node.path}
      data-kind={node.kind}
      {...(node.kind === 'file' ? aiTag('asset', { path: node.path }, node.name) : {})}
      title={node.path}
      onPointerDown={(event) => onPointerDown(event, node.path)}
      onDoubleClick={() => onOpen(node)}
      draggable={node.kind === 'file' && !onName}
      onDragStart={(event) => onDragStart(event, node)}
      onDragEnd={clearAssetDrag}
      style={{ left, top, width, height: TILE_H }}
      className={cn(
        'absolute flex flex-col items-center gap-1.5 rounded-md px-1.5 pt-2',
        selected || dropTarget ? 'bg-accent-soft' : 'hover:bg-hover',
        (focused || dropTarget) && 'ring-1 ring-accent-line ring-inset',
      )}
    >
      <div className="relative flex shrink-0 items-center justify-center" style={{ width: TILE_ART, height: TILE_ART }}>
        {node.kind === 'file' && isObjectPath(node.path) ? (
          <ObjectThumb path={node.path} box={TILE_ART} className="rounded-md bg-raised" />
        ) : node.kind === 'file' && isModelPath(node.path) ? (
          <ModelThumb path={node.path} box={TILE_ART} className="rounded-md bg-raised" />
        ) : node.kind === 'file' && isMaterialPath(node.path) ? (
          <MaterialThumb path={node.path} box={TILE_ART} className="rounded-md bg-raised" />
        ) : node.kind === 'file' && isSoundDropPath(node.path) ? (
          <SoundThumb path={node.path} box={TILE_ART} />
        ) : node.kind === 'file' && isUiDocPath(node.path) ? (
          <UiDocThumb path={node.path} box={TILE_ART} />
        ) : picture ? (
          <AssetThumb path={node.path} box={TILE_ART} className="rounded-md" />
        ) : (
          <span className={cn('flex size-10 items-center justify-center rounded-md', info.well)}>
            <Icon size={20} strokeWidth={1.5} aria-hidden className={info.tone} />
          </span>
        )}
        {open ? (
          <span
            aria-label="Open in editor"
            title="Open in editor"
            className="absolute top-0.5 right-0.5 size-2.5 rounded-full border-2 border-panel bg-accent"
          />
        ) : null}
      </div>
      {onName ? (
        <NameField node={node} onName={onName} className="w-full text-center" />
      ) : (
        <MiddleTruncate
          text={node.name}
          width={width - 12}
          fontSize={11}
          className={cn('max-w-full text-center text-xs', selected ? 'text-fg' : 'text-fg-muted')}
        />
      )}
    </div>
  )
})

const ListRow = memo(function ListRow({
  node,
  selected,
  dropTarget,
  focused,
  open,
  onPointerDown,
  onOpen,
  onDragStart,
  onName,
  top,
  nameWidth,
  showFolder,
}: ItemProps & { top: number; nameWidth: number; showFolder: boolean }) {
  const kind = fileKind(node)
  const info = KIND_INFO[kind]
  const Icon = info.icon
  return (
    <div
      role="option"
      id={optionId(node.path)}
      aria-selected={selected}
      data-path={node.path}
      data-kind={node.kind}
      {...(node.kind === 'file' ? aiTag('asset', { path: node.path }, node.name) : {})}
      title={node.path}
      onPointerDown={(event) => onPointerDown(event, node.path)}
      onDoubleClick={() => onOpen(node)}
      draggable={node.kind === 'file' && !onName}
      onDragStart={(event) => onDragStart(event, node)}
      onDragEnd={clearAssetDrag}
      style={{ transform: `translateY(${top}px)`, height: LIST_ROW }}
      className="absolute inset-x-0 top-0 px-1"
    >
      <div
        className={cn(
          'flex h-full items-center gap-2 rounded-sm px-2 text-sm',
          selected || dropTarget ? 'bg-accent-soft text-fg' : 'text-fg hover:bg-hover',
          (focused || dropTarget) && 'ring-1 ring-accent-line ring-inset',
        )}
      >
        {node.kind === 'file' && isObjectPath(node.path) ? (
          <ObjectThumb path={node.path} box={16} className="-mx-px" />
        ) : node.kind === 'file' && isModelPath(node.path) ? (
          <ModelThumb path={node.path} box={16} className="-mx-px" />
        ) : node.kind === 'file' && isMaterialPath(node.path) ? (
          <MaterialThumb path={node.path} box={16} className="-mx-px rounded-sm" />
        ) : hasThumbnail(node) ? (
          <AssetThumb path={node.path} box={16} badge={false} className="-mx-px" />
        ) : (
          <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={cn('shrink-0', info.tone)} />
        )}
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {onName ? <NameField node={node} onName={onName} className="w-64" /> : <MiddleTruncate text={node.name} width={nameWidth} fontSize={12} className="min-w-0" />}
          {open ? <span className="shrink-0 rounded-sm bg-accent-soft px-1.5 text-2xs leading-4 font-medium text-accent-hover">Open</span> : null}
        </span>
        {showFolder ? (
          <span className="w-40 shrink-0 truncate text-xs text-fg-subtle" title={parentFolder(node.path) || '/'}>
            {parentFolder(node.path) || '/'}
          </span>
        ) : null}
        <span className="w-20 shrink-0 truncate text-xs text-fg-subtle">{info.label}</span>
        <span className="w-16 shrink-0 text-right text-xs text-fg-subtle tabular">{node.kind === 'directory' ? '' : formatSize(node.size)}</span>
      </div>
    </div>
  )
})

/**
 * Drag source for every file: images and sprite sheets can be dropped on the
 * viewport and on inspector image fields. The drag image is a small chip
 * with the file's picture (or icon) and name.
 */
function startDrag(event: DragEvent, node: FileNode) {
  if (node.kind !== 'file') {
    event.preventDefault()
    return
  }
  setAssetDrag(event.dataTransfer, { path: node.path })
  const chip = document.createElement('div')
  chip.style.cssText =
    'position:fixed;top:-1000px;left:-1000px;display:flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 4px;' +
    'border-radius:6px;border:1px solid var(--color-line-strong);background:var(--color-overlay);color:var(--color-fg);' +
    'font:12px/16px var(--font-sans);white-space:nowrap;max-width:240px;overflow:hidden;pointer-events:none'
  const source = (event.currentTarget as HTMLElement).querySelector('canvas')
  if (source && source.width > 0) {
    const art = document.createElement('canvas')
    art.width = 40
    art.height = 40
    art.style.cssText = 'width:20px;height:20px;border-radius:3px;image-rendering:pixelated'
    const ctx = art.getContext('2d')
    if (ctx) {
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(source, 0, 0, 40, 40)
    }
    chip.append(art)
  } else chip.style.paddingLeft = '10px'
  const label = document.createElement('span')
  label.textContent = node.name
  label.style.cssText = 'overflow:hidden;text-overflow:ellipsis'
  chip.append(label)
  document.body.append(chip)
  event.dataTransfer.setDragImage(chip, 14, 14)
  setTimeout(() => chip.remove(), 0)
}

function optionId(path: string) {
  return `asset-${path}`
}

export function FileView({
  items,
  mode,
  selected,
  openPath,
  showFolder,
  onSelect,
  onOpen,
  onUp,
  ariaLabel,
  dropTarget = null,
  naming = null,
  onName,
}: {
  /** A fresh duplicate whose name is being typed, and what to do with the name. */
  naming?: string | null
  onName?: (name: string) => void
  items: FileNode[]
  mode: ViewMode
  selected: string | null
  /** Folder that files dragged in from the file manager would land in (highlighted). */
  dropTarget?: string | null
  /** Path of the scene open in the editor. */
  openPath: string | null
  /** Search results: show each item's folder. */
  showFolder: boolean
  onSelect: (path: string | null) => void
  onOpen: (node: FileNode) => void
  onUp: () => void
  ariaLabel: string
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [focused, setFocused] = useState(false)
  const typeahead = useRef({ text: '', at: 0 })

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const cols = mode === 'grid' ? Math.max(1, Math.floor((width - PAD * 2 + GAP) / (MIN_TILE + GAP))) : 1
  const tileW = mode === 'grid' ? Math.floor((width - PAD * 2 - GAP * (cols - 1)) / cols) : 0
  const rowCount = Math.ceil(items.length / cols)
  const rowSize = mode === 'grid' ? TILE_H + GAP : LIST_ROW

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowSize,
    paddingStart: mode === 'grid' ? PAD : 4,
    paddingEnd: PAD,
    overscan: 6,
  })
  useEffect(() => virtualizer.measure(), [rowSize, virtualizer])

  const at = selected ? items.findIndex((n) => n.path === selected) : -1
  useEffect(() => {
    if (at >= 0) virtualizer.scrollToIndex(Math.floor(at / cols), { align: 'auto' })
  }, [at, cols, virtualizer])

  const latest = useRef({ onSelect, onOpen, onName })
  latest.current = { onSelect, onOpen, onName }
  const [stable] = useState(() => ({
    pointerDown: (event: MouseEvent, path: string) => {
      if (event.button === 0 || event.button === 2) latest.current.onSelect(path)
    },
    open: (node: FileNode) => latest.current.onOpen(node),
    dragStart: startDrag,
    name: (name: string) => latest.current.onName?.(name),
  }))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const go = (i: number) => {
      if (!items.length) return
      const target = items[Math.max(0, Math.min(items.length - 1, i))]
      if (target) onSelect(target.path)
    }
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 200) / rowSize)) * cols
    switch (event.key) {
      case 'ArrowRight':
        if (mode !== 'grid') return
        go(at < 0 ? 0 : at + 1)
        break
      case 'ArrowLeft':
        if (mode !== 'grid') return
        go(at < 0 ? 0 : at - 1)
        break
      case 'ArrowDown':
        go(at < 0 ? 0 : at + cols)
        break
      case 'ArrowUp':
        go(at < 0 ? 0 : at - cols)
        break
      case 'PageDown':
        go(at + page)
        break
      case 'PageUp':
        go(at - page)
        break
      case 'Home':
        go(0)
        break
      case 'End':
        go(items.length - 1)
        break
      case 'Enter': {
        const node = items[at]
        if (!node) return
        onOpen(node)
        break
      }
      case 'Backspace':
        onUp()
        break
      case 'Escape':
        if (!selected) return
        onSelect(null)
        break
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || !items.length) return
        // Type-ahead: jump to the next item whose name starts with the typed text.
        const now = performance.now()
        const t = typeahead.current
        t.text = now - t.at > 700 ? event.key.toLowerCase() : t.text + event.key.toLowerCase()
        t.at = now
        const start = t.text.length === 1 ? at + 1 : Math.max(0, at)
        for (let k = 0; k < items.length; k++) {
          const node = items[(start + k) % items.length]!
          if (node.name.toLowerCase().startsWith(t.text)) {
            onSelect(node.path)
            break
          }
        }
      }
    }
    event.preventDefault()
  }

  const nameWidth = Math.max(40, width - 8 - 16 - 14 - 8 - 80 - 8 - 64 - 8 - (showFolder ? 168 : 0) - 48)

  return (
    <div
      ref={scrollRef}
      role="listbox"
      aria-label={ariaLabel}
      tabIndex={0}
      aria-activedescendant={at >= 0 ? optionId(items[at]!.path) : undefined}
      onKeyDown={onKeyDown}
      onFocus={(event) => event.target === event.currentTarget && setFocused(true)}
      onBlur={(event) => event.target === event.currentTarget && setFocused(false)}
      onPointerDown={(event) => {
        if (event.button === 0 && !(event.target as Element).closest('[data-path]')) onSelect(null)
      }}
      className="relative h-full min-w-0 overflow-x-hidden overflow-y-auto outline-none"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {width > 0
          ? virtualizer.getVirtualItems().map((row) => {
              if (mode === 'list') {
                const node = items[row.index]!
                return (
                  <ListRow
                    key={node.path}
                    node={node}
                    top={row.start}
                    nameWidth={nameWidth}
                    showFolder={showFolder}
                    selected={node.path === selected}
                    dropTarget={node.path === dropTarget}
                    focused={focused && node.path === selected}
                    open={node.path === openPath}
                    onPointerDown={stable.pointerDown}
                    onOpen={stable.open}
                    onDragStart={stable.dragStart}
                    onName={node.path === naming ? stable.name : null}
                  />
                )
              }
              const tiles = items.slice(row.index * cols, row.index * cols + cols)
              return tiles.map((node, i) => (
                <Tile
                  key={node.path}
                  node={node}
                  width={tileW}
                  left={PAD + i * (tileW + GAP)}
                  top={row.start}
                  selected={node.path === selected}
                  dropTarget={node.path === dropTarget}
                  focused={focused && node.path === selected}
                  open={node.path === openPath}
                  onPointerDown={stable.pointerDown}
                  onOpen={stable.open}
                  onDragStart={stable.dragStart}
                  onName={node.path === naming ? stable.name : null}
                />
              ))
            })
          : null}
      </div>
    </div>
  )
}
