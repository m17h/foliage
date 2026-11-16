/**
 * 2D kit commands, merged into the central command table (shell/commands.ts),
 * so Find (Mod+K) offers the kit and the sets.
 */
import type { Command } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { openKitPicker } from './KitPicker'
import { openSetDialog } from './SetDialog'

const in2d = () => shellStore.getState().screen === 'world' && playStore.getState().status === 'stopped' && sceneStore.getState().doc?.mode === '2d'

export const KIT2D_COMMANDS = {
  'kit2d.browse': {
    label: '2D kit…',
    category: 'Tools',
    editor: true,
    keywords: 'kit props trees houses buildings fences furniture chest door torch coin gem key heart potion sword knight villager slime bat skeleton goblin wolf spider platform spring flag ladder ready made art sprites',
    enabled: in2d,
    run: () => openKitPicker(),
  },
  'kit2d.dress': {
    label: 'Dress an area with a set…',
    category: 'Tools',
    editor: true,
    keywords: 'set village square forest edge farmyard dungeon room camp decorate fill area kit',
    enabled: in2d,
    run: () => openSetDialog(),
  },
} satisfies Record<string, Command & { keywords?: string }>
