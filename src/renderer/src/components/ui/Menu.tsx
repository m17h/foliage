/**
 * DropdownMenu and ContextMenu families. Both share one row style (26px rows,
 * icon column, right-aligned shortcut) from `menuStyles`.
 *
 *   <DropdownMenu>
 *     <DropdownMenuTrigger asChild><IconButton label="More" icon={Ellipsis} /></DropdownMenuTrigger>
 *     <DropdownMenuContent>
 *       <DropdownMenuItem icon={Copy} shortcut="Mod+D" onSelect={duplicate}>Duplicate</DropdownMenuItem>
 *       <DropdownMenuSeparator />
 *       <DropdownMenuItem icon={Trash} danger onSelect={remove}>Delete</DropdownMenuItem>
 *     </DropdownMenuContent>
 *   </DropdownMenu>
 */
import type { ComponentProps } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { ContextMenu as CM, DropdownMenu as DM } from 'radix-ui'
import { cn } from '@/lib/cn'
import { useMotionRef } from './Appear'
import { LayerOpen, useHeldInLayer, useLayerOpen } from './held'
import type { IconSource } from './icon'
import {
  MenuItemContent,
  menuContentClass,
  menuDangerClass,
  menuIconColumnClass,
  menuItemClass,
  menuLabelClass,
  menuSeparatorClass,
  menuTallItemClass,
} from './menuStyles'
import { ICON_STROKE } from './styles'
import './ui.css'

/** Props added to menu rows on top of the Radix item props. */
export interface MenuRowProps {
  icon?: IconSource
  /** Shortcut hint, e.g. `"Mod+D"`. Display only: bind the key elsewhere. */
  shortcut?: string
  /** Destructive action (red). */
  danger?: boolean
  /** Reserve the icon column so the label aligns with siblings that have icons. */
  inset?: boolean
  /** One short plain line under the label. Only where rows are easily mixed up and the difference matters (Duplicate, Duplicate as unique). */
  description?: string
}

const checkIndicator = <Check size={14} strokeWidth={ICON_STROKE} aria-hidden />
const radioIndicator = <span className="size-1.5 rounded-full bg-current" />
const subChevron = <ChevronRight size={14} strokeWidth={ICON_STROKE} aria-hidden className="-mr-1 ml-auto text-fg-subtle" />

/**
 * A closing menu hands focus back to the button that opened it, unless an item
 * opened a dialog: then focus stays in the dialog (its first field), so typing
 * goes where the user looks. Runs after the caller's own handler.
 */
function closeAutoFocus(own?: (event: Event) => void) {
  return (event: Event) => {
    own?.(event)
    if (!event.defaultPrevented && document.querySelector('[role=dialog][data-state=open], [role=alertdialog][data-state=open]')) event.preventDefault()
  }
}

// --- DropdownMenu ------------------------------------------------------------

export function DropdownMenu(props: ComponentProps<typeof DM.Root>) {
  const [open, setOpen] = useLayerOpen(props)
  return (
    <LayerOpen value={open}>
      <DM.Root {...props} open={open} onOpenChange={setOpen} />
    </LayerOpen>
  )
}
/** Use with `asChild` around a Button / IconButton. */
export const DropdownMenuTrigger = DM.Trigger
export const DropdownMenuGroup = DM.Group
export const DropdownMenuRadioGroup = DM.RadioGroup
export const DropdownMenuSub = DM.Sub

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  align = 'start',
  collisionPadding = 8,
  onCloseAutoFocus,
  ref,
  children,
  ...rest
}: ComponentProps<typeof DM.Content>) {
  const shown = useHeldInLayer(children)
  const motionRef = useMotionRef(ref)
  return (
    <DM.Portal>
      <DM.Content
        ref={motionRef}
        data-motion="pop"
        onCloseAutoFocus={closeAutoFocus(onCloseAutoFocus)}
        sideOffset={sideOffset}
        align={align}
        collisionPadding={collisionPadding}
        className={cn(
          menuContentClass,
          'max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin)',
          className,
        )}
        {...rest}
      >
        {shown}
      </DM.Content>
    </DM.Portal>
  )
}

