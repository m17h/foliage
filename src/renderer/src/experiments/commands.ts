/**
 * Experiment commands, merged into the central command table (shell/commands.ts): found with
 * Find (Mod+K); Mod+Alt+E goes between the game and the experiment beside it in the switch.
 */
import type { Command } from '@/shell/commands'
import { agentStore, selectActiveThread } from '@/store/agent'
import { experimentOfThread, useExperiments, viewExperiment } from '@/store/experiments'
import { moveConversation, openBringIn } from './actions'

type ExperimentCommand = Command & { keywords?: string }

/** The experiment the switch shows beside "My game": the one in view, else the newest. */
const featured = () => {
  const s = useExperiments.getState()
  return s.list.find((e) => e.id === s.viewing) ?? s.list.at(-1) ?? null
}

export const EXPERIMENT_COMMANDS = {
  'experiment.switch': {
    label: 'Switch between my game and the experiment',
    category: 'View',
    keys: ['Mod+Alt+E'],
    editor: true,
    keywords: 'experiment try separately copy compare version my game back and forth',
    enabled: () => featured() !== null && !useExperiments.getState().switching,
    run: () => {
      const e = featured()
      if (e) void viewExperiment(useExperiments.getState().viewing ? null : e.id)
    },
  },
  'experiment.bringIn': {
    label: 'Bring the experiment into my game…',
    category: 'Agent',
    editor: true,
    keywords: 'merge experiment parts keep apply copy',
    enabled: () => featured() !== null,
    run: () => {
      const e = featured()
      if (e) void openBringIn(e.id)
    },
  },
  'experiment.move': {
    label: 'Move this conversation to an experiment',
    category: 'Agent',
    editor: true,
    keywords: 'try separately experiment copy safe big change',
    enabled: () => {
      const thread = selectActiveThread(agentStore.getState())
      return !thread.running && !thread.finishing && !experimentOfThread(thread.id)
    },
    run: () => void moveConversation(selectActiveThread(agentStore.getState())),
  },
  'experiment.throwAway': {
    label: 'Throw the experiment away…',
    category: 'Agent',
    editor: true,
    keywords: 'delete discard remove experiment',
    enabled: () => featured() !== null,
    run: () => {
      const e = featured()
      if (e) useExperiments.setState({ discarding: e.id })
    },
  },
} satisfies Record<string, ExperimentCommand>
