import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Collapse } from './Collapse'
import { disclosureMemory } from './disclosure-memory'

export interface MoreProps {
  /**
   * Kind of section this belongs to, e.g. "inspector.sprite" or
   * "behavior.PlayerController". Open state is remembered per id, so every
   * object of that kind shows the same, and it survives restarts.
   */
  id: string
  /** How many controls are inside (shown muted after the label). */
  count?: number
  /** Something inside differs from its default: a dot on the row says so, without opening it. */
  changed?: boolean
  className?: string
  children?: ReactNode
}

/**
 * The one disclosure for "everything else" in a section: always the last row,
 * always labelled "More", chevron first, remembered per kind of section.
 * Depth is one step away: the first view shows what most people change.
 */
export function More({ id, count, changed, className, children }: MoreProps) {
  const [stored, setStored] = useState(() => disclosureMemory.read(id))
  useEffect(() => {
    setStored(disclosureMemory.read(id))
    return disclosureMemory.subscribe(id, setStored)
  }, [id])
  const open = stored
  const contentId = useId()
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        title={changed ? 'Something in here is changed from its default' : undefined}
        onClick={() => disclosureMemory.write(id, !open)}
        className="mt-0.5 flex h-6 w-fit items-center gap-1 rounded-sm text-xs text-fg-subtle select-none hover:text-fg-muted"
        data-more={id}
      >
        <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 transition-transform duration-200 ease-out', open && 'rotate-90')} />
        More
        {count ? <span className="text-fg-faint tabular">{count}</span> : null}
        {changed ? <span aria-label="changed" className="ml-0.5 size-1.5 rounded-full bg-accent" /> : null}
      </button>
      <Collapse open={open} gap={4}>
        <div id={contentId} role="group" aria-label="More" className="flex flex-col gap-1">
          {children}
        </div>
      </Collapse>
    </div>
  )
}
