/**
 * Context about the Pixel Studio attached to every message sent to the
 * agent while the studio is in front (like the open scene and selected Plan
 * cards): the document, frame, layer and what is selected, plus what the
 * user approved or locked (Claude can't change those). See `store/agent.ts`
 * and `AgentPixelContext` in `@shared/agent`.
 */
import type { AgentPixelContext } from '@shared/agent'
import { approvedFrames, isUserLocked } from '@shared/pixel/protect'
import { shellStore } from '@/shell/shell-store'
import { file as pixelFile } from '@/store/pixel'
import { currentTarget } from './hooks'
import { pixelAgentContext } from './requests'
import { useStudio } from './studio-store'

export function pixelStudioContext(): AgentPixelContext | null {
  if (shellStore.getState().screen !== 'pixel') return null
  const path = useStudio.getState().target?.path
  if (!path) return null
  const target = currentTarget(path, { layer: true })
  if (!target) return null
  const context = pixelAgentContext(target)
  const doc = pixelFile(path)?.doc
  if (!doc) return context
  const approved = [...approvedFrames(doc).keys()].sort((a, b) => a - b)
  const locked = doc.layers.filter(isUserLocked).map((l) => l.name)
  return {
    ...context,
    ...(approved.length ? { approved: { animations: doc.animations.filter((a) => a.approved).map((a) => a.name).slice(0, 64), frames: approved.slice(0, 256) } } : {}),
    ...(locked.length ? { lockedByUser: locked.slice(0, 64) } : {}),
  }
}
