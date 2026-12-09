/**
 * Searchable list of the project's images and sprite sheets with
 * thumbnails, for popovers (the Sprite section's image field, the sheet
 * editor's normal map). Up/Down move, Enter picks.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Brush, Check, CircleSlash } from 'lucide-react'
import { isSpriteSheetPath } from '@shared/sprite'
import { isRigPath } from '@shared/rig/format'
import { SearchInput } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { getFileIndex, parentFolder } from '../assets/file-index'
import { isSpriteSource } from '../assets/file-types'
import { AssetThumb } from './AssetThumb'
import { characterParts } from './character-parts'

const NONE = '\u0000none'

export function ImagePicker({
  value,
  onPick,
  sheets = true,
  allowNone = false,
  pixelDocs = false,
  'aria-label': ariaLabel,
}: {
  value: string | null
  onPick: (path: string | null) => void
  /** Include sprite sheets (default true); false lists plain images only. */
  sheets?: boolean
  allowNone?: boolean
  /** Pictures for particles: pixel art documents first, then sheets and images (no layered characters). */
  pixelDocs?: boolean
  'aria-label': string
}) {
  const files = useProjectStore((s) => s.files)
  const [query, setQuery] = useState('')
  const listId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // A layered character's part images are folded under it (search still finds them).
  const parts = useMemo(() => characterParts(getFileIndex(files).all.map((n) => n.path)), [files])
  const partCount = useMemo(() => {
    const counts = new Map<string, number>()
    for (const rig of parts.values()) counts.set(rig, (counts.get(rig) ?? 0) + 1)
    return counts
  }, [parts])

  const all = useMemo(() => {
    const index = getFileIndex(files)
    const isDoc = (path: string) => pixelDocs && path.toLowerCase().endsWith('.pixel.json')
    return index.all
      .filter((n) => n.kind === 'file' && (isDoc(n.path) || (isSpriteSource(n.path) && (sheets || !isSpriteSheetPath(n.path)) && !(pixelDocs && isRigPath(n.path)))))
      // Pixel documents first (when asked), then sheets (they carry frames and animations), then images, each A-Z by path.
      .sort((a, b) => Number(isDoc(b.path)) - Number(isDoc(a.path)) || Number(isSpriteSheetPath(b.path)) - Number(isSpriteSheetPath(a.path)) || a.path.localeCompare(b.path))
  }, [files, sheets, pixelDocs])

  const needle = query.trim().toLowerCase()
  const rows = useMemo(() => {
    const matching = all.filter((n) => (needle ? n.path.toLowerCase().includes(needle) : !parts.has(n.path) || n.path === value)).map((n) => n.path)
    return allowNone && !needle ? [NONE, ...matching] : matching
  }, [all, needle, allowNone, parts, value])

  const [active, setActive] = useState(() => Math.max(0, rows.indexOf(value ?? (allowNone ? NONE : ''))))
  useEffect(() => setActive(0), [needle])
  useEffect(() => inputRef.current?.focus(), [])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length) setActive((i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[active]
      if (row !== undefined) onPick(row === NONE ? null : row)
    }
  }

  const optionId = (i: number) => `${listId}-${i}`

  return (
    <div className="flex min-w-0 flex-col">
      <div className="p-1.5 pb-1">
        <SearchInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder={pixelDocs ? 'Search pixel art and images' : sheets ? 'Search images and sprite sheets' : 'Search images'}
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
            {all.length === 0
              ? pixelDocs
                ? 'This project has no pixel art or images yet. Draw your own, add PNG files to the project folder, or ask the AI to draw some.'
                : 'This project has no images yet. Add PNG files to the project folder, or ask the AI to make some.'
              : 'No image matches.'}
          </div>
        ) : (
          rows.map((path, i) => {
            const none = path === NONE
            const selected = none ? value === null || value === '' : value === path
            const name = none ? 'None' : path.slice(path.lastIndexOf('/') + 1)
            const folder = none ? '' : parentFolder(path)
            const doc = !none && path.toLowerCase().endsWith('.pixel.json')
            return (
              <div
                key={path}
                id={optionId(i)}
                data-index={i}
                role="option"
                aria-selected={i === active}
                data-highlighted={i === active ? '' : undefined}
                onPointerMove={() => i !== active && setActive(i)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => onPick(none ? null : path)}
                className="flex h-10 cursor-default items-center gap-2 rounded-sm px-1.5 select-none data-highlighted:bg-active"
              >
                {none ? (
                  <span className="flex size-8 shrink-0 items-center justify-center text-fg-subtle">
                    <CircleSlash size={14} strokeWidth={1.75} aria-hidden />
                  </span>
                ) : doc ? (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-success-soft text-success">
                    <Brush size={14} strokeWidth={1.75} aria-hidden />
                  </span>
                ) : (
                  <AssetThumb path={path} box={32} />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-fg">{name}</span>
                  {none ? null : (
                    <span className="truncate text-xs text-fg-subtle">
                      {doc ? 'Pixel art' : /.rig.json$/i.test(path) ? 'Layered character' : isSpriteSheetPath(path) ? 'Sprite sheet' : parts.has(path) ? 'Part of a layered character' : 'Image'}
                      {partCount.get(path) ? ` · ${partCount.get(path)} parts (search to pick one)` : folder ? ` · ${folder}` : ''}
                    </span>
                  )}
                </span>
                {selected ? <Check size={14} strokeWidth={2} aria-hidden className={cn('shrink-0 text-fg-muted')} /> : null}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
