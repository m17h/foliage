import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronRight, Folder, FolderOpen, Package } from 'lucide-react'
import { ICON_STROKE } from '@/components/ui'
import { cn } from '@/lib/cn'
import { flattenFolders } from './file-index'
import type { FileIndex, FolderRow } from './file-index'

const ROW = 24
const INDENT = 12

const FolderTreeRow = memo(function FolderTreeRow({
  row,
  index,
  selected,
  dropTarget,
  focused,
  onSelect,
  onToggle,
}: {
  row: FolderRow
  index: number
  selected: boolean
  dropTarget: boolean
  focused: boolean
  onSelect: (path: string) => void
  onToggle: (path: string) => void
}) {
  const Icon = row.path === '' ? Package : row.expanded ? FolderOpen : Folder
  return (
    <div
      role="treeitem"
      id={`assets-folder-${row.path || '__root'}`}
      aria-level={row.depth + 1}
      aria-selected={selected}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      data-path={row.path}
      data-kind="directory"
      onPointerDown={(event) => event.button === 0 && onSelect(row.path)}
      onDoubleClick={() => row.hasChildren && onToggle(row.path)}
      style={{ transform: `translateY(${4 + index * ROW}px)`, height: ROW }}
      className="absolute inset-x-0 top-0 px-1"
    >
      <div
        className={cn(
          'flex h-full items-center gap-1.5 rounded-sm pr-2 text-sm',
          selected || dropTarget ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
          (focused || dropTarget) && 'ring-1 ring-accent-line ring-inset',
        )}
        style={{ paddingLeft: 4 + row.depth * INDENT }}
      >
        {row.hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={row.expanded ? 'Collapse' : 'Expand'}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onToggle(row.path)}
            className="-mr-1 flex size-4 shrink-0 items-center justify-center text-fg-subtle hover:text-fg"
          >
            <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('transition-transform duration-100', row.expanded && 'rotate-90')} />
          </button>
        ) : (
          <span aria-hidden className="-mr-1 w-4 shrink-0" />
        )}
        <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={cn('shrink-0', selected ? 'text-accent-hover' : 'text-fg-subtle')} />
        <span className="truncate">{row.name}</span>
      </div>
    </div>
  )
})

export function FolderTree({
  index,
  rootName,
  folder,
  expanded,
  onSelect,
  onExpandedChange,
  dropTarget = null,
}: {
  index: FileIndex
  rootName: string
  /** Folder that files dragged in from the file manager would land in (highlighted). */
  dropTarget?: string | null
  /** Selected folder ("" = project root, or null while searching). */
  folder: string | null
  expanded: ReadonlySet<string>
  onSelect: (path: string) => void
  onExpandedChange: (path: string, expanded: boolean) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [treeFocused, setTreeFocused] = useState(false)
  const rows = useMemo(() => flattenFolders(index, rootName, expanded), [index, rootName, expanded])
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW,
    paddingStart: 4,
    paddingEnd: 8,
    overscan: 10,
  })

  const at = folder === null ? -1 : rows.findIndex((r) => r.path === folder)
  useEffect(() => {
    if (at >= 0) virtualizer.scrollToIndex(at, { align: 'auto' })
  }, [at, virtualizer])

  const expandedRef = useRef(expanded)
  expandedRef.current = expanded
  const toggle = useCallback((path: string) => onExpandedChange(path, !expandedRef.current.has(path)), [onExpandedChange])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = rows[at]
    const go = (i: number) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, i))]
      if (target) onSelect(target.path)
    }
    switch (event.key) {
      case 'ArrowDown':
        go(at + 1)
        break
      case 'ArrowUp':
        go(at - 1)
        break
      case 'Home':
        go(0)
        break
      case 'End':
        go(rows.length - 1)
        break
      case 'ArrowRight':
        if (!row) return
        if (row.hasChildren && !row.expanded) onExpandedChange(row.path, true)
        else if (row.expanded) go(at + 1)
        break
      case 'ArrowLeft': {
        if (!row) return
        if (row.expanded && row.path !== '') onExpandedChange(row.path, false)
        else if (row.path !== '') {
          const parent = row.path.includes('/') ? row.path.slice(0, row.path.lastIndexOf('/')) : ''
          onSelect(parent)
        }
        break
      }
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div
      ref={scrollRef}
      role="tree"
      aria-label="Folders"
      tabIndex={0}
      aria-activedescendant={at >= 0 ? `assets-folder-${rows[at]!.path || '__root'}` : undefined}
      onKeyDown={onKeyDown}
      onFocus={(event) => event.target === event.currentTarget && setTreeFocused(true)}
      onBlur={(event) => event.target === event.currentTarget && setTreeFocused(false)}
      className="relative h-full overflow-x-hidden overflow-y-auto outline-none"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]!
          return (
            <FolderTreeRow
              key={row.path || '__root'}
              row={row}
              index={item.index}
              selected={row.path === folder}
              dropTarget={row.path === dropTarget}
              focused={treeFocused && row.path === folder}
              onSelect={onSelect}
              onToggle={toggle}
            />
          )
        })}
      </div>
    </div>
  )
}
