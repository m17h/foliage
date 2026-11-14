import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useFieldMark } from './field-mark'

export interface FieldProps extends Omit<ComponentProps<'div'>, 'children'> {
  label: ReactNode
  /** Associates the label with a control id (click focuses it). */
  htmlFor?: string
  /** Native tooltip on the label, e.g. the property's full name or doc. */
  hint?: string
  /** Align the label to the top for tall controls (textarea, lists). */
  alignTop?: boolean
  /** Small control at the right end of the label column, e.g. `<VectorLockToggle>`. */
  accessory?: ReactNode
  children: ReactNode
}

/**
 * Inspector row: fixed-width muted label on the left, control(s) on the right,
 * 24px min height. Label width comes from `--field-label-width` (default 80px);
 * set it once on a container to change every row inside.
 */
export function Field({ label, htmlFor, hint, alignTop, accessory, className, children, ...rest }: FieldProps) {
  const mark = useFieldMark(label, (rest as Record<string, unknown>)['data-field'] as string | undefined)
  return (
    <div className={cn('flex min-h-6 min-w-0 gap-2', alignTop ? 'items-start' : 'items-center', className)} {...rest}>
      <div className={cn('flex w-[var(--field-label-width,80px)] shrink-0 items-center gap-1', alignTop && 'pt-1')}>
        <label
          htmlFor={htmlFor}
          title={hint ?? (typeof label === 'string' ? label : undefined)}
          className="min-w-0 flex-1 truncate text-sm text-fg-muted select-none"
        >
          {label}
        </label>
        {mark}
        {accessory}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
    </div>
  )
}

/** Horizontal group of controls inside a Field that share the width equally (`flex-1` children). */
export function FieldRow({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cn('flex min-w-0 flex-1 items-center gap-1 *:min-w-0 *:flex-1', className)} {...rest} />
}
