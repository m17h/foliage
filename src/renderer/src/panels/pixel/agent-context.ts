/**
 * Context about the Pixel Studio attached to every message sent to the
 * agent while the studio is in front (like the open scene and selected Plan
 * cards): the document, frame, layer and what is selected. See
 * `store/agent.ts` and `AgentPixelContext` in `@shared/agent`.
 */
import type { AgentPixelContext } from '@shared/agent'
import { shellStore } from '@/shell/shell-store'
import { currentTarget } from './hooks'
import { pixelAgentContext } from './requests'
import { useStudio } from './studio-store'

export function pixelStudioContext(): AgentPixelContext | null {
  if (shellStore.getState().screen !== 'pixel') return null
  const path = useStudio.getState().target?.path
  if (!path) return null
  const target = currentTarget(path, { layer: true })
  return target ? pixelAgentContext(target) : null
}
