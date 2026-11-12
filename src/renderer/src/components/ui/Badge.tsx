import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

export type BadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'

export interface BadgeProps extends ComponentProps<'span'> {
  /** Default `neutral`. */
  variant?: BadgeVariant
  /** `sm` 16px (default), `md` 20px. */
  size?: 'sm' | 'md'
  /** Prefix with a small status dot. */
  dot?: boolean
}

const variants: Record<BadgeVariant, string> = {
  neutral: 'bg-active text-fg-muted',
  accent: 'bg-accent-soft text-accent-hover',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
}

/** Small status label or count. */
export function Badge({ variant = 'neutral', size = 'sm', dot, className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-sm font-medium whitespace-nowrap tabular select-none',
        size === 'sm' ? 'h-4 px-1.5 text-2xs' : 'h-5 px-2 text-xs',
        variants[variant],
        className,
      )}
      {...rest}
    >
      {dot ? <span aria-hidden className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  )
}
