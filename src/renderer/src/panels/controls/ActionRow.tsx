/**
 * One action in the list: its name, description and code name, a live
 * meter ("Try it"), what triggers it on keyboard & mouse and on a
 * controller, and calm notes about inputs it shares with other actions.
 */
import { memo, useMemo, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ArrowDown, ArrowUp, CircleDot, Copy, Ellipsis, Move, Pencil, SlidersHorizontal, Tag, Trash, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ICON_STROKE,
  InlineText,
  Tooltip,
  isMac,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import type { Action, ActionKind, ControlsDoc, GamepadLayout } from '@shared/controls'
import { controlsStore } from '@/store/controls'
import { BindingCell } from './bindings'
import { liveMeterRef, liveRowRef } from './live'
import { KIND_INFO, describeSources, moveAction, removeAction, removeBinding, updateAction, type Conflict } from './model'
import { useControlsUi } from './ui-store'

const platform = isMac ? 'mac' : 'other'

export const KIND_ICONS: Record<ActionKind, LucideIcon> = { button: CircleDot, direction: Move, amount: SlidersHorizontal }

function setDoc(doc: ControlsDoc, label: string) {
  if (doc !== controlsStore.getState().doc) controlsStore.getState().setDoc(doc, label)
}

/** Live indicator: a dot (button), a dot moving in a circle (direction) or a bar (amount). */
function LiveMeter({ action }: { action: Action }) {
  const ref = useMemo(() => liveMeterRef(action.id), [action.id])
  if (action.kind === 'direction') {
    return (
      <span ref={ref} aria-hidden className="controls-meter-dir relative flex size-4 shrink-0 items-center justify-center rounded-full border border-line-strong">
        <span className="controls-live-dot size-1.5 rounded-full bg-fg-faint" />
      </span>
    )
  }
  if (action.kind === 'amount') {
    return (
      <span ref={ref} aria-hidden className="controls-meter-amount relative h-1.5 w-4 shrink-0 overflow-hidden rounded-full bg-active">
        <span className="absolute inset-y-0 left-1/2 w-1/2 origin-left bg-accent" style={{ transform: 'scaleX(var(--live-v, 0))' }} />
      </span>
    )
  }
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
      <span className="controls-live-dot size-2 rounded-full bg-fg-faint" />
    </span>
  )
}

interface ConflictNote {
  key: string
  text: string
  fixes: { label: string; run: () => void }[]
}

function conflictNotes(action: Action, conflicts: readonly Conflict[], doc: ControlsDoc, layout: GamepadLayout): ConflictNote[] {
  const notes: ConflictNote[] = []
  const name = (id: string) => {
    const other = doc.actions.find((a) => a.id === id)
    return other?.label || id
  }
  for (const conflict of conflicts) {
    const other = name(conflict.otherId)
    const what = describeSources(conflict.sources, { layout, platform })
    const fixes: ConflictNote['fixes'] = []
    if (!conflict.otherIsComposite) {
      fixes.push({
        label: `Remove from ${other}`,
        run: () => setDoc(removeBinding(controlsStore.getState().doc, conflict.otherId, conflict.otherIndex), `Remove ${what} from ${other}`),
      })
    }
    if (!conflict.thisIsComposite) {
      fixes.push({
        label: 'Remove here',
        run: () => setDoc(removeBinding(controlsStore.getState().doc, action.id, conflict.index), `Remove ${what} from ${action.label || action.id}`),
      })
    }
    if (!fixes.length) {
      fixes.push({ label: `Show ${other}`, run: () => revealAction(conflict.otherId) })
    }
    notes.push({ key: `${conflict.index}:${conflict.otherId}:${conflict.otherIndex}`, text: `${what} also ${conflict.sources.length > 1 ? 'control' : 'controls'} ${other}.`, fixes })
  }
  return notes
}

