/**
 * Picks an entity of the open scene (behavior parameters of type `entity`).
 * The trigger looks like a Select; the list is searchable and starts with
 * "None". Only the open popover subscribes to the whole entity list, so
 * scrubbing a transform elsewhere never re-renders closed pickers.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, CircleSlash, TriangleAlert } from 'lucide-react'
import { ICON_STROKE, Popover, PopoverContent, PopoverTrigger, SearchList, buttonFieldSurface } from '@/components/ui'
import type { SearchListItem } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { entityVisual } from '../hierarchy/entity-kind'
import { entityById } from './edit'

const NONE = '\u0000none'

function PickerList({ value, onPick }: { value: string | null; onPick: (id: string | null) => void }) {
  const entities = useSceneStore((s) => s.doc?.entities)
  const items = useMemo((): SearchListItem[] => {
    const list: SearchListItem[] = [{ value: NONE, label: 'None', icon: CircleSlash }]
    for (const entity of entities ?? []) {
      const visual = entityVisual(entity)
      list.push({
        value: entity.id,
        label: entity.name || 'Unnamed',
        icon: visual.icon,
        iconClassName: visual.tone,
        hint: visual.label,
        keywords: entity.id,
      })
    }
    return list
  }, [entities])
  return (
    <SearchList
      items={items}
      selected={value ?? NONE}
      placeholder="Search entities"
      aria-label="Entities"
      empty="No entity has that name."
      onSelect={(picked) => onPick(picked === NONE ? null : picked)}
    />
  )
}

export function EntityPicker({
  value,
  mixed,
  onChange,
  'aria-label': ariaLabel,
}: {
  value: string | null
  mixed?: boolean
  onChange: (id: string | null) => void
  'aria-label': string
}) {
  const [open, setOpen] = useState(false)
  // The entity object keeps its identity until that entity changes.
  const entity = useSceneStore((s) => (value ? (entityById(s.doc, value) ?? null) : null))
  const target = entity ? { name: entity.name || 'Unnamed', visual: entityVisual(entity) } : null
  const missing = value !== null && entity === null
  const Icon = target ? target.visual.icon : missing ? TriangleAlert : CircleSlash

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${ariaLabel}: ${mixed ? 'mixed' : target ? target.name : missing ? 'missing entity' : 'none'}`}
          className={cn(
            'group/trigger flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-2 text-left text-sm select-none',
            buttonFieldSurface,
          )}
        >
          {mixed ? (
            <span className="min-w-0 flex-1 truncate text-fg-subtle">—</span>
          ) : (
            <>
              <Icon
                size={13}
                strokeWidth={ICON_STROKE}
                aria-hidden
                className={cn('shrink-0', target ? target.visual.tone : missing ? 'text-warning' : 'text-fg-faint')}
              />
              <span
                className={cn('min-w-0 flex-1 truncate', target ? 'text-fg' : missing ? 'text-warning' : 'text-fg-subtle')}
                title={missing ? `No entity with id “${value}” in this scene` : undefined}
              >
                {target ? target.name : missing ? 'Missing entity' : 'None'}
              </span>
            </>
          )}
          <ChevronDown
            size={14}
            strokeWidth={ICON_STROKE}
            aria-hidden
            className="shrink-0 text-fg-subtle transition-transform duration-150 ease-out group-data-[state=open]/trigger:rotate-180"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent padded={false} align="start" className="w-(--radix-popover-trigger-width) min-w-60">
        {open ? (
          <PickerList
            value={mixed ? null : value}
            onPick={(id) => {
              setOpen(false)
              onChange(id)
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
