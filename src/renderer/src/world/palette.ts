/** Find (Mod+K) rows for things world building can add: starter kit pieces and the project's reusable objects. */
import { Boxes, Package, type LucideIcon } from 'lucide-react'
import { KIT_ITEMS } from '@shared/objects/kit'
import { objectLibrary } from './library'
import { chooseAdd } from '@/shell/AddMenu'

export interface WorldPaletteRow {
  id: string
  label: string
  where: string
  keywords?: string
  icon?: LucideIcon
  group: string
  run: () => void
}

export function worldPaletteRows(): WorldPaletteRow[] {
  const rows: WorldPaletteRow[] = KIT_ITEMS.map((k) => ({
    id: `add:${k.path}`,
    label: `Add ${k.name.toLowerCase()}`,
    where: 'Add menu, Reusable objects',
    keywords: `starter kit reusable object ${k.keywords}`,
    icon: Package,
    group: 'Add to the scene',
    run: () => chooseAdd(`object:${k.path}`),
  }))
  for (const [path, doc] of Object.entries(objectLibrary.getState().docs)) {
    if (path.startsWith('assets/objects/kit/')) continue
    rows.push({ id: `add:${path}`, label: `Add ${doc.name}`, where: 'Add menu, Reusable objects', keywords: `reusable object copy ${doc.description ?? ''}`, icon: Boxes, group: 'Add to the scene', run: () => chooseAdd(`object:${path}`) })
  }
  return rows
}
