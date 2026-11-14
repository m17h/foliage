/**
 * What the agent learns with every message about the editor beyond the
 * selection: the screen in front, whether the game plays, the user's latest
 * undo steps (what they just did) and console errors. Only what differs from
 * the usual (world, stopped, nothing) is sent, so it costs little.
 */
import type { AgentEditorContext } from '@shared/agent'
import { shellStore } from '@/shell/shell-store'
import { playStore } from './play'
import { sceneStore } from './scene'

export function editorStateContext(): Pick<AgentEditorContext, 'screen' | 'play' | 'recent' | 'consoleErrors'> {
  const screen = shellStore.getState().screen
  const play = playStore.getState()
  // The agent's own steps are labelled "Agent: ..."; it knows those.
  const recent = sceneStore.getState().past.map((entry) => entry.label).filter((label) => !label.startsWith('Agent:')).slice(-5)
  return {
    ...(screen !== 'world' ? { screen } : {}),
    ...(play.status !== 'stopped' ? { play: play.status } : {}),
    ...(recent.length ? { recent } : {}),
    ...(play.errorCount > 0 ? { consoleErrors: play.errorCount } : {}),
  }
}
