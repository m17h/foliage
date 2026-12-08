/**
 * The game's own UI in the paused game (G3, design §5): the piece under the
 * pointer gets a faint outline, the selected one an accent outline and its
 * name, as in Preview screens. Boxes come from the game (`pick`, `edit-hovered`,
 * `edit-ui-rect` while it is selected).
 *
 * The slot for chunk 4: moving and resizing UI parts on the game (corner
 * handle, drag to place, double-click to retype) plugs in here, reading
 * `pauseEditStore` (`ui`, `uiRect`) and writing through the stores of what it
 * changes (ScreenStyle params, a UI document, `uiPlace`). Everything else
 * (selection, inspector card, Ask AI) already works for UI hits.
 */
import type { UiRect } from '@shared/play'
import { cn } from '@/lib/cn'
import { usePauseEdit } from './store'

function Box({ rect, selected, label }: { rect: UiRect; selected: boolean; label?: string }) {
  return (
    <div
      aria-hidden
      className={cn('pointer-events-none absolute rounded-[3px]', selected ? 'shadow-[0_0_0_1.5px_var(--color-accent)]' : 'shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-accent)_55%,transparent)]')}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      data-testid={selected ? 'pause-ui-selected' : 'pause-ui-hover'}
    >
      {selected && label ? (
        <span className="absolute -top-6 left-0 max-w-56 truncate rounded-md bg-accent px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap text-white shadow-popover">{label}</span>
      ) : null}
      {selected ? <span className="absolute -right-1 -bottom-1 size-2 rounded-[2px] border border-accent bg-overlay" /> : null}
    </div>
  )
}

export function UiHandles() {
  const ui = usePauseEdit((s) => s.ui)
  const rect = usePauseEdit((s) => s.uiRect)
  const hover = usePauseEdit((s) => s.hover?.ui ?? null)
  const dragging = usePauseEdit((s) => s.dragging)
  const hoverRect = hover && (!ui || hover.label !== ui.label) ? hover.rect : null
  return (
    <>
      {hoverRect && !dragging ? <Box rect={hoverRect} selected={false} /> : null}
      {ui && rect ? <Box rect={rect} selected label={ui.label} /> : null}
    </>
  )
}
