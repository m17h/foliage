/**
 * "Show screen filters" for the view button's menu and View › Viewport: shown
 * only when the project has screen filters (filters/view.ts says why the
 * editing view leaves them out by default).
 */
import { DropdownMenuCheckboxItem, Tooltip } from '@/components/ui'
import { useFiltersStore } from './store'
import { SHOW_FILTERS_HINT, useFiltersView } from './view'

export function ScreenFiltersMenuItem({ disabled }: { disabled?: boolean }) {
  const show = useFiltersView((s) => s.show)
  const any = useFiltersStore((s) => s.connected && s.filters.length > 0)
  if (!any) return null
  return (
    <Tooltip content={SHOW_FILTERS_HINT} side="right">
      <DropdownMenuCheckboxItem
        checked={show}
        disabled={disabled}
        data-testid="view-screen-filters"
        onCheckedChange={(on) => useFiltersView.getState().setShow(on === true)}
        onSelect={(event) => event.preventDefault()}
      >
        Show screen filters
      </DropdownMenuCheckboxItem>
    </Tooltip>
  )
}
