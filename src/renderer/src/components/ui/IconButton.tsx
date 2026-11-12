import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { controlIconSize } from './styles'
import type { ControlSize } from './styles'
import { Tooltip } from './Tooltip'

export type IconButtonVariant = 'ghost' | 'subtle'

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** Required. Used as aria-label and as the tooltip text. */
  label: string
  icon: IconSource
  /** `sm` 24px (default), `md` 28px, `lg` 32px. */
  size?: ControlSize
  /** `ghost` (default): no chrome until hover. `subtle`: raised surface with a border. */
  variant?: IconButtonVariant
  /** Toggle state. When defined the button is a toggle (`aria-pressed`); `true` shows `bg-active` + accent icon. */
  pressed?: boolean
  /** Shortcut shown in the tooltip, e.g. `"W"` or `"Mod+Z"`. */
  shortcut?: string
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  /** Set false to skip the automatic tooltip (the aria-label remains). */
  tooltip?: boolean
}

const sizes: Record<ControlSize, string> = {
  sm: 'size-6',
  md: 'size-7',
  lg: 'size-8',
}

const variants: Record<IconButtonVariant, string> = {
  ghost: 'text-fg-muted hover:bg-hover hover:text-fg active:bg-active',
  subtle: 'border border-line bg-raised text-fg-muted hover:border-line-strong hover:bg-hover hover:text-fg active:bg-active',
}

const pressedClass: Record<IconButtonVariant, string> = {
  ghost: 'bg-active text-accent',
  subtle: 'border border-line-strong bg-active text-accent',
}

/** Square icon-only button with an automatic tooltip. */
export function IconButton({
  label,
  icon,
  size = 'sm',
  variant = 'ghost',
  pressed,
  shortcut,
  tooltipSide = 'top',
  tooltip = true,
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md select-none',
        'transition-colors duration-100 ease-out disabled:pointer-events-none disabled:opacity-40',
        !pressed && 'data-[state=open]:bg-active data-[state=open]:text-fg',
        sizes[size],
        pressed ? pressedClass[variant] : variants[variant],
        className,
      )}
      {...rest}
    >
      {renderIcon(icon, controlIconSize[size])}
    </button>
  )

  if (!tooltip) return button
  return (
    <Tooltip content={label} shortcut={shortcut} side={tooltipSide}>
      {button}
    </Tooltip>
  )
}
