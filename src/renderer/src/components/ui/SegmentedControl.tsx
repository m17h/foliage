import type { ReactNode } from 'react'
import { ToggleGroup } from 'radix-ui'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { Tooltip } from './Tooltip'

export interface SegmentedOption<T extends string = string> {
  value: T
  label?: ReactNode
  icon?: IconSource
  /** Tooltip; also the accessible name for icon-only segments (required then). */
  tooltip?: string
  shortcut?: string
  disabled?: boolean
}

export interface SegmentedControlProps<T extends string = string> {
  value: T
  onValueChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  /** `sm` 24px (default) or `md` 28px. */
  size?: 'sm' | 'md'
  /** Segments share the full width equally. */
  fullWidth?: boolean
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/** Single-select toggle group (text and/or icons). Always has exactly one value selected. */
export function SegmentedControl<T extends string = string>({
  value,
  onValueChange,
  options,
  size = 'sm',
  fullWidth,
  disabled,
  className,
  'aria-label': ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next as T)
      }}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-stretch gap-0.5 rounded-md border border-line bg-raised p-0.5',
        size === 'sm' ? 'h-6' : 'h-7',
        fullWidth && 'flex w-full',
        disabled && 'pointer-events-none opacity-40',
        className,
      )}
    >
      {options.map((option) => {
        const iconOnly = !option.label
        const item = (
          <ToggleGroup.Item
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            aria-label={iconOnly ? option.tooltip : undefined}
            className={cn(
              'flex min-w-0 items-center justify-center gap-1.5 rounded-sm text-sm text-fg-subtle select-none',
              'transition-colors duration-100 ease-out hover:text-fg data-disabled:pointer-events-none data-disabled:opacity-40',
              // Keyed on aria-checked, not data-state: a wrapping Tooltip trigger
              // overwrites data-state with its own open/closed value.
              'aria-checked:bg-active aria-checked:text-fg',
              iconOnly ? (size === 'sm' ? 'w-6' : 'w-7') : 'px-2',
              fullWidth && 'flex-1',
            )}
          >
            {renderIcon(option.icon, 14)}
            {option.label ? <span className="truncate">{option.label}</span> : null}
          </ToggleGroup.Item>
        )
        return option.tooltip ? (
          <Tooltip key={option.value} content={option.tooltip} shortcut={option.shortcut}>
            {item}
          </Tooltip>
        ) : (
          item
        )
      })}
    </ToggleGroup.Root>
  )
}
