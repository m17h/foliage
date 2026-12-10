/** What a conversation is up to, in one word and one line, for its tab and its row in the list. */
import { useEffect, useState } from 'react'
import { needsApproval } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { previewOf } from '@/store/agent-persist'
import { formatDuration } from './format'

export type ThreadStatus = 'approval' | 'question' | 'working' | 'paused' | 'unread' | 'idle'

export function threadStatus(thread: AgentThread): ThreadStatus {
  if (needsApproval(thread)) return 'approval'
  if (thread.running) return 'working'
  if (thread.question) return 'question'
  if (thread.queueHeld && thread.queue.length) return 'paused'
  return thread.unread ? 'unread' : 'idle'
}

export const STATUS_WORDS: Record<ThreadStatus, string> = {
  approval: 'Needs your OK',
  question: 'Asks you',
  working: 'Working',
  paused: 'Messages waiting',
  unread: 'Finished',
  idle: '',
}

/** The step it is on, while it works. */
export function currentStep(thread: AgentThread): string | null {
  if (!thread.running) return null
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!
    if (item.kind === 'user') return 'Getting started'
    if (item.kind === 'tool') return item.title
    if (item.kind === 'thinking') return 'Thinking'
    if (item.kind === 'text' && item.text.trim()) return 'Writing'
  }
  return 'Getting started'
}

export function threadLine(thread: AgentThread): string {
  return currentStep(thread) ?? (thread.loaded ? previewOf(thread.items) : thread.preview)
}

/** "1m 12s" since `startedAt`, ticking; null when not running (or in the first seconds). */
export function useElapsed(startedAt: number | null): string | null {
  const [, tick] = useState(0)
  useEffect(() => {
    if (startedAt === null) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  if (startedAt === null) return null
  const ms = Date.now() - startedAt
  return ms < 3000 ? null : formatDuration(ms)
}
