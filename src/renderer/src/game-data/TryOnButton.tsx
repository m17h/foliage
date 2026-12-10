/**
 * "Try on" on a row of game data that a showing inventory slot takes (a
 * helmet, a sword): opens a layered character of the project in the
 * character screen's Gear view wearing it (docs/design/2026-12-10-gear.md).
 */
import { useMemo } from 'react'
import { PersonStanding, Shirt } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui'
import { slotTakes, type DataRow, type InventoryKind } from '@shared/game-data/format'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { openCharacterEditor } from '@/panels/character/character-store'
import { tryOn } from '@/panels/character/gear/state'
import { characterStem } from '@/panels/character/model/paths'
import { inventoryEntries, useGameData } from './store'

export function TryOnButton({ tableId, row, name }: { tableId: string; row: DataRow; name: string }) {
  const files = useGameData((s) => s.files)
  const projectFiles = useProjectStore((s) => s.files)
  // The first slot that shows on characters and takes this row.
  const slot = useMemo(() => {
    for (const e of inventoryEntries(files)) for (const s of (e.doc as InventoryKind | null)?.slots ?? []) if (s.shows?.trim() && slotTakes(s, tableId, row)) return s
    return null
  }, [files, tableId, row])
  const characters = useMemo(() => getFileIndex(projectFiles).all.filter((n) => n.kind === 'file' && n.path.toLowerCase().endsWith('.rig.json')).map((n) => n.path).sort(), [projectFiles])
  if (!slot || !characters.length) return null
  const open = (path: string) => {
    tryOn(path, slot.id, `${tableId}/${row.id}`)
    openCharacterEditor(path)
  }
  if (characters.length === 1)
    return (
      <Button size="sm" variant="secondary" icon={Shirt} onClick={() => open(characters[0]!)}>
        Try on
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="secondary" icon={Shirt}>
          Try on
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Try {name} on</DropdownMenuLabel>
        {characters.slice(0, 20).map((path) => (
          <DropdownMenuItem key={path} icon={PersonStanding} onSelect={() => open(path)} description={path.slice(0, path.lastIndexOf('/'))}>
            {characterStem(path)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
