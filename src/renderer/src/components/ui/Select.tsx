import { Fragment } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Select as SelectPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'
import { useMotionRef } from './Appear'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { menuContentClass, menuItemClass, menuLabelClass, menuSeparatorClass } from './menuStyles'
import { buttonFieldSurface, controlHeight, ICON_STROKE } from './styles'
import type { ControlSize } from './styles'
import './ui.css'

// --- composable API ---------------------------------------------------------

/** Radix Select root. Use with the parts below for custom lists, or use `<Select options>`. */
export const SelectRoot = SelectPrimitive.Root
export const SelectGroup = SelectPrimitive.Group
export const SelectValue = SelectPrimitive.Value

export interface SelectTriggerProps extends ComponentProps<typeof SelectPrimitive.Trigger> {
  /** `sm` 24px (default), `md` 28px, `lg` 32px. */
  size?: ControlSize
}

/** Field-styled trigger with a chevron. Put a `<SelectValue />` inside. */
export function SelectTrigger({ size = 'sm', className, children, ...rest }: SelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        'group/trigger flex min-w-0 items-center justify-between gap-1.5 text-left text-sm text-fg select-none',
        'data-placeholder:text-fg-faint disabled:pointer-events-none disabled:opacity-40',
        size === 'sm' ? 'pr-1 pl-2' : 'pr-1.5 pl-2.5',
        controlHeight[size],
        buttonFieldSurface,
        className,
      )}
      {...rest}
    >
      {/* The value is a flex item: it gets the ellipsis itself (on the flex box it would be cut off without one). */}
      <span className="flex min-w-0 flex-1 items-center truncate *:min-w-0 *:truncate">{children}</span>
      <SelectPrimitive.Icon asChild>
        <ChevronDown
          size={14}
          strokeWidth={ICON_STROKE}
          aria-hidden
          className="shrink-0 text-fg-subtle transition-transform duration-150 ease-out group-data-[state=open]/trigger:rotate-180"
        />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

export type SelectContentProps = ComponentProps<typeof SelectPrimitive.Content>

/** Floating list, positioned below the trigger and at least as wide. */
export function SelectContent({ className, children, position = 'popper', sideOffset = 4, ref, ...rest }: SelectContentProps) {
  const motionRef = useMotionRef(ref)
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={motionRef}
        data-motion="pop"
        position={position}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn(
          menuContentClass,
          'max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin)',
          className,
        )}
        {...rest}
      >
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

export interface SelectItemProps extends ComponentProps<typeof SelectPrimitive.Item> {
  icon?: IconSource
}

/** List row with optional icon; a check marks the selected row. The icon also shows in the trigger. */
export function SelectItem({ icon, className, children, ...rest }: SelectItemProps) {
  return (
    <SelectPrimitive.Item className={cn(menuItemClass, 'pr-7', className)} {...rest}>
      <SelectPrimitive.ItemText>
        <span className="flex min-w-0 items-center gap-2">
          {icon ? <span className="flex shrink-0 text-fg-subtle">{renderIcon(icon, 14)}</span> : null}
          <span className="truncate">{children}</span>
        </span>
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2 flex items-center text-fg">
        <Check size={14} strokeWidth={ICON_STROKE} aria-hidden />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}

export function SelectLabel({ className, ...rest }: ComponentProps<typeof SelectPrimitive.Label>) {
  return <SelectPrimitive.Label className={cn(menuLabelClass, className)} {...rest} />
}

export function SelectSeparator({ className, ...rest }: ComponentProps<typeof SelectPrimitive.Separator>) {
  return <SelectPrimitive.Separator className={cn(menuSeparatorClass, className)} {...rest} />
}

// --- simple API -------------------------------------------------------------

export interface SelectOption<T extends string = string> {
  value: T
  label: ReactNode
  icon?: IconSource
  disabled?: boolean
}

/** `'separator'` draws a divider; `{ group, options }` renders a labeled group. */
export type SelectOptionEntry<T extends string = string> =
  | SelectOption<T>
  | 'separator'
  | { group: ReactNode; options: readonly SelectOption<T>[] }

export interface SelectProps<T extends string = string> {
  value?: T
  defaultValue?: T
  onValueChange?: (value: T) => void
  options: readonly SelectOptionEntry<T>[]
  placeholder?: ReactNode
  /** Multi-selection with differing values: shows "—". */
  mixed?: boolean
  size?: ControlSize
  disabled?: boolean
  className?: string
  contentClassName?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  'aria-label'?: string
  id?: string
}

function renderOption<T extends string>(option: SelectOption<T>) {
  return (
    <SelectItem key={option.value} value={option.value} icon={option.icon} disabled={option.disabled}>
      {option.label}
    </SelectItem>
  )
}

/**
 * Compact dropdown select: `<Select value={shape} onValueChange={setShape} options={[{ value: 'box', label: 'Box' }]} />`.
 */
export function Select<T extends string = string>({
  value,
  defaultValue,
  onValueChange,
  options,
  placeholder,
  mixed,
  size = 'sm',
  disabled,
  className,
  contentClassName,
  open,
  onOpenChange,
  'aria-label': ariaLabel,
  id,
}: SelectProps<T>) {
  return (
    <SelectRoot
      value={mixed ? '' : value}
      defaultValue={defaultValue}
      onValueChange={(next) => onValueChange?.(next as T)}
      disabled={disabled}
      open={open}
      onOpenChange={onOpenChange}
    >
      <SelectTrigger size={size} className={className} aria-label={ariaLabel} id={id}>
        <SelectValue placeholder={mixed ? '—' : placeholder} />
      </SelectTrigger>
      <SelectContent className={contentClassName}>
        {options.map((entry, index) => {
          if (entry === 'separator') return <SelectSeparator key={`sep-${index}`} />
          if ('group' in entry) {
            return (
              <Fragment key={`group-${index}`}>
                <SelectGroup>
                  <SelectLabel>{entry.group}</SelectLabel>
                  {entry.options.map(renderOption)}
                </SelectGroup>
              </Fragment>
            )
          }
          return renderOption(entry)
        })}
      </SelectContent>
    </SelectRoot>
  )
}
