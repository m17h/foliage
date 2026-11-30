import type { ComponentProps, MouseEvent } from 'react'
import { Slot } from 'radix-ui'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { Spinner } from './Spinner'
import { controlIconSize } from './styles'
import type { ControlSize } from './styles'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent'

export interface ButtonProps extends ComponentProps<'button'> {
  /**
   * Default `secondary`. Use `primary` once per surface for the main action.
   * `accent` is a soft accent tint for actions handed to the agent ("Fix with AI"):
   * it stands out in lists where several rows offer it without shouting like `primary`.
   */
  variant?: ButtonVariant
  /** `sm` 24px (panels), `md` 28px (default), `lg` 32px (dialogs, welcome screen). */
  size?: ControlSize
  /** Leading icon (lucide component such as `Plus`, or an element). */
  icon?: IconSource
  /** Trailing icon, e.g. `ChevronDown` for menu buttons. */
  trailingIcon?: IconSource
  /** Shows a spinner in place of the leading icon and blocks clicks. */
  loading?: boolean
  /** Stretch to the container width. */
  fullWidth?: boolean
  /** Render the single child element instead of a `<button>` (Radix Slot). */
  asChild?: boolean
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover active:bg-accent-active',
  secondary: 'border border-line-strong bg-raised text-fg hover:bg-hover active:bg-active',
  ghost: 'text-fg-muted hover:bg-hover hover:text-fg active:bg-active data-[state=open]:bg-active data-[state=open]:text-fg',
  danger: 'bg-danger text-white hover:brightness-110 active:brightness-95',
  accent:
    'border border-accent-line bg-accent-soft text-accent-hover hover:bg-[color-mix(in_srgb,var(--color-accent)_26%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--color-accent)_32%,transparent)]',
}

const sizes: Record<ControlSize, string> = {
  sm: 'h-6 gap-1.5 px-2 text-sm',
  md: 'h-7 gap-1.5 px-2.5 text-sm',
  lg: 'h-8 gap-2 px-3 text-base',
}

const leadingPad: Record<ControlSize, string> = {
  sm: 'pl-1.5',
  md: 'pl-2',
  lg: 'pl-2.5',
}

/** Class recipe for button-styled elements that cannot use `<Button>` directly. */
export function buttonClassName({
  variant = 'secondary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ControlSize; className?: string } = {}) {
  return cn(
    'inline-flex shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap select-none',
    'transition-[background-color,color,filter] duration-100 ease-out',
    'disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40',
    sizes[size],
    variants[variant],
    className,
  )
}

/**
 * Text button. Works as a Radix trigger child (`<DropdownMenuTrigger asChild><Button/></DropdownMenuTrigger>`)
 * and can itself render a link via `asChild`.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  trailingIcon,
  loading = false,
  fullWidth,
  asChild,
  className,
  children,
  type,
  onClick,
  ...rest
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button'
  const iconPx = controlIconSize[size]
  const leading = loading ? <Spinner size={iconPx} label={null} /> : renderIcon(icon, iconPx, 'shrink-0')
  const trailing = renderIcon(trailingIcon, iconPx, 'shrink-0 opacity-70')

  return (
    <Comp
      type={asChild ? undefined : (type ?? 'button')}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      data-variant={variant}
      className={buttonClassName({
        variant,
        size,
        className: cn((loading || icon) && leadingPad[size], fullWidth && 'w-full', loading && 'pointer-events-none', className),
      })}
      onClick={
        loading
          ? (event: MouseEvent<HTMLButtonElement>) => event.preventDefault()
          : onClick
      }
      {...rest}
    >
      {leading}
      <Slot.Slottable>{children}</Slot.Slottable>
      {trailing}
    </Comp>
  )
}