/** Selects an action and scrolls it into view. */
export function revealAction(id: string) {
  useControlsUi.getState().select(id)
  requestAnimationFrame(() => document.querySelector(`[data-action-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

export interface ActionRowProps {
  action: Action
  index: number
  count: number
  conflicts: readonly Conflict[] | undefined
  layout: GamepadLayout
  selected: boolean
  /** Hovered/selected elsewhere (diagram part): outline the matching chips. */
  highlight: ReadonlySet<string> | null
  /** This row is linked to the hovered diagram part. */
  linked: boolean
  onChangeId: (id: string) => void
}

export const ActionRow = memo(function ActionRow({
  action,
  index,
  count,
  conflicts,
  layout,
  selected,
  highlight,
  linked,
  onChangeId,
}: ActionRowProps) {
  const rowRef = useMemo(() => liveRowRef(action.id), [action.id])
  const editName = useControlsUi((s) => s.editName === action.id)
  const name = action.label || action.id
  const KindIcon = KIND_ICONS[action.kind]
  const [editingName, setEditingName] = useState(false)

  const conflictByIndex = useMemo(() => {
    const map = new Map<number, string>()
    const doc = controlsStore.getState().doc
    for (const c of conflicts ?? []) {
      const other = doc.actions.find((a) => a.id === c.otherId)
      map.set(c.index, `Also controls ${other?.label || c.otherId}.`)
    }
    return map
  }, [conflicts])
  const notes = useMemo(
    () => (conflicts?.length ? conflictNotes(action, conflicts, controlsStore.getState().doc, layout) : []),
    [action, conflicts, layout],
  )

  const move = (delta: number) => setDoc(moveAction(controlsStore.getState().doc, action.id, delta), `Move ${name}`)
  const remove = () => {
    setDoc(removeAction(controlsStore.getState().doc, action.id), `Delete ${name}`)
    toast(`Deleted “${name}”`, {
      id: 'controls-delete',
      action: { label: 'Undo', onClick: () => controlsStore.getState().undo() },
    })
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('button, input, a, [role="menuitem"]')) return
    useControlsUi.getState().select(selected ? null : action.id)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      move(event.key === 'ArrowUp' ? -1 : 1)
      requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }))
    }
  }

  return (
    <div
      ref={rowRef}
      role="row"
      aria-selected={selected}
      data-action-row={action.id}
      data-selected={selected ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerEnter={() => useControlsUi.getState().setHover({ type: 'action', id: action.id })}
      onPointerLeave={() => useControlsUi.getState().setHover(null)}
      onFocus={() => useControlsUi.getState().select(action.id)}
      onKeyDown={onKeyDown}
      className={cn(
        'controls-row group/row border-b border-line',
        selected ? 'bg-[color-mix(in_srgb,var(--color-accent)_6%,transparent)]' : linked ? 'bg-hover/60' : 'hover:bg-[color-mix(in_srgb,var(--color-hover)_55%,transparent)]',
      )}
    >
      <div className="controls-grid items-start py-2">
        <div role="rowheader" className="@container/action flex min-w-0 items-start gap-2.5 pl-4">
          <div className="flex h-6 items-center">
            <LiveMeter action={action} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Line 1 belongs to the name: only the small kind icon sits beside it, so it truncates only
                when the column itself is narrower than the name (full text in the tooltip). */}
            <div className="flex h-6 min-w-0 items-center gap-1.5">
              <div className={cn('-ml-1 min-w-0', editingName ? 'flex-1' : 'flex-initial')}>
                <InlineText
                  value={action.label}
                  placeholder={action.id}
                  required
                  maxLength={60}
                  autoEdit={editName}
                  onEditingChange={(editing) => {
                    setEditingName(editing)
                    if (!editing && useControlsUi.getState().editName === action.id) useControlsUi.getState().setEditName(null)
                  }}
                  onCommit={(label) => setDoc(updateAction(controlsStore.getState().doc, action.id, { label }), `Rename ${name}`)}
                  className="controls-row-name text-sm font-medium text-fg"
                  title={action.label || action.id}
                  aria-label="Action name"
                />
              </div>
              <Tooltip content={`${KIND_INFO[action.kind].label}: ${KIND_INFO[action.kind].summary}`}>
                <span className="flex shrink-0 text-fg-faint" aria-label={`Kind: ${KIND_INFO[action.kind].label}`} role="img">
                  <KindIcon size={12} strokeWidth={ICON_STROKE} aria-hidden />
                </span>
              </Tooltip>
            </div>
            {/* Line 2: description, then the code name (secondary: it gives way first when space runs out). */}
            <div className="flex min-w-0 items-center gap-2">
            <div className="-ml-1 flex min-w-0 shrink">
            <InlineText
              value={action.description}
              placeholder="Add a description"
              maxLength={200}
              onCommit={(description) => setDoc(updateAction(controlsStore.getState().doc, action.id, { description }), `Describe ${name}`)}
              className={cn(
                'text-xs text-fg-subtle',
                !action.description && 'opacity-0 group-hover/row:opacity-100 group-data-[selected]/row:opacity-100 focus-visible:opacity-100',
              )}
              title={action.description || undefined}
              aria-label="Description"
            />
            </div>
              <Tooltip content={`Game code asks for this action as “${action.id}”. Change it from the ⋯ menu.`}>
                {/* Whole or not at all: hidden in narrow columns (always in the ⋯ menu, with Copy). */}
                <span className="ml-auto hidden shrink-0 font-mono text-2xs text-fg-faint selectable @min-[200px]/action:inline">
                  {action.id}
                </span>
              </Tooltip>
            </div>
          </div>
        </div>
        <div role="cell" aria-label="Keyboard and mouse" className="min-w-0 pt-0">
          <BindingCell action={action} device="keyboard" layout={layout} conflicts={conflictByIndex} highlight={highlight} />
        </div>
        <div role="cell" aria-label="Controller" className="min-w-0">
          <BindingCell action={action} device="controller" layout={layout} conflicts={conflictByIndex} highlight={highlight} />
        </div>
        <div role="cell" className="flex justify-end pr-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`More for ${name}`}
                className={cn(
                  'flex size-6 items-center justify-center rounded-md text-fg-subtle transition-colors duration-100',
                  'hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
                  'opacity-0 group-hover/row:opacity-100 group-data-[selected]/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100',
                )}
              >
                <Ellipsis size={14} strokeWidth={ICON_STROKE} aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuLabel>
                Code name <span className="ml-1.5 font-mono text-fg-muted selectable">{action.id}</span>
              </DropdownMenuLabel>
              <DropdownMenuItem
                icon={Copy}
                onSelect={() =>
                  void navigator.clipboard.writeText(action.id).then(
                    () => toast(`Copied “${action.id}”`, { id: 'controls-copy-id' }),
                    () => toast.error('Could not copy the code name'),
                  )
                }
              >
                Copy code name
              </DropdownMenuItem>
              <DropdownMenuItem icon={Tag} onSelect={() => onChangeId(action.id)}>
                Change code name…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={Pencil} onSelect={() => useControlsUi.getState().setEditName(action.id)}>
                Rename
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={ArrowUp} shortcut="Alt+Up" disabled={index === 0} onSelect={() => move(-1)}>
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem icon={ArrowDown} shortcut="Alt+Down" disabled={index === count - 1} onSelect={() => move(1)}>
                Move down
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={Trash} danger onSelect={remove}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {notes.length ? (
        <ul className="flex flex-col gap-1 pb-2 pl-[42px] pr-4">
          {notes.map((note, i) => (
            <li key={note.key} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-subtle">
              <TriangleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0 text-warning/80" />
              <span className="min-w-0">{note.text}</span>
              {note.fixes.map((fix) => (
                <button
                  key={fix.label}
                  type="button"
                  onClick={fix.run}
                  className="rounded-sm px-1 text-accent-hover transition-colors duration-100 hover:bg-accent-soft hover:text-fg"
                >
                  {fix.label}
                </button>
              ))}
              {i === notes.length - 1 ? <span className="text-fg-faint">Fine if both should happen.</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
})
