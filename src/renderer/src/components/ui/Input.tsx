import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { controlHeight, fieldClass } from './styles'
import type { ControlSize } from './styles'

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
  /** `sm` 24px (default), `md` 28px, `lg` 32px. */
  size?: ControlSize
  /** Icon inside the field on the left. */
  icon?: IconSource
  /** Content inside the field on the right (unit, clear button, IconButton...). */
  trailing?: ReactNode
  /** Red border + `aria-invalid`. */
  invalid?: boolean
  /** Monospaced, tabular text (paths, ids, code). */
  mono?: boolean
  /** Class for the outer wrapper (width, margins). `className` goes there too. */
  wrapperClassName?: string
  /** Class for the native `<input>`. */
  inputClassName?: string
}

const padding: Record<ControlSize, string> = { sm: 'px-2', md: 'px-2.5', lg: 'px-3' }
const text: Record<ControlSize, string> = { sm: 'text-sm', md: 'text-sm', lg: 'text-base' }

/** Single-line text field. `ref` points at the native input. */
export function Input({
  size = 'sm',
  icon,
  trailing,
  invalid,
  mono,
  className,
  wrapperClassName,
  inputClassName,
  disabled,
  ...rest
}: InputProps) {
  const iconPx = size === 'sm' ? 14 : 16
  return (
    <div
      data-disabled={disabled || undefined}
      className={cn(
        'flex min-w-0 items-center gap-1.5',
        controlHeight[size],
        padding[size],
        fieldClass(invalid ? 'invalid' : 'default'),
        icon && (size === 'sm' ? 'pl-1.5' : 'pl-2'),
        trailing != null && 'pr-0.5',
        disabled && 'pointer-events-none opacity-40',
        wrapperClassName,
        className,
      )}
    >
      {icon ? <span className="flex shrink-0 text-fg-subtle">{renderIcon(icon, iconPx)}</span> : null}
      <input
        disabled={disabled}
        aria-invalid={invalid || undefined}
        spellCheck={false}
        autoComplete="off"
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-faint',
          text[size],
          mono && 'font-mono text-xs tabular',
          inputClassName,
        )}
        {...rest}
      />
      {trailing != null ? <span className="flex shrink-0 items-center text-fg-subtle">{trailing}</span> : null}
    </div>
  )
}
