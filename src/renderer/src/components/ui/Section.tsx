import { useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapsible } from 'radix-ui'
import { cn } from '@/lib/cn'
import { Collapse } from './Collapse'
import { renderIcon } from './icon'
import type { IconSource } from './icon'
import { useSectionBadge } from './field-mark'
import './ui.css'

export interface SectionProps {
  title: ReactNode
  icon?: IconSource
  /** Right side of the header (IconButtons, a DropdownMenu trigger). Clicks don't toggle the section. */
  actions?: ReactNode
  /** The section's "?" (learn/Help.tsx `HelpButton`), before the actions; it shows while the section is hovered or focused. */
  help?: ReactNode
  /** Initial open state when uncontrolled. Default true. */
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Persist the open state in localStorage under this key (uncontrolled only). */
  storageKey?: string
  /** Set false for a static header without a chevron. */
  collapsible?: boolean
  className?: string
  /** Classes for the content wrapper (default: 12px side padding, 4px row gap). */
  contentClassName?: string
  children?: ReactNode
}

function readStored(key: string | undefined, fallback: boolean): boolean {
  if (!key) return fallback
  try {
    const raw = localStorage.getItem(`ui.section.${key}`)
    return raw === null ? fallback : raw === '1'
  } catch {
    return fallback
  }
}

/** Collapsible inspector section with a 28px header and a divider below. */
export function Section({
  title,
  icon,
  actions,
  help,
  defaultOpen = true,
  open: openProp,
  onOpenChange,
  storageKey,
  collapsible = true,
  className,
  contentClassName,
  children,
}: SectionProps) {
  const [openState, setOpenState] = useState(() => readStored(storageKey, defaultOpen))
  // A badge an ancestor gives this section's scope ("Next play"), after the title.
  const badge = useSectionBadge()
  const open = collapsible ? (openProp ?? openState) : true

  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOpenState(next)
    if (storageKey) {
      try {
        localStorage.setItem(`ui.section.${storageKey}`, next ? '1' : '0')
      } catch {
        /* storage unavailable */
      }
    }
    onOpenChange?.(next)
  }

  const heading = (
    <>
      {collapsible ? (
        <ChevronRight
          size={12}
          strokeWidth={2}
          aria-hidden
          className="shrink-0 text-fg-subtle transition-transform duration-200 ease-out group-data-[state=open]/section:rotate-90"
        />
      ) : null}
      {icon ? <span className="flex shrink-0 text-fg-subtle">{renderIcon(icon, 14)}</span> : null}
      <span className="truncate text-sm font-semibold text-fg">{title}</span>
      {badge}
    </>
  )

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className={cn('group/section border-b border-line', className)}
    >
      <div className="flex h-7 items-center gap-1 pr-1.5 pl-2 select-none">
        {collapsible ? (
          <Collapsible.Trigger className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-offset-0">
            {heading}
          </Collapsible.Trigger>
        ) : (
          <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-1">{heading}</div>
        )}
        {actions || help ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {help}
            {actions}
          </div>
        ) : null}
      </div>
      {/* forceMount: Collapse keeps the content until it has closed. */}
      <Collapsible.Content forceMount>
        <Collapse open={open} contentClassName={cn('flex flex-col gap-1 px-3 pt-0.5 pb-3', contentClassName)}>
          {children}
        </Collapse>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

