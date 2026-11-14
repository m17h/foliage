/**
 * Sound commands, merged into the central command table (shell/commands.ts)
 * so Find (Mod+K) has them: mute the editor and Play, and turn a silent
 * scene's sound on. Adding a sound is in the Add menus (and so in Find).
 */
import type { Command } from '@/shell/commands'
import { sceneStore } from '@/store/scene'
import { useSoundSettings } from './preview'
import { turnSceneSoundOn } from './actions'

type SoundCommand = Command & { keywords?: string }

export const SOUND_COMMANDS = {
  'sound.mute': {
    label: 'Mute sound',
    category: 'View',
    keywords: 'silence quiet audio volume speaker unmute sound on off',
    run: () => useSoundSettings.getState().toggle(),
  },
  'sound.sceneOn': {
    label: 'Turn on scene sound',
    category: 'Edit',
    editor: true,
    keywords: 'ambience music audio footsteps automatic sounds enable',
    enabled: () => {
      const doc = sceneStore.getState().doc
      return !!doc && !(doc.environment as { sound?: unknown }).sound
    },
    run: () => turnSceneSoundOn(),
  },
} satisfies Record<string, SoundCommand>
