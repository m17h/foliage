/** `other_conversations`: what the user's other conversations in this project are doing, and a line for them (conversations.ts). */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { Conversations } from './conversations'

export function conversationTool(conversations: Conversations, id: string) {
  return tool(
    'other_conversations',
    'The user may run several conversations in this project at once. Shows what each other one was asked, its plan and step, the files and objects it changed and what it last said. Look before work that touches shared things (the player, the main scene, controls, shared code). plan: one line telling them what you take on.',
    { plan: z.string().max(300).optional().describe('What you are about to change: files, objects, systems') },
    async ({ plan }) => {
      if (plan) conversations.setPlan(id, plan)
      const others = conversations.describe(id)
      const text = others.length ? JSON.stringify(others) : 'No other conversation has worked in this project since it was opened.'
      return { content: [{ type: 'text' as const, text: plan ? `The other conversations see your plan.\n${text}` : text }] }
    },
    { annotations: { openWorldHint: false } },
  )
}
