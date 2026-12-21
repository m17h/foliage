/** "Point": click something in the game, the world or a panel to name it in the message. */
import { SquareMousePointer } from 'lucide-react'
import { Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { togglePointing, usePointing } from './point-mode'

export function PointButton() {
  const on = usePointing((s) => s.on)
  return (
    <Tooltip content={on ? 'Stop pointing' : 'Point at something in your game to show the AI what you mean. Pauses a running game. Or type @ and a name'} shortcut={on ? 'Esc' : 'F8'}>
      <button type="button" aria-pressed={on} data-testid="point-button" data-point-button="" onClick={togglePointing}
        className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border px-1.5 text-2xs font-medium transition-colors duration-100', on ? 'border-accent-line bg-accent-soft text-accent-hover' : 'border-line-strong bg-raised text-fg-muted hover:border-accent-line hover:bg-accent-soft hover:text-fg')}>
        <SquareMousePointer size={12} strokeWidth={1.75} aria-hidden />
        Point at something
      </button>
    </Tooltip>
  )
}
