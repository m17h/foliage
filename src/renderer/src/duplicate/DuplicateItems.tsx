/**
 * The Duplicate rows of every object menu (viewport, Objects panel, paused
 * game, Edit menu): the same words everywhere, each with a line saying what
 * happens when one of the two is changed later. An object that shares nothing
 * gets plain Duplicate alone, without a line: there is nothing to choose.
 */
import type { ComponentType, ReactNode } from 'react'
import { CopyPlus, Split } from 'lucide-react'
import { ContextMenuItem, DropdownMenuItem, type IconSource } from '@/components/ui'
import { canRun, getCommand, runCommand, shortcutOf } from '@/shell/commands'
import { sceneStore } from '@/store/scene'
import { sharesSomething } from './world'

interface ItemProps {
  icon?: IconSource
  shortcut?: string
  description?: string
  disabled?: boolean
  onSelect?: () => void
  children?: ReactNode
  'data-testid'?: string
}

export function DuplicateItems({ menu }: { menu: 'context' | 'dropdown' }) {
  const Item = (menu === 'context' ? ContextMenuItem : DropdownMenuItem) as ComponentType<ItemProps>
  const { doc, selection } = sceneStore.getState()
  const choice = canRun('edit.duplicateUnique') && sharesSomething(doc, selection)
  const many = selection.length > 1
  return (
    <>
      <Item
        icon={CopyPlus}
        shortcut={shortcutOf('edit.duplicate')}
        disabled={!canRun('edit.duplicate')}
        description={choice ? (many ? 'They share the same assets: edit one and all change' : 'Both share the same asset: edit it and both change') : undefined}
        onSelect={() => runCommand('edit.duplicate')}
        data-testid="menu-edit.duplicate"
      >
        {getCommand('edit.duplicate').label}
      </Item>
      {choice ? (
        <Item
          icon={Split}
          shortcut={shortcutOf('edit.duplicateUnique')}
          description={many ? 'They get their own assets: edit them and these stay' : 'Gets its own asset: edit it and this one stays the same'}
          onSelect={() => runCommand('edit.duplicateUnique')}
          data-testid="menu-edit.duplicateUnique"
        >
          {getCommand('edit.duplicateUnique').label}
        </Item>
      ) : null}
    </>
  )
}
