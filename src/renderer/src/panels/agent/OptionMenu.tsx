/**
 * Compact menu-button for composer settings: a quiet trigger that shows the
 * current choice, and a list where each option has a one-line description.
 */
import type { ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { DropdownMenu as DM } from 'radix-ui'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
  Icon,
  Tooltip,
} from '@/components/ui'
import type { IconSource } from '@/components/ui'
import { cn } from '@/lib/cn'

export interface MenuOption<T extends string> {
  value: T
  label: string
  description?: string | null
  icon?: IconSource
  tone?: 'warning'
}

export interface OptionMenuProps<T extends string> {
  value: T
  options: readonly MenuOption<T>[]
  onValueChange: (value: T) => void
  /** Accessible name and tooltip of the trigger, e.g. "Permission mode". */
  label: string
  heading?: string
  footer?: ReactNode
  /** Override for the trigger text (defaults to the selected option's label). */
  triggerText?: string
  disabled?: boolean
}

export function OptionMenu<T extends string>({
  value,
  options,
  onValueChange,
  label,
  heading,
  footer,
  triggerText,
  disabled,
}: OptionMenuProps<T>) {
  const selected = options.find((option) => option.value === value)
  const warning = selected?.tone === 'warning'

  return (
    <DropdownMenu>
      <Tooltip content={label}>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button
            type="button"
            aria-label={`${label}: ${triggerText ?? selected?.label ?? ''}`}
            className={cn(
              'flex h-6 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs select-none',
              'transition-colors duration-100 ease-out hover:bg-hover data-[state=open]:bg-active',
              'disabled:pointer-events-none disabled:opacity-40',
              warning ? 'text-warning' : 'text-fg-subtle hover:text-fg data-[state=open]:text-fg',
            )}
          >
            {selected?.icon ? <Icon icon={selected.icon} size={13} className="shrink-0" /> : null}
            <span className="min-w-0 truncate">{triggerText ?? selected?.label}</span>
            <Icon icon={ChevronDown} size={12} className="shrink-0 opacity-70" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" className="w-68 max-w-[calc(100vw-16px)]">
        {heading ? <DropdownMenuLabel>{heading}</DropdownMenuLabel> : null}
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onValueChange(next as T)}>
          {options.map((option) => (
            <DM.RadioItem
              key={option.value}
              value={option.value}
              className={cn(
                'group/item relative flex cursor-default items-start gap-2 rounded-sm py-1.5 pr-7 pl-2 outline-none select-none',
                'data-highlighted:bg-active data-disabled:pointer-events-none data-disabled:opacity-40',
              )}
            >
              {option.icon ? (
                <span
                  className={cn(
                    'mt-px flex w-4 shrink-0 justify-center',
                    option.tone === 'warning' ? 'text-warning' : 'text-fg-subtle group-data-highlighted/item:text-fg-muted',
                  )}
                >
                  <Icon icon={option.icon} size={14} />
                </span>
              ) : null}
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm text-fg">{option.label}</span>
                {option.description ? <span className="text-xs text-fg-subtle">{option.description}</span> : null}
              </span>
              <DM.ItemIndicator className="absolute top-2 right-2 flex text-fg">
                <Icon icon={Check} size={14} />
              </DM.ItemIndicator>
            </DM.RadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {footer ? <div className="mx-1 mt-1 border-t border-line-strong px-1 pt-1.5 pb-1 text-2xs text-fg-subtle">{footer}</div> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
