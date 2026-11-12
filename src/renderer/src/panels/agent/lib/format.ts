import type { AgentUsage } from '@shared/agent'

export function formatTokens(count: number): string {
  if (count < 1000) return String(count)
  if (count < 10_000) return `${(count / 1000).toFixed(1)}k`
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`
  return `${(count / 1_000_000).toFixed(1)}M`
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${Math.max(seconds, 1)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

export function formatCost(usd: number): string {
  if (usd < 0.01) return '<$0.01'
  return `$${usd.toFixed(2)}`
}

/** "4.2k tokens · $0.04 · 18s" for the last turn. */
export function usageSummary(usage: AgentUsage): string[] {
  const parts = [`${formatTokens(usage.inputTokens + usage.outputTokens)} tokens`]
  if (usage.costUsd !== null && usage.costUsd > 0) parts.push(formatCost(usage.costUsd))
  if (usage.durationMs > 0) parts.push(formatDuration(usage.durationMs))
  return parts
}

/** "claude-sonnet-4-5-20250929" → "Sonnet 4.5". Unknown ids are returned unchanged. */
export function prettyModel(id: string): string {
  const match = /^(?:claude-)?(opus|sonnet|haiku|fable)-(\d+)(?:[-.](\d{1,2}))?(?:-\d{6,})?(?:\[.*\])?$/i.exec(id.trim())
  if (!match) return id
  const family = match[1]!.charAt(0).toUpperCase() + match[1]!.slice(1).toLowerCase()
  return match[3] ? `${family} ${match[2]}.${match[3]}` : `${family} ${match[2]}`
}
