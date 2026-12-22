/** `other_conversations`: what the user's other conversations in this project are doing, a line for them, or a message into one's work (conversations.ts). */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { Conversations } from './conversations'

/** `relay` hands a message to a conversation's reply in progress; false when that reply is over. */
export function conversationTool(conversations: Conversations, id: string, relay: (to: string, message: string) => boolean = () => false) {
  return tool(
    'other_conversations',
    'The user may run several conversations in this project at once. Shows what each other one was asked, its plan and step, the files and objects it changed and what it last said. Look before work that touches shared things (the player, the main scene, controls, shared code). plan: one line telling them what you take on. to + message: hand something to one that is working, when it already does what you were asked (it started first, so it keeps it): pass on what your request adds instead of doing it twice.',
    {
      plan: z.string().max(2000).optional().describe('What you are about to change: files, objects, systems'),
      to: z.string().max(1000).optional().describe('Name of the conversation the message is for'),
      message: z.string().max(20_000).optional(),
    },
    async ({ plan, to, message }) => {
      const said: string[] = []
      if (plan) {
        conversations.setPlan(id, plan)
        said.push('The other conversations see your plan.')
      }
      if (to || message) {
        const target = to ? conversations.find(id, to) : null
        if (!to || !message) return { isError: true, content: [{ type: 'text' as const, text: 'Give both: to (the conversation) and message.' }] }
        if (!target) said.push(`Not sent: there is no conversation called "${to}".`)
        else if (!target.working || !relay(target.id, message)) said.push(`Not sent: "${target.title}" is already done. Look at what it made and do the rest yourself.`)
        else said.push(`Sent: "${target.title}" reads it at its next step and takes it on. Don't do that part yourself; tell the user it is done there.`)
      }
      const others = conversations.describe(id)
      const list = others.length ? JSON.stringify(others) : 'No other conversation has worked in this project since it was opened.'
      return { content: [{ type: 'text' as const, text: [...said, list].join('\n') }] }
    },
    { annotations: { openWorldHint: false } },
  )
}
