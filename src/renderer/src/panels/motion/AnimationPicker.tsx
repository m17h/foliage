/**
 * The Animation field of the Model section: a searchable list of every clip
 * the model can play, grouped by where it comes from (the model's own file,
 * then each animation library). Libraries can hold hundreds of clips: the
 * list filters as you type, shows at most a few hundred rows at once, and
 * reads facts (category) only for libraries already analyzed.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Check, ChevronDown, CircleSlash, Library } from 'lucide-react'
import type { ModelTemplate } from '@runtime/render/models'
import { Popover, PopoverContent, PopoverTrigger, SearchInput, buttonFieldSurface } from '@/components/ui'
import { cn } from '@/lib/cn'
import { libraryLabel } from './motion-store'

const NONE = '\u0000none'
const MAX_ROWS = 300

interface Row {
  kind: 'clip' | 'none' | 'group'
  value: string
  label: string
  hint?: string
  count?: number
}

export interface AnimationPickerProps {
  template: ModelTemplate
  /** Current animation ('' rest pose); undefined when the selection differs. */
  value: string | undefined
  /** The current name is not a clip of the model. */
  missing: boolean
  onPick(name: string): void
  /** Opens the motion browser (search with facts and previews). */
  onBrowse?(): void
  /** What "no animation" means here. Default "None (rest pose)". */
  emptyLabel?: string
  /** Shown instead of the name when nothing is chosen (e.g. what plays automatically). */
  emptyValueLabel?: string
}

export function AnimationPicker({ template, value, missing, onPick, onBrowse, emptyLabel = 'None (rest pose)', emptyValueLabel }: AnimationPickerProps) {
  const [open, setOpen] = useState(false)
  const current = value === undefined ? null : value
  const label = value === undefined ? 'Mixed' : value === '' ? (emptyValueLabel ?? emptyLabel) : missing ? `${value} (missing)` : value
  const info = template.clipInfo.find((c) => c.name === value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Animation: ${label}`}
          className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-2 text-left text-sm')}
        >
          <span className={cn('min-w-0 flex-1 truncate', value ? (missing ? 'text-warning' : 'text-fg') : 'text-fg-subtle')}>{label}</span>
          {info ? <span className="shrink-0 text-xs text-fg-subtle tabular">{info.duration.toFixed(2)} s</span> : null}
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
        </button>
      </PopoverTrigger>
      <PopoverContent padded={false} align="start" className="w-[min(360px,calc(100vw-32px))]">
        {open ? (
          <ClipList
            template={template}
            value={current}
            emptyLabel={emptyLabel}
            onPick={(name) => {
              setOpen(false)
              onPick(name)
            }}
            onBrowse={
              onBrowse
                ? () => {
                    setOpen(false)
                    onBrowse()
                  }
                : undefined
            }
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

function ClipList({ template, value, onPick, onBrowse, emptyLabel }: { template: ModelTemplate; value: string | null; onPick(name: string): void; onBrowse?: () => void; emptyLabel: string }) {
  const [query, setQuery] = useState('')
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const needle = query.trim().toLowerCase()
  const { rows, total } = useMemo(() => {
    const groups = new Map<string, { name: string; duration: number }[]>()
    for (const clip of template.clipInfo) {
      const source = 'source' in clip ? (clip as { source: string }).source : ''
      if (needle && !clip.name.toLowerCase().includes(needle) && !(source && libraryLabel(source).toLowerCase().includes(needle))) continue
      const list = groups.get(source) ?? []
      list.push(clip)
      groups.set(source, list)
    }
    const out: Row[] = needle ? [] : [{ kind: 'none', value: NONE, label: emptyLabel }]
    let total = 0
    const several = groups.size > 1 || (groups.size === 1 && !groups.has(''))
    for (const [source, clips] of groups) {
      total += clips.length
      if (several) out.push({ kind: 'group', value: `group:${source}`, label: source ? libraryLabel(source) : 'In this model', count: clips.length, hint: source || undefined })
      for (const c of clips) {
        if (out.length > MAX_ROWS) break
        out.push({ kind: 'clip', value: c.name, label: c.name, hint: `${c.duration.toFixed(2)} s` })
      }
    }
    return { rows: out, total }
  }, [template, needle, emptyLabel])
  const selectable = rows.map((r, i) => (r.kind === 'group' ? -1 : i)).filter((i) => i >= 0)
  const [active, setActive] = useState(() => Math.max(0, rows.findIndex((r) => (value === '' ? r.kind === 'none' : r.value === value))))
  useEffect(() => setActive(selectable[0] ?? 0), [needle]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => inputRef.current?.focus(), [])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const move = (delta: number) => {
    if (!selectable.length) return
    const at = selectable.indexOf(active)
    setActive(selectable[(at + delta + selectable.length) % selectable.length]!)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[active]
      if (row && row.kind !== 'group') onPick(row.kind === 'none' ? '' : row.value)
    }
  }
  const optionId = (i: number) => `${listId}-${i}`
  const shown = rows.filter((r) => r.kind === 'clip').length
  return (
    <div className="flex min-w-0 flex-col">
      <div className="p-1.5 pb-1">
        <SearchInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder={`Search ${template.clipInfo.length} animations`}
          aria-label="Animations"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? optionId(active) : undefined}
          onKeyDown={onKeyDown}
        />
      </div>
      <div ref={listRef} id={listId} role="listbox" aria-label="Animations" className="max-h-80 overflow-y-auto px-1 pb-1">
        {rows.length === 0 ? (
          <div role="presentation" className="px-2 py-4 text-center text-xs text-fg-subtle">
            No animation matches.
          </div>
        ) : (
          rows.map((row, i) =>
            row.kind === 'group' ? (
              <div key={row.value} role="presentation" title={row.hint} className="flex items-center gap-1.5 px-1.5 pt-2 pb-1 text-2xs font-medium tracking-wide text-fg-subtle uppercase">
                {row.hint ? <Library size={12} strokeWidth={1.75} aria-hidden /> : null}
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                <span className="tabular">{row.count}</span>
              </div>
            ) : (
              <div
                key={`${row.kind}:${row.value}:${i}`}
                id={optionId(i)}
                data-index={i}
                role="option"
                aria-selected={i === active}
                data-highlighted={i === active ? '' : undefined}
                onPointerMove={() => i !== active && setActive(i)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => onPick(row.kind === 'none' ? '' : row.value)}
                className="flex h-7 cursor-default items-center gap-2 rounded-sm px-1.5 select-none data-highlighted:bg-active"
              >
                {row.kind === 'none' ? <CircleSlash size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" /> : null}
                <span className="min-w-0 flex-1 truncate text-sm text-fg">{row.label}</span>
                {row.hint ? <span className="shrink-0 text-xs text-fg-subtle tabular">{row.hint}</span> : null}
                {(row.kind === 'none' ? value === '' : value === row.value) ? <Check size={14} strokeWidth={2} aria-hidden className="shrink-0 text-fg-muted" /> : null}
              </div>
            ),
          )
        )}
        {shown < total ? <div className="px-2 py-2 text-center text-xs text-fg-subtle">Showing {shown} of {total}: type to narrow down.</div> : null}
      </div>
      {onBrowse ? (
        <div className="border-t border-line p-1">
          <button type="button" onClick={onBrowse} className="flex h-7 w-full items-center gap-2 rounded-sm px-1.5 text-left text-sm text-fg-muted hover:bg-active hover:text-fg">
            <Library size={14} strokeWidth={1.75} aria-hidden />
            Browse animations…
            <span className="ml-auto text-xs text-fg-subtle">previews, packs</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
