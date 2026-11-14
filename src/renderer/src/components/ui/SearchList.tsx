import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { SearchInput } from './SearchInput'

export interface SearchListItem {
  value: string
  label: string
  /** Second line, muted (one line, truncated). */
  description?: string
  icon?: IconSource
  /** Tailwind text color for the icon, e.g. `text-warning`. */
  iconClassName?: string
  /** Extra text matched by the search (not shown). */
  keywords?: string
  /** Muted trailing text, e.g. a type label. */
  hint?: string
  disabled?: boolean
  /** Heading the item is listed under while nothing is typed (consecutive items share it). */
  group?: string
}

export interface SearchListProps {
  items: readonly SearchListItem[]
  onSelect: (value: string) => void
  /** Rows shown below the list whatever the search, e.g. "Create a new behavior…". */
  actions?: readonly SearchListItem[]
  /** Value marked with a check. */
  selected?: string | null
  placeholder?: string
  /** Shown when nothing matches (or the list is empty). */
  empty?: ReactNode
  /** Content above the list (notes, loading state). */
  header?: ReactNode
  'aria-label': string
  className?: string
  /** Max list height in px before it scrolls (default 280). */
  maxHeight?: number
  /** Focus the search field on mount (default true, for popovers). */
  autoFocus?: boolean
  /** Custom filtering and ordering of a typed search (default: items containing the text, in order). */
  rank?: (items: readonly SearchListItem[], needle: string) => SearchListItem[]
}

function matches(item: SearchListItem, needle: string): boolean {
  if (!needle) return true
  return [item.label, item.description, item.keywords, item.hint].some((t) => t?.toLowerCase().includes(needle))
}

/**
 * Search field over a keyboard-navigable list (combobox pattern): type to
 * filter, Up/Down to move, Enter to pick. Meant for popovers such as
 * "Add behavior" and entity pickers. Focuses the search field on mount
 * unless `autoFocus` is false.
 */
export function SearchList({
  items,
  onSelect,
  actions = [],
  selected,
  placeholder = 'Search',
  empty,
  header,
  'aria-label': ariaLabel,
  className,
  maxHeight = 280,
  autoFocus = true,
  rank,
}: SearchListProps) {
  const [query, setQuery] = useState('')
  const listId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const needle = query.trim().toLowerCase()
  const visible = useMemo(
    () => (needle && rank ? rank(items, needle) : items.filter((item) => matches(item, needle))),
    [items, needle, rank],
  )
  const rows = useMemo(() => [...visible, ...actions].filter((item) => !item.disabled), [visible, actions])
  const [active, setActive] = useState(0)

  useEffect(() => {
    setActive((current) => {
      if (needle) return 0
      const index = selected ? rows.findIndex((r) => r.value === selected) : -1
      return index >= 0 ? index : Math.min(current, Math.max(0, rows.length - 1))
    })
    // Only when the filter changes; keep the highlight while rows re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needle])

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const activeRow = rows[active]
  const optionId = (value: string) => `${listId}-${value.replace(/[^a-zA-Z0-9_-]/g, '_')}`

  useEffect(() => {
    if (!activeRow) return
    const el = listRef.current?.querySelector<HTMLElement>(`[id="${CSS.escape(optionId(activeRow.value))}"]`)
    el?.scrollIntoView({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRow?.value])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!rows.length) return
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + delta + rows.length) % rows.length)
    } else if (event.key === 'Home' && !query) {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End' && !query) {
      event.preventDefault()
      setActive(Math.max(0, rows.length - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (activeRow) onSelect(activeRow.value)
    }
  }

  const renderRow = (item: SearchListItem, action: boolean) => {
    const isActive = activeRow?.value === item.value && !item.disabled
    return (
      <div
        key={`${action ? 'a' : 'i'}:${item.value}`}
        id={optionId(item.value)}
        role="option"
        aria-selected={isActive}
        aria-disabled={item.disabled || undefined}
        data-highlighted={isActive ? '' : undefined}
        onPointerMove={() => {
          const index = rows.indexOf(item)
          if (index >= 0 && index !== active) setActive(index)
        }}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!item.disabled) onSelect(item.value)
        }}
        className={cn(
          'group/item flex cursor-default items-center gap-2 rounded-sm px-2 text-sm text-fg select-none',
          item.description ? 'min-h-10 py-1.5' : 'h-6.5',
          'data-highlighted:bg-active',
          item.disabled && 'pointer-events-none opacity-40',
          action && 'text-fg-muted data-highlighted:text-fg',
        )}
      >
        {item.icon ? (
          <span className={cn('flex w-4 shrink-0 items-center justify-center', item.description ? 'h-4 self-start' : 'self-center', item.iconClassName ?? 'text-fg-subtle')}>
            {renderIcon(item.icon, 14)}
          </span>
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{item.label}</span>
          {item.description ? <span className="truncate text-xs text-fg-subtle">{item.description}</span> : null}
        </span>
        {item.hint ? <span className="shrink-0 text-xs text-fg-subtle">{item.hint}</span> : null}
        {selected === item.value ? <Check size={14} strokeWidth={2} aria-hidden className="shrink-0 text-fg-muted" /> : null}
      </div>
    )
  }

  return (
    <div className={cn('flex min-w-0 flex-col', className)}>
      <div className="p-1.5 pb-1">
        <SearchInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder={placeholder}
          aria-label={ariaLabel}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeRow ? optionId(activeRow.value) : undefined}
          onKeyDown={onKeyDown}
        />
      </div>
      {header}
      <div ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="flex min-h-0 flex-col">
        <div className="overflow-y-auto px-1 pb-1" style={{ maxHeight }}>
          {visible.length ? (
            visible.map((item, index) =>
              !needle && item.group && item.group !== visible[index - 1]?.group ? (
                <div key={`g:${item.group}:${item.value}`} role="presentation">
                  <div className="px-2 pt-2 pb-1 text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none">{item.group}</div>
                  {renderRow(item, false)}
                </div>
              ) : (
                renderRow(item, false)
              ),
            )
          ) : (
            <div role="presentation" className="px-2 py-3 text-center text-xs text-fg-subtle">
              {empty ?? (needle ? 'Nothing matches.' : 'Nothing here yet.')}
            </div>
          )}
        </div>
        {actions.length ? (
          <div role="group" className="border-t border-line-strong p-1">
            {actions.map((item) => renderRow(item, true))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
