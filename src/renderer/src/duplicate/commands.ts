/**
 * The two commands beside plain Duplicate (`edit.duplicate`, shell/commands.ts),
 * merged into the central command table: menus, shortcuts, Find and Claude's
 * `editor_command` all run these.
 */
import type { Command } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { sceneStore } from '@/store/scene'
import { assetsStore } from '@/panels/assets/assets-store'
import { canDuplicateAsset, duplicateAsset } from './assets'
import { duplicateAsUnique } from './world'

type DuplicateCommand = Command & { keywords?: string; /** Where Find says it lives, when not its category's menu. */ where?: string }

const inWorld = () => shellStore.getState().screen === 'world'

export const DUPLICATE_COMMANDS = {
  // Also while the game is paused, like Duplicate.
  'edit.duplicateUnique': {
    label: 'Duplicate as unique',
    category: 'Edit',
    keys: ['Mod+Shift+D'],
    editor: true,
    keywords: 'separate independent own copy variant version new asset original make unique clone prefab different like this one',
    enabled: () => inWorld() && sceneStore.getState().selection.length > 0,
    run: () => void duplicateAsUnique(),
  },
  // Mod+D while Assets has the keyboard (panels/assets); here for Find and Claude.
  'assets.duplicate': {
    label: 'Duplicate the file selected in Assets',
    category: 'Edit',
    where: 'Assets, right click',
    keywords: 'copy asset picture sprite pixel art model effect sound scene level variant clone',
    enabled: () => inWorld() && canDuplicateAsset(assetsStore.getState().selected),
    run: () => {
      const { selected } = assetsStore.getState()
      if (selected) void duplicateAsset(selected)
    },
  },
} satisfies Record<string, DuplicateCommand>

/** What Claude can pass them (editor_command). */
export const DUPLICATE_ARGS = {
  'edit.duplicateUnique': '{ name? ("Ice bat": names the object, its original and its files), id? (default: the selection) }',
  'assets.duplicate': '{ path, name? } (default: the file selected in Assets)',
} as const
