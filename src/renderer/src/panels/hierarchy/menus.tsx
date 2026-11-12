import { Fragment } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { presetLabel } from '@shared/scene-ops'
import type { EntityPreset } from '@shared/scene-ops'
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui'
import type { IconSource, MenuRowProps } from '@/components/ui'
import { PRESET_GROUPS } from './entity-kind'

interface ItemProps extends MenuRowProps {
  onSelect?: () => void
  children?: ReactNode
}

interface MenuParts {
  Item: ComponentType<ItemProps & { icon?: IconSource }>
  Label: ComponentType<{ children?: ReactNode; inset?: boolean }>
  Separator: ComponentType
}

const dropdownParts: MenuParts = { Item: DropdownMenuItem, Label: DropdownMenuLabel, Separator: DropdownMenuSeparator }
const contextParts: MenuParts = { Item: ContextMenuItem, Label: ContextMenuLabel, Separator: ContextMenuSeparator }

/** Entity presets grouped Empty / Meshes / Lights / Camera. */
export function PresetMenuItems({ menu, onPick }: { menu: 'dropdown' | 'context'; onPick: (preset: EntityPreset) => void }) {
  const { Item, Label, Separator } = menu === 'dropdown' ? dropdownParts : contextParts
  return (
    <>
      {PRESET_GROUPS.map((group, i) => (
        <Fragment key={group.label ?? group.items[0]!.preset}>
          {i > 0 ? <Separator /> : null}
          {group.label ? <Label>{group.label}</Label> : null}
          {group.items.map((item) => (
            <Item key={item.preset} icon={item.icon} onSelect={() => onPick(item.preset)}>
              {presetLabel(item.preset)}
            </Item>
          ))}
        </Fragment>
      ))}
    </>
  )
}
