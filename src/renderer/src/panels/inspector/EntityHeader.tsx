import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Checkbox, Input } from '@/components/ui'
import { cn } from '@/lib/cn'
import { sceneStore } from '@/store/scene'
import { setEnabled } from '../hierarchy/commands'
import { componentsVisual } from '../hierarchy/entity-kind'
import { useEntitySlice } from './edit'
import { Link2 } from 'lucide-react'

/** Draft-based text input: commits on Enter / blur, reverts on Escape. */
export function CommitInput({
  value,
  onCommit,
  className,
  'aria-label': ariaLabel,
  placeholder,
}: {
  value: string
  onCommit: (value: string) => void
  className?: string
  'aria-label': string
  placeholder?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft.trim() && draft !== value) onCommit(draft)
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Typing must never trigger the shell's global shortcuts (Delete, Ctrl+D...).
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      event.currentTarget.blur()
    }
  }
  return (
    <Input
      value={draft ?? value}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={className}
      data-ui-consume-escape={draft !== null ? '' : undefined}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  )
}

/**
 * Enabled toggle, name, and what the selection is in plain words ("Capsule
 * shape", "Sprite"). The id is one step away: Copy ID in the Objects panel's
 * right-click menu, or hover the type line.
 */
export function EntityHeader({ ids, kind }: { ids: readonly string[]; kind?: string | null }) {
  // Narrow slices: transform scrubs must not re-render the header.
  const names = useEntitySlice(ids, (e) => e.name)
  const enabled = useEntitySlice(ids, (e) => e.enabled)
  const components = useEntitySlice(ids, (e) => e.components)
  const primaryId = ids[ids.length - 1]
  const primaryEnabled = enabled[enabled.length - 1]
  const primaryComponents = components[components.length - 1]
  // A copy of a reusable object says so ("Copy of Crate", from world/ui/CopyMarks through the inspector).
  const copyKind = ids.length === 1 ? (kind ?? null) : null
  if (!primaryId || primaryEnabled === undefined || !primaryComponents) return null
  const name = names[names.length - 1] ?? ''
  const multi = ids.length > 1
  const enabledMixed = enabled.some((v) => v !== primaryEnabled)
  const visual = componentsVisual(primaryComponents)
  const Icon = copyKind ? Link2 : visual.icon

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-line px-3 pt-2.5 pb-2">
      <div className="flex items-center gap-2">
        <Checkbox
          checked={enabledMixed ? 'indeterminate' : primaryEnabled}
          aria-label={multi ? 'Enable selected objects' : 'Enabled'}
          title={primaryEnabled ? 'Enabled: shown and running. Click to turn off.' : 'Disabled: hidden and paused. Click to turn on.'}
          onCheckedChange={(next) => setEnabled(ids, enabledMixed ? true : next)}
        />
        {multi ? (
          <div className="flex h-6 min-w-0 flex-1 items-center px-0.5 text-sm font-medium text-fg">
            <span className="truncate">{ids.length} objects selected</span>
          </div>
        ) : (
          <CommitInput
            key={primaryId}
            value={name}
            aria-label="Name"
            className="flex-1"
            onCommit={(next) => sceneStore.getState().renameEntity(primaryId, next)}
          />
        )}
      </div>
      <div className="flex h-5 min-w-0 items-center gap-1.5 pl-5.5 text-xs text-fg-subtle">
        <Icon size={12} strokeWidth={1.75} aria-hidden className={cn('shrink-0', copyKind ? 'text-info' : visual.tone)} />
        {multi ? (
          <span className="truncate" title={names.join(', ')}>
            {summarize(components.map((c) => componentsVisual(c).label))}
          </span>
        ) : (
          <span className="truncate" title={`ID: ${primaryId}`}>
            {copyKind ?? visual.label}
          </span>
        )}
      </div>
    </div>
  )
}

/** "2 Box mesh, 1 Point light" style summary, most common first. */
function summarize(labels: string[]): string {
  const counts = new Map<string, number>()
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, n]) => `${n} ${label.charAt(0).toLowerCase()}${label.slice(1)}`)
    .join(', ')
}
