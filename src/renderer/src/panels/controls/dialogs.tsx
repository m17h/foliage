/** Dialogs of the Controls screen: add an action, change an action's code name. */
import { useEffect, useId, useState } from 'react'
import type { ActionKind } from '@shared/controls'
import { Button, Dialog, DialogContent, ICON_STROKE, Input, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { controlsStore } from '@/store/controls'
import { KIND_ICONS } from './ActionRow'
import { KIND_INFO, actionIdProblem, addAction, deriveActionId, renameActionId } from './model'

const KINDS: ActionKind[] = ['button', 'direction', 'amount']

export function AddActionDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded: (id: string, kind: ActionKind) => void
}) {
  const [label, setLabel] = useState('')
  const [kind, setKind] = useState<ActionKind>('button')
  const [description, setDescription] = useState('')
  const nameId = useId()
  const descriptionId = useId()
  useEffect(() => {
    if (open) {
      setLabel('')
      setKind('button')
      setDescription('')
    }
  }, [open])

  const doc = controlsStore.getState().doc
  const trimmed = label.trim()
  const id = deriveActionId(trimmed || 'New action', doc.actions.map((a) => a.id))
  const tooMany = doc.actions.length >= 200

  const submit = () => {
    if (!trimmed || tooMany) return
    const current = controlsStore.getState().doc
    const result = addAction(current, { label: trimmed, kind, description })
    controlsStore.getState().setDoc(result.doc, `Add ${trimmed}`)
    onOpenChange(false)
    onAdded(result.id, kind)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Add an action"
        description="Something the player can do. Your game's code asks for it by name; you choose the keys and buttons."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!trimmed || tooMany} onClick={submit}>
              Add action
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={nameId} className="text-sm font-medium text-fg">
              Name
            </label>
            <Input
              id={nameId}
              size="md"
              autoFocus
              maxLength={60}
              placeholder="Dash, Open map, Throttle…"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
            <p className="text-xs text-fg-subtle">
              Code name: <span className="font-mono text-fg-muted selectable">{id}</span>
            </p>
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-fg">What kind of input is it?</legend>
            <div role="radiogroup" aria-label="Kind" className="grid grid-cols-3 gap-2">
              {KINDS.map((value) => {
                const Icon = KIND_ICONS[value]
                const info = KIND_INFO[value]
                const checked = kind === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    onClick={() => setKind(value)}
                    onKeyDown={(event) => {
                      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
                      if (!step) return
                      event.preventDefault()
                      const next = KINDS[(KINDS.indexOf(value) + step + KINDS.length) % KINDS.length]!
                      setKind(next)
                      ;(event.currentTarget.parentElement?.querySelector(`[data-kind="${next}"]`) as HTMLElement | null)?.focus()
                    }}
                    data-kind={value}
                    tabIndex={checked ? 0 : -1}
                    className={cn(
                      'flex flex-col items-start gap-1.5 rounded-lg border p-2.5 text-left transition-colors duration-100',
                      checked ? 'border-accent bg-accent-soft' : 'border-line bg-raised hover:border-line-strong',
                    )}
                  >
                    <span className={cn('flex items-center gap-1.5 text-sm font-medium', checked ? 'text-fg' : 'text-fg-muted')}>
                      <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={checked ? 'text-accent' : 'text-fg-subtle'} />
                      {info.label}
                    </span>
                    <span className="text-xs text-fg-subtle">{info.summary}</span>
                    <span className="text-2xs text-fg-faint">{info.examples}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={descriptionId} className="text-sm font-medium text-fg">
              Description <span className="font-normal text-fg-subtle">(optional)</span>
            </label>
            <Input
              id={descriptionId}
              size="md"
              maxLength={200}
              placeholder="One sentence about what it does in the game"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {tooMany ? <p className="text-xs text-danger">A project can have up to 200 actions.</p> : null}
          <button type="submit" hidden />
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ChangeIdDialog({ actionId, onOpenChange }: { actionId: string | null; onOpenChange: (open: boolean) => void }) {
  const [draft, setDraft] = useState('')
  const inputId = useId()
  useEffect(() => {
    if (actionId) setDraft(actionId)
  }, [actionId])
  const doc = controlsStore.getState().doc
  const action = actionId ? doc.actions.find((a) => a.id === actionId) : undefined
  const next = draft.trim()
  const problem = actionId && next !== actionId ? actionIdProblem(next, doc, actionId) : null
  const unchanged = next === actionId

  const submit = () => {
    if (!actionId || !action || problem || unchanged) return
    const name = action.label || actionId
    controlsStore.getState().setDoc(renameActionId(controlsStore.getState().doc, actionId, next), `Change code name of ${name}`)
    onOpenChange(false)
    toast.info(`“${name}” is now “${next}” in code`, {
      id: 'controls-rename-id',
      description: 'Game code and behavior settings that still use the old name will not find it until they are updated.',
      duration: 10000,
      action: {
        label: 'Ask AI to update',
        onClick: () =>
          draftAgentRequest(
            `I renamed the input action "${actionId}" to "${next}" in controls.json. Update the game code and any behavior settings that use "${actionId}" so they use "${next}".`,
          ),
      },
    })
  }

  return (
    <Dialog open={actionId !== null} onOpenChange={onOpenChange}>
      <DialogContent
        title="Change code name"
        description={
          action ? (
            <>
              Game code asks for <span className="font-medium text-fg">{action.label || actionId}</span> as{' '}
              <span className="font-mono text-fg selectable">{actionId}</span>.
            </>
          ) : null
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!!problem || unchanged} onClick={submit}>
              Change
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={inputId} className="text-sm font-medium text-fg">
              New code name
            </label>
            <Input
              id={inputId}
              size="md"
              mono
              autoFocus
              maxLength={40}
              invalid={!!problem}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
            />
            {problem ? <p className="text-xs text-danger">{problem}</p> : null}
          </div>
          <p className="rounded-md border border-[color-mix(in_srgb,var(--color-warning)_35%,var(--color-line))] bg-warning-soft px-2.5 py-2 text-xs text-fg-muted">
            Code that still asks for “{actionId}” stops working until it is updated. Renaming the action itself (its name in this list) is
            always safe.
          </p>
          <button type="submit" hidden />
        </form>
      </DialogContent>
    </Dialog>
  )
}
