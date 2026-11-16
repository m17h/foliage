/**
 * Under a reply that changed project files: "Undo Claude's changes". It first
 * says what will happen (and which later edits to the same files go too), then
 * puts the files back as they were before the reply. An undone reply offers
 * to bring Claude's changes back the same way. Not while Claude is working:
 * files would change under it.
 */
import { useState } from 'react'
import { ChevronRight, Redo2, TriangleAlert, Undo2 } from 'lucide-react'
import type { AgentRestorePlan } from '@shared/agent'
import { Button, Icon, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAgentStore } from '@/store/agent'
import type { ReplyEnd } from '@/store/agent'
import { isEmptyPlan, restoreRows, restoreSummary } from './lib/restore'

type Phase =
  | { step: 'idle' }
  | { step: 'checking' }
  | { step: 'confirm'; plan: AgentRestorePlan }
  | { step: 'restoring'; plan: AgentRestorePlan }

function FileList({ paths, className }: { paths: string[]; className?: string }) {
  return (
    <ul className={cn('selectable flex max-h-40 flex-col gap-0.5 overflow-y-auto font-mono text-xs', className)}>
      {paths.map((path) => (
        <li key={path} className="truncate" title={path}>
          {path}
        </li>
      ))}
    </ul>
  )
}

export function ReplyUndo({ threadId, item }: { threadId: string; item: ReplyEnd }) {
  const busy = useAgentStore((s) => s.threads.some((t) => t.running))
  const [phase, setPhase] = useState<Phase>({ step: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [showFiles, setShowFiles] = useState(false)
  const mode = item.redo ? 'redo' : 'undo'

  // Nothing to offer until the reply is known to have changed files (or that could not be found out).
  if (!item.redo && (item.changed === null || item.changed === 0)) return null

  const check = async () => {
    setError(null)
    setFailed([])
    setShowFiles(false)
    setPhase({ step: 'checking' })
    const result = await useAgentStore.getState().planReplyRestore(threadId, item.id)
    if (result.ok) setPhase({ step: 'confirm', plan: result.value })
    else {
      setError(result.error)
      setPhase({ step: 'idle' })
    }
  }
  const apply = async (plan: AgentRestorePlan) => {
    setPhase({ step: 'restoring', plan })
    const result = await useAgentStore.getState().restoreReply(threadId, item.id)
    setPhase({ step: 'idle' })
    if (result.ok) setFailed(result.value.failed)
    else setError(result.error)
  }

  const waitHint = busy ? 'Wait for Claude to finish (or press Stop) first' : undefined

  if (phase.step === 'confirm' || phase.step === 'restoring') {
    const { plan } = phase
    const empty = isEmptyPlan(plan)
    const rows = restoreRows(plan, mode)
    return (
      <section
        aria-label={mode === 'undo' ? 'Undo Claude’s changes' : 'Bring Claude’s changes back'}
        className="agent-rise-in rounded-lg border border-line-strong bg-raised p-3"
      >
        <header className="mb-1.5 flex items-center gap-2">
          <Icon icon={mode === 'undo' ? Undo2 : Redo2} size={14} className="shrink-0 text-fg-muted" />
          <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-fg">
            {mode === 'undo' ? 'Undo Claude’s changes from this reply?' : 'Bring Claude’s changes back?'}
          </h3>
        </header>
        {empty ? (
          <p className="text-sm text-fg-muted">
            {mode === 'undo'
              ? 'Nothing to undo: the files Claude changed are already as they were before this reply.'
              : 'Nothing to bring back: the files already have Claude’s changes.'}
          </p>
        ) : (
          <>
            <p className="text-sm text-fg">{restoreSummary(plan, mode)}</p>
            <button
              type="button"
              aria-expanded={showFiles}
              onClick={() => setShowFiles(!showFiles)}
              className="mt-1.5 inline-flex w-fit items-center gap-1 rounded-sm text-xs text-accent-hover transition-colors duration-100 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Icon icon={ChevronRight} size={12} className={cn('transition-transform duration-100', showFiles && 'rotate-90')} />
              {showFiles ? 'Hide files' : `Show ${rows.length === 1 ? 'the file' : `the ${rows.length} files`}`}
            </button>
            {showFiles ? (
              <ul className="selectable mt-1.5 flex max-h-40 flex-col gap-0.5 overflow-y-auto rounded-md border border-line px-2 py-1.5 text-xs">
                {rows.map((row) => (
                  <li key={row.path} className="flex min-w-0 items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-fg-muted" title={row.path}>
                      {row.path}
                    </span>
                    <span className="shrink-0 text-2xs text-fg-subtle">{row.change}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
        {plan.laterEdits.length ? (
          <div role="note" className="mt-2.5 flex gap-2 rounded-md bg-warning-soft px-2.5 py-2 text-sm">
            <Icon icon={TriangleAlert} size={14} className="mt-px shrink-0 text-warning" />
            <div className="min-w-0 flex-1">
              <p className="text-fg">
                {mode === 'undo'
                  ? `${plan.laterEdits.length === 1 ? 'This file was' : 'These files were'} changed again after this reply. Those later changes will be undone too:`
                  : `${plan.laterEdits.length === 1 ? 'This file was' : 'These files were'} changed after the undo. Those changes will be replaced:`}
              </p>
              <FileList paths={plan.laterEdits} className="mt-1 text-fg-muted" />
            </div>
          </div>
        ) : null}
        {plan.unavailable.length ? (
          <div className="mt-2.5 text-xs text-fg-muted">
            <p>
              {plan.unavailable.length === 1 ? 'This file stays as it is' : 'These files stay as they are'} (too large to keep a copy of, or something
              else is in the way):
            </p>
            <FileList paths={plan.unavailable} className="mt-1 text-fg-subtle" />
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {empty ? (
            <Button size="sm" onClick={() => setPhase({ step: 'idle' })}>
              Close
            </Button>
          ) : (
            <>
              <Tooltip content={waitHint}>
                <Button
                  variant="primary"
                  size="sm"
                  loading={phase.step === 'restoring'}
                  disabled={busy}
                  onClick={() => void apply(plan)}
                >
                  {mode === 'undo' ? 'Undo changes' : 'Bring them back'}
                </Button>
              </Tooltip>
              <Button variant="ghost" size="sm" disabled={phase.step === 'restoring'} onClick={() => setPhase({ step: 'idle' })}>
                Cancel
              </Button>
              <span className="ml-auto text-2xs text-fg-faint select-none">
                {mode === 'undo' ? 'You can bring them back afterwards.' : 'You can undo them again afterwards.'}
              </span>
            </>
          )}
        </div>
      </section>
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        {item.redo ? (
          <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">Claude’s changes from this reply were undone.</span>
        ) : null}
        <Tooltip content={waitHint ?? (mode === 'undo' ? 'Put the files Claude changed in this reply back as they were' : 'Redo Claude’s changes from this reply')}>
          <Button
            variant="ghost"
            size="sm"
            icon={mode === 'undo' ? Undo2 : Redo2}
            loading={phase.step === 'checking'}
            disabled={busy}
            onClick={() => void check()}
            className={cn('w-fit text-fg-subtle', !item.redo && '-ml-1.5')}
          >
            {mode === 'undo' ? 'Undo Claude’s changes' : 'Bring them back'}
          </Button>
        </Tooltip>
        {mode === 'undo' && item.changed && item.changed > 0 ? (
          <span className="text-2xs text-fg-faint select-none">
            {item.changed} file{item.changed === 1 ? '' : 's'} changed
          </span>
        ) : null}
      </div>
      {failed.length ? (
        <div role="alert" className="flex gap-2 rounded-md bg-danger-soft px-2.5 py-2 text-sm">
          <Icon icon={TriangleAlert} size={14} className="mt-px shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <p className="text-fg">{failed.length === 1 ? 'This file could not be changed and was left as it is:' : 'These files could not be changed and were left as they are:'}</p>
            <FileList paths={failed} className="mt-1 text-fg-muted" />
          </div>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
    </div>
  )
}
