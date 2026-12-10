/**
 * Searchable pickers with pictures for popovers: rows of game data (links,
 * starting items, a behavior's `data` parameter) and project files of a kind
 * (an asset field). Up/Down move, Enter picks, typing searches.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Check, CircleSlash, FileQuestion } from 'lucide-react'
import { ICON_STROKE, SearchInput } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import type { AssetKind } from '@shared/game-data/format'
import { getFileIndex, parentFolder } from '@/panels/assets/file-index'
import { fileKind, isSpriteSource } from '@/panels/assets/file-types'
import { AssetThumb } from '@/panels/sprites/AssetThumb'

export interface PickItem {
  value: string
  label: string
  /** A quieter line (the table, a stat, the folder). */
  sub?: string
  /** A project picture shown as its thumbnail. */
  picture?: string
  /** Something to show instead of a picture (an icon). */
  mark?: ReactNode
  /** Heading shown above it while nothing is typed (items in a row share it). */
  group?: string
  keywords?: string
}

const NONE = '\u0000none'

export function PickList({
  items,
  value,
  onPick,
  allowNone = false,
  noneLabel = 'None',
  placeholder,
  empty,
  'aria-label': ariaLabel,
}: {
  items: readonly PickItem[]
  value: string | null
  onPick: (value: string | null) => void
  allowNone?: boolean
  noneLabel?: string
  placeholder: string
  /** Shown when there is nothing at all to pick. */
  empty: ReactNode
  'aria-label': string
}) {
  const [query, setQuery] = useState('')
  const listId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const needle = query.trim().toLowerCase()
  const rows = useMemo(() => {
    const hits = needle ? items.filter((i) => `${i.label} ${i.sub ?? ''} ${i.value} ${i.keywords ?? ''}`.toLowerCase().includes(needle)) : items
    return allowNone && !needle ? [{ value: NONE, label: noneLabel } as PickItem, ...hits] : hits
  }, [items, needle, allowNone, noneLabel])
  const [active, setActive] = useState(() => Math.max(0, rows.findIndex((r) => r.value === (value || (allowNone ? NONE : '')))))
  useEffect(() => setActive(0), [needle])
  useEffect(() => inputRef.current?.focus(), [])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = (row: PickItem | undefined) => {
    if (row) onPick(row.value === NONE ? null : row.value)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length) setActive((i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(rows[active])
    }
  }
  const optionId = (i: number) => `${listId}-${i}`

  return (
    <div className="flex w-72 min-w-0 flex-col">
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
          aria-activedescendant={rows.length ? optionId(active) : undefined}
          onKeyDown={onKeyDown}
        />
      </div>
      <div ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="max-h-80 overflow-y-auto px-1 pb-1">
        {rows.length === 0 ? (
          <div role="presentation" className="px-2 py-4 text-center text-xs text-fg-subtle">
            {items.length === 0 ? empty : 'Nothing matches.'}
          </div>
        ) : (
          rows.map((row, i) => {
            const none = row.value === NONE
            const selected = none ? !value : value === row.value
            const heading = !needle && row.group && row.group !== rows[i - 1]?.group ? row.group : null
            return (
              <div key={row.value}>
                {heading ? <div className="px-1.5 pt-2 pb-1 text-2xs font-semibold tracking-wide text-fg-subtle uppercase">{heading}</div> : null}
                <div
                  id={optionId(i)}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  data-highlighted={i === active ? '' : undefined}
                  onPointerMove={() => i !== active && setActive(i)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => pick(row)}
                  className="flex h-10 cursor-default items-center gap-2 rounded-sm px-1.5 select-none data-highlighted:bg-active"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm text-fg-subtle">
                    {none ? <CircleSlash size={14} strokeWidth={ICON_STROKE} aria-hidden /> : row.picture ? <AssetThumb path={row.picture} box={32} badge={false} /> : (row.mark ?? <span className="flex size-8 items-center justify-center rounded-sm bg-raised text-xs font-semibold text-fg-muted">{row.label.charAt(0).toUpperCase()}</span>)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm text-fg">{row.label}</span>
                    {row.sub ? <span className="truncate text-xs text-fg-subtle">{row.sub}</span> : null}
                  </span>
                  {selected ? <Check size={14} strokeWidth={2} aria-hidden className="shrink-0 text-accent" /> : null}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

const AUDIO = /\.(?:ogg|mp3|wav|m4a|aac|flac|webm)$/i

/** Whether a project file is of an asset kind. */
export function fileOfKind(path: string, kind: AssetKind | undefined): boolean {
  const p = path.toLowerCase()
  if (p.startsWith('.') || p.includes('/.') || p.startsWith('node_modules/')) return false
  switch (kind ?? 'file') {
    case 'image':
      return isSpriteSource(path)
    case 'sound':
      return AUDIO.test(p) || p.endsWith('.sound.json')
    case 'model':
      return /\.(?:glb|gltf|fbx|obj|vrm)$/i.test(p)
    case 'object':
      return p.endsWith('.object.json')
    case 'effect':
      return p.endsWith('.effect.json')
    case 'scene':
      return p.endsWith('.scene.json')
    default:
      return true
  }
}

/** Project files of a kind, for an asset field. */
export function FilePickList({ kind, value, onPick, 'aria-label': ariaLabel }: { kind: AssetKind | undefined; value: string; onPick: (path: string | null) => void; 'aria-label': string }) {
  const files = useProjectStore((s) => s.files)
  const items = useMemo<PickItem[]>(() => {
    const all = getFileIndex(files).all.filter((n) => n.kind === 'file' && fileOfKind(n.path, kind))
    return all
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((n) => ({ value: n.path, label: n.name, sub: parentFolder(n.path) || 'Project folder', picture: isSpriteSource(n.path) ? n.path : undefined, mark: isSpriteSource(n.path) ? undefined : <FileQuestion size={14} strokeWidth={ICON_STROKE} aria-hidden data-kind={fileKind(n)} /> }))
  }, [files, kind])
  const what = KIND_WORDS[kind ?? 'file']
  return (
    <PickList
      items={items}
      value={value || null}
      onPick={onPick}
      allowNone
      placeholder={`Search ${what.many}`}
      empty={`This project has no ${what.many} yet. Add them to the project folder, or ask the AI to make some.`}
      aria-label={ariaLabel}
    />
  )
}

export const KIND_WORDS: Record<AssetKind, { one: string; many: string }> = {
  image: { one: 'picture', many: 'pictures' },
  sound: { one: 'sound', many: 'sounds' },
  model: { one: '3D model', many: '3D models' },
  object: { one: 'reusable object', many: 'reusable objects' },
  effect: { one: 'effect', many: 'effects' },
  scene: { one: 'scene', many: 'scenes' },
  file: { one: 'file', many: 'files' },
}

export function Thumb({ picture, label, size = 32, className }: { picture: string; label: string; size?: number; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-raised', className)} style={{ width: size, height: size }} aria-hidden>
      {picture ? <AssetThumb path={picture} box={size} badge={false} /> : <span className="text-xs font-semibold text-fg-muted">{label.trim().charAt(0).toUpperCase() || '·'}</span>}
    </span>
  )
}
