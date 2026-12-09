/**
 * Pins in the workbench's settings: a pinned setting stays as it is when
 * Takes are made and when Claude changes the effect. A pin is the file's
 * `hand` record (shared/effects/takes.ts `setPinned`): settings changed by
 * hand are pinned by themselves, and pinning one marks it as set by hand.
 * Each row has a pin (shown while the row is hovered, always once pinned);
 * each group's header pins or unpins all of its settings. One undo step each.
 */
import { Pin } from 'lucide-react'
import type { Emitter } from '@shared/effects/format'
import type { EffectRaw, FieldTarget } from '@shared/effects/edit'
import { pinState, setPinned } from '@shared/effects/takes'
import { Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ParticleField } from '../particle-fields'
import { changeWorkbenchEffect } from './edit'

/** The field a setting row pins. */
export function pinTarget(field: ParticleField, emitter: Emitter): FieldTarget {
  return { emitter: field.scope === 'effect' ? null : emitter.name, path: field.path }
}

/** Pins or unpins fields of the workbench's effect (one undo step; a built-in becomes the project's own copy first). */
export function setWorkbenchPins(targets: readonly FieldTarget[], on: boolean, what: string): boolean {
  return changeWorkbenchEffect(`${on ? 'Pin' : 'Unpin'} ${what}`, (raw) => setPinned(raw, targets, on))
}

const words = (field: ParticleField, emitter: Emitter) => `${field.scope === 'emitter' ? `${emitter.name} ` : ''}${field.label.toLowerCase()}`

function PinButton({ state, label, tip, onToggle, className, testId }: { state: 'none' | 'some' | 'all'; label: string; tip: string; onToggle: () => void; className?: string; testId?: string }) {
  return (
    <Tooltip content={tip}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={state === 'all' ? true : state === 'some' ? 'mixed' : false}
        data-testid={testId}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-sm transition-opacity duration-100 hover:bg-hover focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
          state === 'all' ? 'text-accent' : state === 'some' ? 'text-accent/60' : 'text-fg-subtle hover:text-fg',
          className,
        )}
      >
        <Pin size={12} strokeWidth={2} aria-hidden className={state === 'all' ? 'fill-current' : undefined} />
      </button>
    </Tooltip>
  )
}

/** A setting row's pin (in the label column, after the label). */
export function RowPin({ raw, field, emitter }: { raw: EffectRaw | null; field: ParticleField; emitter: Emitter }) {
  return <TargetPin raw={raw} target={pinTarget(field, emitter)} name={field.label} what={words(field, emitter)} testId={`pin-${field.id}`} />
}

/** The pin of one field (a row, or a list such as the bursts). */
export function TargetPin({ raw, target, name, what, testId }: { raw: EffectRaw | null; target: FieldTarget; name: string; what: string; testId?: string }) {
  const state = raw ? pinState(raw, [target]) : 'none'
  const on = state !== 'none'
  const button = (
    <PinButton
      state={state}
      label={`${on ? 'Unpin' : 'Pin'} ${name}`}
      tip={on ? 'Pinned: takes and Claude leave it as it is (what you change is pinned). Click to unpin' : 'Pin: takes and Claude leave it as it is'}
      onToggle={() => setWorkbenchPins([target], !on, what)}
      className={on ? undefined : 'absolute right-0 bg-panel opacity-0 group-hover/row:opacity-100'}
      testId={testId}
    />
  )
  // Not pinned: it takes no room, showing over the end of the label while the row is hovered.
  return on ? button : <span className="relative -ml-1 flex w-0 items-center self-stretch">{button}</span>
}

/** A group's pin (in its header): all of its settings at once. */
export function GroupPin({ raw, title, fields, emitter, extra = [] }: { raw: EffectRaw | null; title: string; fields: readonly ParticleField[]; emitter: Emitter; extra?: readonly FieldTarget[] }) {
  const targets = [...fields.map((f) => pinTarget(f, emitter)), ...extra]
  if (!targets.length) return null
  const state = raw ? pinState(raw, targets) : 'none'
  const all = state === 'all'
  const what = `${fields[0]?.scope === 'emitter' ? `${emitter.name}: ` : ''}${title.toLowerCase()}`
  return (
    <PinButton
      state={state}
      label={`${all ? 'Unpin' : 'Pin'} all of ${title}`}
      tip={all ? `All of ${title} is pinned. Click to unpin it` : `Pin all of ${title}: takes and Claude leave these settings as they are`}
      onToggle={() => setWorkbenchPins(targets, !all, what)}
      className={state === 'none' ? 'opacity-0 group-hover/section:opacity-100' : undefined}
      testId={`pin-group-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`}
    />
  )
}
