/** How card statuses and colors look. Status is always icon + word, never color alone. */
import { CircleCheck, CircleDashed, CircleDot, Hammer, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { BOARD_STATUSES, STATUS_INFO, type BoardStatus, type CardColor } from '@shared/board'
import { cn } from '@/lib/cn'

export const STATUS_ICONS: Record<BoardStatus, LucideIcon> = {
  idea: CircleDashed,
  ready: CircleDot,
  building: Hammer,
  built: CircleCheck,
  changes: TriangleAlert,
}

/** Text color class per status (icons and labels). */
export const STATUS_TEXT: Record<BoardStatus, string> = {
  idea: 'text-fg-subtle',
  ready: 'text-info',
  building: 'text-accent-hover',
  built: 'text-success',
  changes: 'text-warning',
}

/** Soft background per status (pills). */
export const STATUS_FILL: Record<BoardStatus, string> = {
  idea: 'bg-hover',
  ready: 'bg-info-soft',
  building: 'bg-accent-soft',
  built: 'bg-success-soft',
  changes: 'bg-warning-soft',
}

/** Short labels for tight spots (card footers); the full label is in STATUS_INFO. */
export const STATUS_SHORT: Record<BoardStatus, string> = {
  idea: 'Idea',
  ready: 'Ready',
  building: 'Building',
  built: 'Built',
  changes: 'Needs changes',
}

/** Keys 1-5 set these statuses on the selected cards. */
export const STATUS_KEYS: Record<string, BoardStatus> = Object.fromEntries(BOARD_STATUSES.map((s, i) => [String(i + 1), s]))

export function StatusPill({ status, size = 'sm', className }: { status: BoardStatus; size?: 'xs' | 'sm'; className?: string }) {
  const Icon = STATUS_ICONS[status]
  return (
    <span
      className={cn(
        'inline-flex min-w-0 shrink-0 items-center gap-1 rounded-full font-medium',
        size === 'xs' ? 'h-[18px] px-1.5 text-2xs' : 'h-5 px-2 text-xs',
        STATUS_FILL[status],
        STATUS_TEXT[status],
        className,
      )}
    >
      <Icon size={size === 'xs' ? 11 : 12} strokeWidth={2} aria-hidden className="shrink-0" />
      <span className="truncate">{size === 'xs' ? STATUS_SHORT[status] : STATUS_INFO[status].label}</span>
    </span>
  )
}

/** CSS color of a card / section color name (see board.css). */
export const colorVar = (color: CardColor) => `var(--board-${color})`

export const COLOR_LABELS: Record<CardColor, string> = {
  gray: 'Gray',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
}
