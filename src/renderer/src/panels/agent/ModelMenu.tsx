/** Which model answers and how hard it thinks, in one menu: two choices people make together. */
import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { AGENT_EFFORTS } from '@shared/agent'
import type { AgentEffort, AgentProviderStatus } from '@shared/agent'
import { Icon, Popover, PopoverContent, PopoverTrigger, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ThreadSettings } from '@/store/agent'
import { agentStore } from '@/store/agent'
import { prettyModel } from './lib/format'

export const EFFORTS: Record<AgentEffort, { label: string; about: string }> = {
  low: { label: 'Low', about: 'Quick. Good for small changes and questions.' },
  medium: { label: 'Medium', about: 'Balanced, for everyday changes.' },
  high: { label: 'High', about: 'Thinks things through. Good for new features and art.' },
  xhigh: { label: 'Extra high', about: 'Thinks longer, for big or tricky work.' },
  max: { label: 'Max', about: 'Thinks as long as it needs. Slowest, and uses your plan fastest.' },
}

function ModelRow({ label, description, selected, onPick }: { label: string; description?: string | null; selected: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onPick}
      className="flex w-full min-w-0 items-start gap-2 rounded-sm px-2 py-1.5 text-left transition-colors duration-100 hover:bg-active"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-fg">{label}</span>
        {description ? <span className="line-clamp-2 text-xs text-fg-subtle">{description}</span> : null}
      </span>
      {selected ? <Icon icon={Check} size={14} className="mt-px shrink-0 text-fg" /> : null}
    </button>
  )
}

/** Reasoning as a row of rising bars: click one, or use the arrow keys. */
function EffortPicker({ value, levels, onChange }: { value: AgentEffort | null; levels: readonly AgentEffort[]; onChange: (value: AgentEffort | null) => void }) {
  const [hover, setHover] = useState<AgentEffort | null>(null)
  const shown = hover ?? value
  const reach = shown ? levels.indexOf(shown) : -1
  return (
    <div className="px-2 pt-1 pb-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-fg">Reasoning: <span className="font-medium">{shown ? EFFORTS[shown].label : 'Default'}</span></span>
        {value ? (
          <button type="button" onClick={() => onChange(null)} className="rounded-sm text-xs text-fg-subtle transition-colors hover:text-fg">Use default</button>
        ) : null}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Reasoning level"
        aria-valuemin={0}
        aria-valuemax={levels.length}
        aria-valuenow={value ? levels.indexOf(value) + 1 : 0}
        aria-valuetext={value ? EFFORTS[value].label : 'Default'}
        className="mt-1.5 flex h-8 items-end gap-1 rounded-sm"
        onPointerLeave={() => setHover(null)}
        onKeyDown={(event) => {
          const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
          if (!step) return
          event.preventDefault()
          const next = (value ? levels.indexOf(value) : -1) + step
          if (next < levels.length) onChange(next < 0 ? null : levels[next]!)
        }}
      >
        {levels.map((level, i) => (
          <button
            key={level}
            type="button"
            tabIndex={-1}
            aria-label={EFFORTS[level].label}
            onPointerEnter={() => setHover(level)}
            onClick={() => onChange(level)}
            className="flex h-full flex-1 items-end"
          >
            <span
              style={{ height: `${35 + (65 * i) / Math.max(1, levels.length - 1)}%` }}
              className={cn('w-full rounded-sm transition-colors duration-150', i <= reach ? (hover && hover !== value ? 'bg-accent/60' : 'bg-accent') : 'bg-line-strong')}
            />
          </button>
        ))}
      </div>
      <p className="mt-1.5 min-h-8 text-xs text-fg-subtle">{shown ? EFFORTS[shown].about : 'Uses the model’s default reasoning level.'}</p>
    </div>
  )
}

export function ModelMenu({ settings, provider }: { settings: ThreadSettings; provider: AgentProviderStatus | null }) {
  const { model, effort } = settings
  const store = agentStore.getState()
  const listed = provider?.models ?? []
  const models = listed.filter((m) => m.id !== 'default')
  const chosen = listed.find((m) => m.id === (model ?? 'default'))
  // Only offer reasoning levels that the installed Codex client lists.
  const levels = chosen?.efforts === null || (provider?.id === 'codex' && !chosen?.efforts)
    ? [] : AGENT_EFFORTS.filter((e) => !chosen?.efforts || chosen.efforts.includes(e))
  const modelLabel = model ? (chosen?.label ?? prettyModel(model)) : 'Default'
  const effortLabel = effort && levels.includes(effort) ? EFFORTS[effort].label : null
  return (
    <Popover>
      <Tooltip content="Model and reasoning">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Model and reasoning: ${modelLabel}${effortLabel ? `, ${effortLabel}` : ''}`}
            className="flex h-6 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs text-fg-subtle transition-colors duration-100 ease-out select-none hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg"
          >
            <span className="min-w-0 truncate">{modelLabel}{effortLabel ? <span className="text-fg-muted"> · {effortLabel}</span> : null}</span>
            <Icon icon={ChevronDown} size={12} className="shrink-0 opacity-70" />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent side="top" padded={false} onOpenAutoFocus={(event) => event.preventDefault()} className="flex max-h-(--radix-popover-content-available-height) w-68 max-w-[calc(100vw-16px)] flex-col p-1">
        {levels.length ? <EffortPicker value={effort && levels.includes(effort) ? effort : null} levels={levels} onChange={store.setEffort} /> : <p className="px-2 py-2 text-xs text-fg-subtle">This model uses its default reasoning.</p>}
        <div className="mx-1 border-t border-line-strong" />
        <div role="radiogroup" aria-label="Model" className="mt-1 flex min-h-0 flex-col overflow-y-auto">
          <ModelRow label="Default model" description={`As set in ${provider?.label ?? 'your provider'}.`} selected={!model} onPick={() => store.setModel(null)} />
          {models.map((m) => <ModelRow key={m.id} label={m.label} description={m.description} selected={m.id === model} onPick={() => store.setModel(m.id)} />)}
          {model && !models.some((m) => m.id === model) ? <ModelRow label={prettyModel(model)} selected onPick={() => undefined} /> : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
