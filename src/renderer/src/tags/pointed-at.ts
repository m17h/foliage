/** Things the AI points at in its reply: `[Crate 3](object:crate-3)` and `[hero.png](file:art/hero.png)` show as tags (main/agent/mapping.ts tells it so). */
import type { AgentTag } from '@shared/agent-tags'
import { sceneStore } from '@/store/scene'

const LINK = /^(object|file):(.+)$/

export const isPointer = (href: string): boolean => LINK.test(href)

export function pointedAt(href: string | undefined, label: string): AgentTag | null {
  const m = LINK.exec(href ?? '')
  if (!m) return null
  let id = m[2]!
  try { id = decodeURIComponent(id) } catch { /* as written */ }
  if (m[1] === 'object') return { id: href!, label: label || id, kind: 'object', ref: { id, scene: sceneStore.getState().path }, facts: {} }
  const path = id.replace(/^\/+/, '')
  return { id: href!, label: label || path, kind: 'asset', ref: { path }, facts: { file: path } }
}
