import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { ReplyEnd } from '@/store/agent'
import { formatCost, formatDuration, formatTokens, prettyModel } from './lib/format'

export function ReplyMetrics({ item }: { item: ReplyEnd }) {
  const [open, setOpen] = useState(false)
  if (!item.metrics) return null
  const { elapsed, usage, calls, failures, model, retried } = item.metrics
  const provider = item.provider === 'codex' ? 'Codex' : 'Claude'
  const summary = [
    provider, elapsed > 0 && formatDuration(elapsed), calls + (calls === 1 ? ' tool call' : ' tool calls'),
    usage && formatTokens(usage.inputTokens + usage.outputTokens) + ' tokens',
  ].filter(Boolean).join(' · ')
  return <div className="mt-1 text-2xs text-fg-muted tabular">
    <button type="button" aria-expanded={open} data-testid="reply-metrics" onClick={() => setOpen(!open)}
      className="flex min-h-6 items-center gap-1 rounded-sm text-left hover:text-fg focus-visible:outline-accent">
      <ChevronRight size={12} aria-hidden className={open ? 'rotate-90' : ''} />{summary}
    </button>
    {open && <div className="selectable mt-1 space-y-1 rounded-md border border-line bg-panel p-2">
      {typeof model === 'string' && <p className="break-all">{prettyModel(model)}</p>}
      <p>{failures} failed calls · {retried} repeats of a failed tool</p>
      {usage ? <>
        <p>{usage.inputTokens.toLocaleString()} input tokens · {usage.outputTokens.toLocaleString()} output tokens</p>
        {usage.turns !== undefined && <p>{usage.turns} model {usage.turns === 1 ? 'request' : 'requests'}</p>}
        <p>{usage.costUsd == null ? 'No cost reported.' : 'Provider estimate ' + (usage.costUsd ? formatCost(usage.costUsd) : '$0.00') + '. Subscription billing may differ.'}</p>
      </> : <p>No usage figures reported for this reply.</p>}
    </div>}
  </div>
}
