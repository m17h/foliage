import { useId } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Check, Minus } from 'lucide-react'
import { Checkbox as CheckboxPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'

export interface CheckboxProps extends Omit<ComponentProps<typeof CheckboxPrimitive.Root>, 'checked' | 'onCheckedChange'> {
  /** `'indeterminate'` renders a dash (mixed multi-selection). */
  checked?: boolean | 'indeterminate'
  onCheckedChange?: (checked: boolean) => void
  /** Optional text label to the right; clicking it toggles the box. */
  label?: ReactNode
}

/** 14px checkbox. Use `label` for a clickable caption, or pair with `Field` in the inspector. */
export function Checkbox({ checked, onCheckedChange, label, className, id, disabled, ...rest }: CheckboxProps) {
  const autoId = useId()
  const boxId = id ?? autoId
  const box = (
    <CheckboxPrimitive.Root
      id={boxId}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(state) => onCheckedChange?.(state === true)}
      className={cn(
        'peer flex size-3.5 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-raised text-accent-fg',
        'transition-colors duration-100 ease-out hover:border-fg-faint',
        'data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent',
        'disabled:pointer-events-none disabled:opacity-40',
        !label && className,
      )}
      {...rest}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center">
        {checked === 'indeterminate' ? (
          <Minus size={10} strokeWidth={3} aria-hidden />
        ) : (
          <Check size={10} strokeWidth={3} aria-hidden />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
  if (!label) return box
  return (
    <div className={cn('inline-flex min-h-6 items-center gap-2', disabled && 'opacity-40', className)}>
      {box}
      <label htmlFor={boxId} className="text-sm text-fg-muted select-none peer-hover:text-fg">
        {label}
      </label>
    </div>
  )
}
