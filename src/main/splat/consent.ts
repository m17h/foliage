/**
 * Asking before a world from a prompt spends the user's World Labs credits:
 * the AI's `make_splat` with `from: "prompt"` gets a consent card (also in
 * Full auto, unless the user turned "Ask before using credits" off), the same
 * rule as PixelLab's generating tools. Training from photos runs on this
 * computer and never asks.
 */
import type { AgentPermissionMode } from '../../shared/agent'
import type { AgentConnectionNotice } from '../../shared/connections'
import type { ConnectionOptionsState } from '../connections/adapter'
import type { ConnectionVerdict } from '../connections/agent-types'

export const MAKE_SPLAT_TOOL = 'mcp__engine__make_splat'

export const WORLDLABS_GUIDE = `## World Labs (optional, the user's own account)

The user connected World Labs: \`make_splat\` with \`from: "prompt"\` makes a whole
world (a walkable splat with its collider) from text, one picture, several
pictures with directions, or a panorama. Each world costs the user's World Labs
credits and takes about 5 minutes: say what you will make in one line first; the
user approves each one. Make one, look at it with \`view_splat\`, then set it up.`

export function promptNotice(input: unknown): AgentConnectionNotice {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const prompt = typeof p.prompt === 'string' ? p.prompt : null
  const images = Array.isArray(p.images) ? p.images.length : 0
  return {
    connection: 'worldlabs',
    service: 'World Labs',
    action: images ? `Make a world from ${images} picture${images === 1 ? '' : 's'}` : 'Make a world',
    subject: prompt ? prompt.slice(0, 200) : null,
    spends: true,
    changesLibrary: false,
    estimate: p.quality === 'best' ? 'one Marble Plus world (more credits)' : 'one Marble world',
  }
}

export function splatVerdict(name: string, input: unknown, mode: AgentPermissionMode, options: ConnectionOptionsState): ConnectionVerdict | null {
  if (name !== MAKE_SPLAT_TOOL) return null
  const from = input && typeof input === 'object' ? (input as Record<string, unknown>).from : undefined
  if (from !== 'prompt') return null
  const ask = mode === 'ask' || options.askBeforeSpending
  return ask ? { action: 'ask', notice: promptNotice(input), grantKey: 'worldlabs:generate' } : { action: 'allow' }
}
