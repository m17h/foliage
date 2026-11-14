import { memo, useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { ChevronRight, Eye, EyeOff, Zap } from 'lucide-react'
import { cn } from '@/lib/cn'
import { ICON_STROKE } from '@/components/ui'
import { humanizeBehaviorName } from '../inspector/behavior-model'
import { entityVisual } from './entity-kind'
import type { TreeRow as TreeRowModel } from './tree-model'

export const ROW_HEIGHT = 24
/** Horizontal step per depth level. */
export const INDENT = 12
/** Left padding before the depth-0 chevron column (inside the 4px row inset). */
export const ROW_PAD = 4
/** Chevron column width. */
export const CHEVRON = 16
/** Space above the first row. */
export const LIST_PAD_TOP = 4

export interface RowHandlers {
  pointerDown(event: PointerEvent, id: string): void
  click(event: MouseEvent, id: string): void
  doubleClick(id: string): void
  toggleExpanded(id: string, recursive: boolean): void
  toggleEnabled(id: string): void
  dragStart(event: DragEvent, id: string): void
  dragEnd(): void
  commitRename(id: string, name: string | null, refocus: boolean): void
}

interface TreeRowProps {
  row: TreeRowModel
  index: number
  selected: boolean
  /** Primary selection and the tree has keyboard focus. */
  focused: boolean
  renaming: boolean
  dropInside: boolean
  dragging: boolean
  handlers: RowHandlers
}

function Name({ name, match, muted }: { name: string; match: TreeRowModel['match']; muted: boolean }) {
  if (!match) return <span className={cn('truncate', muted && 'text-fg-subtle')}>{name}</span>
  const [start, end] = match
  return (
    <span className="truncate">
      {name.slice(0, start)}
      <span className="rounded-[2px] bg-warning-soft text-warning">{name.slice(start, end)}</span>
      {name.slice(end)}
    </span>
  )
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string | null, refocus: boolean) => void }) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const finish = (name: string | null, refocus: boolean) => {
    if (done.current) return
    done.current = true
    onDone(name, refocus)
  }
  useLayoutEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Keep editing keys (Delete, Ctrl+D, Ctrl+Z...) away from the shell's global shortcuts.
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      finish(value, true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      finish(null, true)
    }
  }
  return (
    <input
      ref={ref}
      value={value}
      aria-label="Object name"
      spellCheck={false}
      autoComplete="off"
      data-ui-consume-escape=""
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(value, false)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="-ml-1 h-5 min-w-0 flex-1 rounded-sm border border-accent bg-raised px-1 text-sm text-fg outline-none"
    />
  )
}

/** One 24px hierarchy row. Memoized: re-renders only when its entity or row state changes. */
export const TreeRow = memo(function TreeRow({ row, index, selected, focused, renaming, dropInside, dragging, handlers }: TreeRowProps) {
  const { entity, depth, hasChildren, expanded, dimmed, context, match } = row
  const visual = entityVisual(entity)
  const Icon = visual.icon
  const indent = ROW_PAD + depth * INDENT
  const behaviors = entity.components.behaviors ? Object.keys(entity.components.behaviors) : []

  return (
    <div
      role="treeitem"
      id={`hierarchy-row-${entity.id}`}
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={hasChildren ? expanded : undefined}
      data-entity-id={entity.id}
      draggable={!renaming}
      onPointerDown={(event) => handlers.pointerDown(event, entity.id)}
      onClick={(event) => handlers.click(event, entity.id)}
      onDoubleClick={() => handlers.doubleClick(entity.id)}
      onDragStart={(event) => handlers.dragStart(event, entity.id)}
      onDragEnd={handlers.dragEnd}
      style={{ transform: `translateY(${LIST_PAD_TOP + index * ROW_HEIGHT}px)`, height: ROW_HEIGHT }}
      className="group/row absolute inset-x-0 top-0 px-1"
    >
      <div
        className={cn(
          'relative flex h-full items-center rounded-sm pr-1 text-sm',
          selected ? 'bg-accent-soft text-fg' : 'text-fg hover:bg-hover',
          focused && 'ring-1 ring-accent-line ring-inset',
          dropInside && 'bg-accent-soft ring-1 ring-accent ring-inset',
          dragging && 'opacity-50',
        )}
      >
        {/* Indent guides: one vertical line per ancestor level, centered on its chevron column. */}
        {Array.from({ length: depth }, (_, d) => (
          <span
            key={d}
            aria-hidden
            className="pointer-events-none absolute inset-y-0 w-px bg-line"
            style={{ left: ROW_PAD + d * INDENT + CHEVRON / 2 - 0.5 }}
          />
        ))}
        <span aria-hidden style={{ width: indent }} className="shrink-0" />
        {hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={expanded ? 'Collapse' : 'Expand'}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              handlers.toggleExpanded(entity.id, event.altKey)
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className="flex h-full shrink-0 items-center justify-center text-fg-subtle hover:text-fg"
            style={{ width: CHEVRON }}
          >
            <ChevronRight
              size={12}
              strokeWidth={2}
              aria-hidden
              className={cn('transition-transform duration-100 ease-out', expanded && 'rotate-90')}
            />
          </button>
        ) : (
          <span aria-hidden className="shrink-0" style={{ width: CHEVRON }} />
        )}
        <span className={cn('flex min-w-0 flex-1 items-center gap-1.5', dimmed && 'opacity-45')}>
          <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={cn('shrink-0', visual.tone)} />
          {renaming ? (
            <RenameInput initial={entity.name} onDone={(name, refocus) => handlers.commitRename(entity.id, name, refocus)} />
          ) : (
            <Name name={entity.name || 'Unnamed'} match={match} muted={context} />
          )}
        </span>
        {behaviors.length ? (
          <span
            role="img"
            aria-label={`Behaviors: ${behaviors.map(humanizeBehaviorName).join(', ')}`}
            title={`Behaviors: ${behaviors.map(humanizeBehaviorName).join(', ')}`}
            className={cn('ml-1 flex shrink-0', selected ? 'text-fg-subtle' : 'text-fg-faint', dimmed && 'opacity-45')}
          >
            <Zap size={11} strokeWidth={ICON_STROKE} aria-hidden />
          </span>
        ) : null}
        <button
          type="button"
          tabIndex={-1}
          aria-label={entity.enabled ? `Disable ${entity.name}` : `Enable ${entity.name}`}
          title={entity.enabled ? 'Disable' : 'Enable'}
          aria-pressed={!entity.enabled}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            handlers.toggleEnabled(entity.id)
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          className={cn(
            'ml-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-active hover:text-fg',
            entity.enabled ? 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100' : 'opacity-100',
          )}
        >
          {entity.enabled ? (
            <Eye size={13} strokeWidth={ICON_STROKE} aria-hidden />
          ) : (
            <EyeOff size={13} strokeWidth={ICON_STROKE} aria-hidden />
          )}
        </button>
      </div>
    </div>
  )
})
