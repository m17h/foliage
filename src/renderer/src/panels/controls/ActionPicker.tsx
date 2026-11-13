/**
 * Picks one of the project's input actions (behavior parameters of type
 * `action`). The trigger looks like a Select and shows the action's name
 * and what triggers it; the list is searchable, filtered by kind when the
 * parameter asks for one, and links to the Controls screen. An id that no
 * longer exists is shown as missing, not silently replaced.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, Gamepad2, TriangleAlert } from 'lucide-react'
import { ICON_STROKE, Popover, PopoverContent, PopoverTrigger, SearchList, Tooltip, buttonFieldSurface, isMac } from '@/components/ui'
import type { SearchListItem } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ActionKind } from '@shared/controls'
import { openControls } from '@/shell/commands'
import { useControlsStore } from '@/store/controls'
import { KIND_ICONS } from './ActionRow'
import { KIND_INFO, summarizeAction } from './model'
import { useActiveLayout } from './SideCards'

const OPEN_CONTROLS = '\u0000controls'
const platform = isMac ? 'mac' : 'other'

function PickerList({ value, kind, onPick }: { value: string; kind?: ActionKind; onPick: (id: string) => void }) {
  const actions = useControlsStore((s) => s.doc.actions)
  const layout = useActiveLayout()
  const items = useMemo((): SearchListItem[] => {
    return actions
      .filter((action) => !kind || action.kind === kind)
      .map((action) => ({
        value: action.id,
        label: action.label || action.id,
        description: summarizeAction(action, { layout, platform }),
        icon: KIND_ICONS[action.kind],
        hint: action.id,
        keywords: `${action.id} ${action.description}`,
      }))
  }, [actions, kind, layout])
  return (
    <SearchList
      items={items}
      selected={value}
      placeholder="Search actions"
      aria-label="Actions"
      header={
        kind ? (
          <p className="px-3 pb-1.5 text-xs text-fg-subtle">{`${KIND_INFO[kind].label} actions: ${KIND_INFO[kind].summary.toLowerCase()}`}</p>
        ) : undefined
      }
      empty={kind ? `No ${KIND_INFO[kind].label.toLowerCase()} actions yet.` : 'No action has that name.'}
      actions={[{ value: OPEN_CONTROLS, label: 'Edit controls…', icon: Gamepad2 }]}
      onSelect={(picked) => onPick(picked)}
    />
  )
}

export function ActionPicker({
  value,
  kind,
  mixed,
  onChange,
  'aria-label': ariaLabel,
}: {
  value: string
  kind?: ActionKind
  mixed?: boolean
  onChange: (id: string) => void
  'aria-label': string
}) {
  const [open, setOpen] = useState(false)
  const action = useControlsStore((s) => s.doc.actions.find((a) => a.id === value))
  const layout = useActiveLayout()
  const missing = !mixed && !!value && !action
  const wrongKind = !mixed && !!action && !!kind && action.kind !== kind
  const summary = action ? summarizeAction(action, { layout, platform }) : null
  const Icon = action ? KIND_ICONS[action.kind] : missing ? TriangleAlert : Gamepad2

  const trigger = (
    <button
      type="button"
      aria-label={`${ariaLabel}: ${mixed ? 'mixed' : action ? `${action.label || action.id}, ${summary}` : missing ? `missing action ${value}` : 'none'}`}
      className={cn('group/trigger flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-2 text-left text-sm select-none', buttonFieldSurface)}
    >
      {mixed ? (
        <span className="min-w-0 flex-1 truncate text-fg-subtle">—</span>
      ) : (
        <>
          <Icon
            size={13}
            strokeWidth={ICON_STROKE}
            aria-hidden
            className={cn('shrink-0', missing || wrongKind ? 'text-warning' : action ? 'text-fg-subtle' : 'text-fg-faint')}
          />
          <span className={cn('min-w-0 shrink truncate', missing ? 'text-warning' : action ? 'text-fg' : 'text-fg-subtle')}>
            {action ? action.label || action.id : missing ? `Missing: ${value}` : 'None'}
          </span>
          {summary ? <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{summary}</span> : <span className="flex-1" />}
        </>
      )}
      <ChevronDown
        size={14}
        strokeWidth={ICON_STROKE}
        aria-hidden
        className="shrink-0 text-fg-subtle transition-transform duration-150 ease-out group-data-[state=open]/trigger:rotate-180"
      />
    </button>
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {missing || wrongKind ? (
        <Tooltip
          content={
            missing
              ? `The project has no action “${value}”. Pick another one, or add it on the Controls screen.`
              : `“${action!.label || action!.id}” is a ${KIND_INFO[action!.kind].label.toLowerCase()} action; this setting expects a ${KIND_INFO[kind!].label.toLowerCase()} action.`
          }
        >
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        </Tooltip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent padded={false} align="start" className="w-(--radix-popover-trigger-width) min-w-72">
        {open ? (
          <PickerList
            value={mixed ? '' : value}
            kind={kind}
            onPick={(id) => {
              setOpen(false)
              if (id === OPEN_CONTROLS) openControls(action?.id ?? null)
              else if (id !== value || mixed) onChange(id)
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