export function DropdownMenuItem({
  icon,
  shortcut,
  danger,
  inset,
  description,
  className,
  children,
  ...rest
}: ComponentProps<typeof DM.Item> & MenuRowProps) {
  return (
    <DM.Item className={cn(description ? menuTallItemClass : menuItemClass, danger && menuDangerClass, className)} {...rest}>
      <MenuItemContent icon={icon} inset={inset} shortcut={shortcut} danger={danger} description={description}>
        {children}
      </MenuItemContent>
    </DM.Item>
  )
}

export function DropdownMenuCheckboxItem({
  shortcut,
  className,
  children,
  ...rest
}: ComponentProps<typeof DM.CheckboxItem> & Pick<MenuRowProps, 'shortcut'>) {
  return (
    <DM.CheckboxItem className={cn(menuItemClass, className)} {...rest}>
      <span className={menuIconColumnClass}>
        <DM.ItemIndicator className="flex">{checkIndicator}</DM.ItemIndicator>
      </span>
      <MenuItemContent shortcut={shortcut}>{children}</MenuItemContent>
    </DM.CheckboxItem>
  )
}

export function DropdownMenuRadioItem({
  shortcut,
  className,
  children,
  ...rest
}: ComponentProps<typeof DM.RadioItem> & Pick<MenuRowProps, 'shortcut'>) {
  return (
    <DM.RadioItem className={cn(menuItemClass, className)} {...rest}>
      <span className={menuIconColumnClass}>
        <DM.ItemIndicator className="flex">{radioIndicator}</DM.ItemIndicator>
      </span>
      <MenuItemContent shortcut={shortcut}>{children}</MenuItemContent>
    </DM.RadioItem>
  )
}

export function DropdownMenuLabel({ inset, className, ...rest }: ComponentProps<typeof DM.Label> & { inset?: boolean }) {
  return <DM.Label className={cn(menuLabelClass, inset && 'pl-8', className)} {...rest} />
}

export function DropdownMenuSeparator({ className, ...rest }: ComponentProps<typeof DM.Separator>) {
  return <DM.Separator className={cn(menuSeparatorClass, className)} {...rest} />
}

export function DropdownMenuSubTrigger({
  icon,
  inset,
  className,
  children,
  ...rest
}: ComponentProps<typeof DM.SubTrigger> & Pick<MenuRowProps, 'icon' | 'inset'>) {
  return (
    <DM.SubTrigger className={cn(menuItemClass, className)} {...rest}>
      <MenuItemContent icon={icon} inset={inset} trailing={subChevron}>
        {children}
      </MenuItemContent>
    </DM.SubTrigger>
  )
}

export function DropdownMenuSubContent({
  className,
  sideOffset = 4,
  alignOffset = -5,
  collisionPadding = 8,
  ref,
  ...rest
}: ComponentProps<typeof DM.SubContent>) {
  const motionRef = useMotionRef(ref)
  return (
    <DM.Portal>
      <DM.SubContent
        ref={motionRef}
        data-motion="pop"
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn(
          menuContentClass,
          'max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin)',
          className,
        )}
        {...rest}
      />
    </DM.Portal>
  )
}

// --- ContextMenu -------------------------------------------------------------

export function ContextMenu(props: ComponentProps<typeof CM.Root>) {
  const [open, setOpen] = useLayerOpen({ onOpenChange: props.onOpenChange })
  return (
    <LayerOpen value={open}>
      <CM.Root {...props} onOpenChange={setOpen} />
    </LayerOpen>
  )
}
/** Wrap the area that opens the menu on right-click (use `asChild` to avoid an extra element). */
export const ContextMenuTrigger = CM.Trigger
export const ContextMenuGroup = CM.Group
export const ContextMenuRadioGroup = CM.RadioGroup
export const ContextMenuSub = CM.Sub

