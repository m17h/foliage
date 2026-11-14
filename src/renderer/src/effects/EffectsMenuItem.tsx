/** View menu row: "Play effects" (every effect and the weather move in the editor). */
import { DropdownMenuCheckboxItem } from '@/components/ui'
import { effectsPreview } from './preview'

export function EffectsMenuItem({ disabled }: { disabled?: boolean }) {
  const all = effectsPreview((s) => s.all)
  return (
    <DropdownMenuCheckboxItem checked={all} disabled={disabled} onCheckedChange={(on) => effectsPreview.getState().setAll(on)} onSelect={(event) => event.preventDefault()}>
      Play effects
    </DropdownMenuCheckboxItem>
  )
}
