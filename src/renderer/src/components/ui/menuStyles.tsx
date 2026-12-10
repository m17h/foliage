import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { formatShortcut } from './Kbd'
import { floatingSurface } from './styles'

/** Shared look for DropdownMenu, ContextMenu and Select lists. */
export const menuContentClass = cn(
  'z-50 min-w-44 overflow-x-hidden overflow-y-auto p-1 text-sm text-fg outline-none',
  floatingSurface,
)

const menuRowClass = cn(
  'group/item relative flex cursor-default gap-2 rounded-sm px-2 text-sm text-fg outline-none select-none',
  'data-highlighted:bg-active data-[state=open]:bg-active',
  'data-disabled:pointer-events-none data-disabled:opacity-40',
)

export const menuItemClass = cn(menuRowClass, 'h-6.5 items-center')

/** A row with a second line under its label (`description`). */
export const menuTallItemClass = cn(menuRowClass, 'items-start py-1')

export const menuDangerClass = 'text-danger data-highlighted:bg-danger-soft'

export const menuLabelClass = 'flex h-6 items-center px-2 text-xs font-medium text-fg-subtle select-none'

export const menuSeparatorClass = '-mx-1 my-1 h-px bg-line-strong'

/** Left column (16px) used for icons and check/radio indicators so labels align. */
export const menuIconColumnClass = 'flex w-4 shrink-0 items-center justify-center'

export interface MenuItemContentProps {
  icon?: IconSource
  /** Reserve the icon column without an icon, to align with siblings that have one. */
  inset?: boolean
  shortcut?: string
  danger?: boolean
  /** One short plain line under the label, for rows whose difference matters. */
  description?: string
  children?: ReactNode
  /** Extra trailing content (e.g. submenu chevron). */
  trailing?: ReactNode
}

/** Icon / label / right-aligned shortcut layout for a menu row. */
export function MenuItemContent({ icon, inset, shortcut, danger, description, children, trailing }: MenuItemContentProps) {
  if (description) {
    return (
      <>
        {icon || inset ? <span className={cn(menuIconColumnClass, 'h-4.5', danger ? 'text-danger' : 'text-fg-subtle group-data-highlighted/item:text-fg-muted')}>{icon ? renderIcon(icon, 14) : null}</span> : null}
        <span className="min-w-0 flex-1">
          <span className="flex h-4.5 items-center">
            <span className="min-w-0 flex-1 truncate">{children}</span>
            {shortcut ? <span className="ml-auto pl-6 text-xs tracking-wide text-fg-subtle">{formatShortcut(shortcut)}</span> : null}
          </span>
          <span className="block text-xs leading-4 text-fg-subtle group-data-highlighted/item:text-fg-muted">{description}</span>
        </span>
      </>
    )
  }
  return (
    <>
      {icon ? (
        <span
          className={cn(
            menuIconColumnClass,
            danger ? 'text-danger' : 'text-fg-subtle group-data-highlighted/item:text-fg-muted',
          )}
        >
          {renderIcon(icon, 14)}
        </span>
      ) : inset ? (
        <span className={menuIconColumnClass} />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? (
        <span className="ml-auto pl-6 text-xs tracking-wide text-fg-subtle">{formatShortcut(shortcut)}</span>
      ) : null}
      {trailing}
    </>
  )
}
