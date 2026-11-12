import { useId } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Switch as SwitchPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'

export interface SwitchProps extends ComponentProps<typeof SwitchPrimitive.Root> {
  /** Optional text label to the left; clicking it toggles the switch. */
  label?: ReactNode
}

/** 28x16 toggle switch for settings-style booleans. Prefer `Checkbox` for dense inspector rows. */
export function Switch({ label, className, id, disabled, ...rest }: SwitchProps) {
  const autoId = useId()
  const switchId = id ?? autoId
  const control = (
    <SwitchPrimitive.Root
      id={switchId}
      disabled={disabled}
      className={cn(
        'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border border-line-strong bg-active',
        'transition-colors duration-150 ease-out',
        'data-[state=checked]:border-accent data-[state=checked]:bg-accent',
        'disabled:pointer-events-none disabled:opacity-40',
        !label && className,
      )}
      {...rest}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'block size-3 translate-x-px rounded-full bg-fg-muted transition-[translate,background-color] duration-150 ease-out',
          'data-[state=checked]:translate-x-3.25 data-[state=checked]:bg-white',
        )}
      />
    </SwitchPrimitive.Root>
  )
  if (!label) return control
  return (
    <div className={cn('inline-flex min-h-6 items-center justify-between gap-3', disabled && 'opacity-40', className)}>
      <label htmlFor={switchId} className="text-sm text-fg-muted select-none">
        {label}
      </label>
      {control}
    </div>
  )
}
