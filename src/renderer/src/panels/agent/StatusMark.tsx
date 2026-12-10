/** The small mark in front of a conversation's name: working (turning ring), needs the user, finished, waiting, or nothing. */
import { cn } from '@/lib/cn'
import { STATUS_WORDS } from './lib/status'
import type { ThreadStatus } from './lib/status'

export function StatusMark({ status, className }: { status: ThreadStatus; className?: string }) {
  if (status === 'idle') return null
  return (
    <span className={cn('flex size-3 shrink-0 items-center justify-center', className)} role="img" aria-label={STATUS_WORDS[status]}>
      {status === 'working' ? (
        <span className="agent-ring" />
      ) : (
        <span
          className={cn(
            'agent-pop-in size-1.5 rounded-full',
            (status === 'approval' || status === 'question') && 'agent-attention bg-warning',
            status === 'paused' && 'bg-fg-subtle',
            status === 'unread' && 'bg-success',
          )}
        />
      )}
    </span>
  )
}