export function ContextMenuContent({ className, collisionPadding = 8, onCloseAutoFocus, ref, children, ...rest }: ComponentProps<typeof CM.Content>) {
  const shown = useHeldInLayer(children)
  const motionRef = useMotionRef(ref)
  return (
    <CM.Portal>
      <CM.Content
        ref={motionRef}
        data-motion="pop"
        onCloseAutoFocus={closeAutoFocus(onCloseAutoFocus)}
        collisionPadding={collisionPadding}
        className={cn(
          menuContentClass,
          'max-h-(--radix-context-menu-content-available-height) origin-(--radix-context-menu-content-transform-origin)',
          className,
        )}
        {...rest}
      >
        {shown}
      </CM.Content>
    </CM.Portal>
  )
}

export function ContextMenuItem({
  icon,
  shortcut,
  danger,
  inset,
  description,
  className,
  children,
  ...rest
}: ComponentProps<typeof CM.Item> & MenuRowProps) {
  return (
    <CM.Item className={cn(description ? menuTallItemClass : menuItemClass, danger && menuDangerClass, className)} {...rest}>
      <MenuItemContent icon={icon} inset={inset} shortcut={shortcut} danger={danger} description={description}>
        {children}
      </MenuItemContent>
    </CM.Item>
  )
}

export function ContextMenuCheckboxItem({
  shortcut,
  className,
  children,
  ...rest
}: ComponentProps<typeof CM.CheckboxItem> & Pick<MenuRowProps, 'shortcut'>) {
  return (
    <CM.CheckboxItem className={cn(menuItemClass, className)} {...rest}>
      <span className={menuIconColumnClass}>
        <CM.ItemIndicator className="flex">{checkIndicator}</CM.ItemIndicator>
      </span>
      <MenuItemContent shortcut={shortcut}>{children}</MenuItemContent>
    </CM.CheckboxItem>
  )
}

export function ContextMenuRadioItem({
  shortcut,
  className,
  children,
  ...rest
}: ComponentProps<typeof CM.RadioItem> & Pick<MenuRowProps, 'shortcut'>) {
  return (
    <CM.RadioItem className={cn(menuItemClass, className)} {...rest}>
      <span className={menuIconColumnClass}>
        <CM.ItemIndicator className="flex">{radioIndicator}</CM.ItemIndicator>
      </span>
      <MenuItemContent shortcut={shortcut}>{children}</MenuItemContent>
    </CM.RadioItem>
  )
}

export function ContextMenuLabel({ inset, className, ...rest }: ComponentProps<typeof CM.Label> & { inset?: boolean }) {
  return <CM.Label className={cn(menuLabelClass, inset && 'pl-8', className)} {...rest} />
}

export function ContextMenuSeparator({ className, ...rest }: ComponentProps<typeof CM.Separator>) {
  return <CM.Separator className={cn(menuSeparatorClass, className)} {...rest} />
}

export function ContextMenuSubTrigger({
  icon,
  inset,
  className,
  children,
  ...rest
}: ComponentProps<typeof CM.SubTrigger> & Pick<MenuRowProps, 'icon' | 'inset'>) {
  return (
    <CM.SubTrigger className={cn(menuItemClass, className)} {...rest}>
      <MenuItemContent icon={icon} inset={inset} trailing={subChevron}>
        {children}
      </MenuItemContent>
    </CM.SubTrigger>
  )
}

export function ContextMenuSubContent({
  className,
  sideOffset = 4,
  alignOffset = -5,
  collisionPadding = 8,
  ref,
  ...rest
}: ComponentProps<typeof CM.SubContent>) {
  const motionRef = useMotionRef(ref)
  return (
    <CM.Portal>
      <CM.SubContent
        ref={motionRef}
        data-motion="pop"
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn(
          menuContentClass,
          'max-h-(--radix-context-menu-content-available-height) origin-(--radix-context-menu-content-transform-origin)',
          className,
        )}
        {...rest}
      />
    </CM.Portal>
  )
}
