/**
 * Under a reply that changed project files: "Undo Claude's changes". It first
 * says what will happen, then puts the files Claude changed in that reply back
 * as they were before it, whole. Files the user changed too are offered, not
 * taken (conflicts); files only the user changed stay. The confirmation holds
 * for the files as previewed: if any changed since, nothing is written and
 * the new plan is shown to review again. An undone reply offers to bring
 * Claude's changes back the same way. Not while Claude is working: files
 * would change under it.
 */
import { lazy, Suspense, useState } from 'react'
import { ChevronRight, FileDiff, Redo2, RotateCw, TriangleAlert, Undo2 } from 'lucide-react'
import type { AgentRestorePlan } from '@shared/agent'
import { Button, Checkbox, Icon, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAgentStore } from '@/store/agent'
import type { ReplyEnd } from '@/store/agent'
import { conflictReason, isEmptyPlan, restoreRows, restoreSummary, WHOLE_FILES_NOTE, withChosen } from './lib/restore'

const ReplyReviewDialog = lazy(() => import('./ReplyReviewDialog'))

type Phase =
  | { step: 'idle' }
  | { step: 'checking' }
  | { step: 'confirm'; plan: AgentRestorePlan; stale: boolean }
  | { step: 'restoring'; plan: AgentRestorePlan; stale: boolean }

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
  const busy = useAgentStore((s) => s.threads.some((t) => t.running || t.finishing))
  const [phase, setPhase] = useState<Phase>({ step: 'idle' })
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [showFiles, setShowFiles] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const author = item.provider === 'codex' ? 'Codex' : 'Claude'
  const mode = item.redo ? 'redo' : 'undo'

  // Saving after the reply failed: no undo point yet; say why and offer to try again.
  if (item.blocked && !item.redo) {
    const retry = async () => {
      setRetrying(true)
      try { await useAgentStore.getState().finishReply(threadId, item.turnId) } finally { setRetrying(false) }
    }
    return (
      <div role="alert" className="flex gap-2 rounded-md bg-warning-soft px-2.5 py-2 text-sm">
        <Icon icon={TriangleAlert} size={14} className="mt-px shrink-0 text-warning" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="text-fg">{item.blocked}</p>
          <Button size="sm" icon={RotateCw} loading={retrying} onClick={() => void retry()} className="w-fit">
            Try again
          </Button>
        </div>
      </div>
    )
  }

  // Nothing to offer until the reply is known to have changed files (or that could not be found out).
  if (!item.redo && (item.changed === null || item.changed === 0)) return null

  const check = async () => {
    setError(null)
    setFailed([])
    setShowFiles(false)
    setChosen(new Set())
    setPhase({ step: 'checking' })
    const result = await useAgentStore.getState().planReplyRestore(threadId, item.id)
    if (result.ok) setPhase({ step: 'confirm', plan: result.value, stale: false })
    else {
      setError(result.error)
      setPhase({ step: 'idle' })
    }
  }
  const apply = async (plan: AgentRestorePlan) => {
    setPhase({ step: 'restoring', plan, stale: false })
    const include = plan.conflicts.filter((c) => c.change && chosen.has(c.path)).map((c) => c.path)
    const result = await useAgentStore.getState().restoreReply(threadId, item.id, { plan, include })
    if (result.ok && 'stale' in result.value) {
      // The files moved on since the preview: nothing was written; review the new plan.
      setPhase({ step: 'confirm', plan: result.value.stale, stale: true })
      return
    }
    setPhase({ step: 'idle' })
    if (!result.ok) setError(result.error)
    else if ('failed' in result.value) setFailed(result.value.failed)
  }

  const waitHint = busy ? `Wait for active replies to finish or press Stop first` : undefined

  if (phase.step === 'confirm' || phase.step === 'restoring') {
    const { plan } = phase
    const effective = withChosen(plan, chosen)
    const empty = isEmptyPlan(effective)
    const offered = plan.conflicts.filter((c) => c.change)
    const rows = restoreRows(effective, mode)
    const toggle = (path: string, on: boolean) => {
      const next = new Set(chosen)
      if (on) next.add(path)
      else next.delete(path)
      setChosen(next)
    }
    return (
      <section
        aria-label={mode === 'undo' ? `Undo ${author}’s changes` : `Bring ${author}’s changes back`}
        className="agent-rise-in rounded-lg border border-line-strong bg-raised p-3"
      >
        <header className="mb-1.5 flex items-center gap-2">
          <Icon icon={mode === 'undo' ? Undo2 : Redo2} size={14} className="shrink-0 text-fg-muted" />
          <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-fg">
            {mode === 'undo' ? `Undo ${author}’s changes from this reply?` : `Bring ${author}’s changes back?`}
          </h3>
        </header>
        {phase.stale ? (
          <p role="alert" className="mb-1.5 text-sm font-medium text-warning">
            Changed since you looked — review again. Nothing was changed yet.
          </p>
        ) : null}
        {empty && !offered.length ? (
          <p className="text-sm text-fg-muted">
            {mode === 'undo'
              ? `Nothing to undo: the files ${author} changed are already as they were before this reply.`
              : `Nothing to bring back: the files already have ${author}’s changes.`}
          </p>
        ) : (
          <>
            {empty ? (
              <p className="text-sm text-fg-muted">None of the files only {author} changed need to go back. Choose below which others should.</p>
            ) : (
              <p className="text-sm text-fg">{restoreSummary(effective, mode, author)}</p>
            )}
            {mode === 'undo' && !empty ? <p className="mt-0.5 text-xs text-fg-muted">{WHOLE_FILES_NOTE}</p> : null}
            {rows.length ? (
              <button
                type="button"
                aria-expanded={showFiles}
                onClick={() => setShowFiles(!showFiles)}
                className="mt-1.5 inline-flex w-fit items-center gap-1 rounded-sm text-xs text-accent-hover transition-colors duration-100 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Icon icon={ChevronRight} size={12} className={cn('transition-transform duration-100', showFiles && 'rotate-90')} />
                {showFiles ? 'Hide files' : `Show ${rows.length === 1 ? 'the file' : `the ${rows.length} files`}`}
              </button>
            ) : null}
            {showFiles && rows.length ? (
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
        {offered.length ? (
          <div role="group" aria-label="Files others changed too" className="mt-2.5 flex flex-col gap-1.5 rounded-md bg-warning-soft px-2.5 py-2 text-sm">
            <p className="text-fg">
              {offered.length === 1 ? 'This file was' : 'These files were'} not only changed by this reply. {mode === 'undo' ? 'Undo' : 'Change'} {offered.length === 1 ? 'it' : 'them'} too?
            </p>
            {offered.map((c) => (
              <div key={c.path} className="flex min-w-0 flex-col gap-0.5">
                <Checkbox
                  checked={chosen.has(c.path)}
                  disabled={phase.step === 'restoring'}
                  onCheckedChange={(on) => toggle(c.path, on)}
                  label={<span className="truncate font-mono text-xs" title={c.path}>{c.path}</span>}
                />
                <span className="pl-5 text-xs text-fg-muted">{conflictReason(c.reason, mode, author)}</span>
              </div>
            ))}
          </div>
        ) : null}
        {effective.laterEdits.length ? (
          <div role="note" className="mt-2.5 flex gap-2 rounded-md bg-warning-soft px-2.5 py-2 text-sm">
            <Icon icon={TriangleAlert} size={14} className="mt-px shrink-0 text-warning" />
            <div className="min-w-0 flex-1">
              <p className="text-fg">
                {mode === 'undo'
                  ? `${effective.laterEdits.length === 1 ? 'This file was' : 'These files were'} changed again after this reply. Those later changes will be undone too:`
                  : `${effective.laterEdits.length === 1 ? 'This file was' : 'These files were'} changed after the undo. Those changes will be replaced:`}
              </p>
              <FileList paths={effective.laterEdits} className="mt-1 text-fg-muted" />
            </div>
          </div>
        ) : null}
        {mode === 'undo' && plan.kept.length ? (
          <div className="mt-2.5 text-xs text-fg-muted">
            <p>{plan.kept.length === 1 ? 'You or another conversation changed this file during the reply; it stays as it is:' : 'You or another conversation changed these files during the reply; they stay as they are:'}</p>
            <FileList paths={plan.kept} className="mt-1 text-fg-subtle" />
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
          {empty && !offered.length ? (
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
                  disabled={busy || empty}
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
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {item.redo ? (
          <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{author}’s changes from this reply were undone.</span>
        ) : item.after ? (
          <Tooltip content={waitHint ?? `Compare ${item.changed} changed file${item.changed === 1 ? '' : 's'} with your game now`}>
            <Button data-testid="reply-review-open" variant="ghost" size="sm" icon={FileDiff} className="-ml-1.5 text-fg-muted"
              disabled={busy || phase.step === 'checking'} onClick={() => setReviewing(true)}>
              Review changes
            </Button>
          </Tooltip>
        ) : null}
        <Tooltip content={waitHint ?? (mode === 'undo' ? `Put the files ${author} changed in this reply back as they were before it (whole files)` : `Redo ${author}’s changes from this reply`)}>
          <Button
            variant="ghost"
            size="sm"
            icon={mode === 'undo' ? Undo2 : Redo2}
            loading={phase.step === 'checking'}
            disabled={busy}
            onClick={() => void check()}
            className={cn('w-fit text-fg-subtle', !item.redo && !item.after && '-ml-1.5')}
          >
            {mode === 'undo' ? `Undo ${author}’s changes` : 'Bring them back'}
          </Button>
        </Tooltip>
        {reviewing && !item.redo && item.after ? (
          <Suspense fallback={null}>
            <ReplyReviewDialog threadId={threadId} itemId={item.id} author={author} busy={busy} close={() => setReviewing(false)} />
          </Suspense>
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
