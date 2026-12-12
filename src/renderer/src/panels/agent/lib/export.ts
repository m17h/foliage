import type { AgentThread } from '@/store/agent'

/** Plain markdown rendering of a conversation, for "Copy conversation". */
export function threadToMarkdown(thread: AgentThread): string {
  const parts: string[] = [`# ${thread.title}`]
  for (const item of thread.items) {
    switch (item.kind) {
      case 'user':
        parts.push(`**You**\n\n${item.text}`)
        break
      case 'text':
        parts.push(`**${item.provider === 'codex' ? 'Codex' : 'Claude'}**\n\n${item.text}`)
        break
      case 'tool':
        parts.push(`- ${item.title}${item.status === 'error' ? ' (failed)' : ''}`)
        break
      case 'notice':
        parts.push(`> ${item.text}`)
        break
      case 'thinking':
        break
    }
  }
  return parts.join('\n\n') + '\n'
}
