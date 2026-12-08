/**
 * A behavior parameter that follows a Tuning control (`slider: '<id>'` in its
 * declaration): the inspector shows the control's value, read only, with the
 * driven mark and "Follows Run speed in Tuning"; a click opens the panel at
 * that row. While no such control exists, the parameter's own control shows.
 */
import type { ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Tooltip } from '@/components/ui'
import { drivenValue } from '@shared/sliders/format'
import { revealSliders, useSlidersStore } from './store'
import { useSlidersPanel, valueText } from './describe'

export function FollowedParam({ id, children }: { id: string; children: ReactNode }) {
  const slider = useSlidersStore((s) => s.doc.sliders.find((x) => x.id === id))
  if (!slider) return <>{children}</>
  const show = () => {
    useSlidersPanel.getState().setOpen(true)
    useSlidersPanel.getState().setCollapsed(false)
    revealSliders([id])
  }
  const value = valueText({ ...slider, value: drivenValue(slider), toggle: undefined })
  return (
    <Tooltip content={`This follows ${slider.label} in Tuning. Click to show it there.`}>
      <button
        type="button"
        onClick={show}
        data-testid="followed-param"
        className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-dashed border-line px-1.5 text-left text-xs text-fg-muted hover:border-line-strong hover:bg-hover hover:text-fg"
      >
        <SlidersHorizontal size={11} strokeWidth={2} aria-hidden className="shrink-0 text-accent-hover/80" />
        <span className="min-w-0 flex-1 truncate">
          Follows <span className="text-fg">{slider.label}</span> in Tuning
        </span>
        {value ? <span className="shrink-0 text-fg tabular-nums">{value}</span> : null}
      </button>
    </Tooltip>
  )
}
