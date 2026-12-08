/**
 * The object menu of the paused game: a right click on the game, or the
 * name in the edit bar. What applies to what is selected (an object of the
 * scene, one the game made, a piece of the game's UI); every item is one
 * the rest of the editor has too, with the same words and keys.
 */
import { ArrowUpToLine, Code2, CopyPlus, Crosshair, MapPin, ScanSearch, Sparkles, Trash2 } from 'lucide-react'
import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui'
import { findEntity } from '@shared/scene-ops'
import { runCommand, shortcutOf } from '@/shell/commands'
import { useSceneStore } from '@/store/scene'
import { askAboutSelection, madeAt, movedTo, selectMaker, startHere, viewCodeAt } from './actions'
import { getPauseEditHandle } from './handle'
import { usePauseEdit } from './store'
import { usePlayStore } from '@/store/play'
import { toggleBackdrop } from '@/world/commands'

/** The code file of an object's first behavior that has one (View code). */
function behaviorSource(behaviors: readonly { name: string; source?: string }[], names: readonly string[]): string | null {
  for (const name of names) {
    const source = behaviors.find((b) => b.name === name)?.source
    if (source) return source
  }
  return null
}

export function ObjectMenuItems() {
  const selection = useSceneStore((s) => s.selection)
  const doc = useSceneStore((s) => s.doc)
  const spawned = usePauseEdit((s) => s.spawned)
  const ui = usePauseEdit((s) => s.ui)
  const behaviors = usePlayStore((s) => s.behaviors)
  const primaryId = selection[selection.length - 1] ?? null
  const primary = primaryId && doc ? findEntity(doc, primaryId) : undefined
  const parent = primary?.parent && doc ? findEntity(doc, primary.parent) : undefined
  const moved = selection.some((id) => movedTo(id) !== null)
  const guessed = usePauseEdit((s) => (primaryId ? s.backdrops[primaryId] === true : false))
  const ask = (
    <DropdownMenuItem icon={Sparkles} onSelect={() => void askAboutSelection()} data-testid="pause-menu-ask">
      Ask AI about this
    </DropdownMenuItem>
  )

  if (ui) {
    return (
      <>
        <DropdownMenuLabel>{ui.label}</DropdownMenuLabel>
        {ask}
      </>
    )
  }

  if (spawned) {
    const maker = spawned.madeBy?.by
    return (
      <>
        <DropdownMenuLabel>{spawned.name} · made while playing</DropdownMenuLabel>
        {maker ? (
          <DropdownMenuItem icon={Crosshair} onSelect={() => selectMaker(spawned)}>
            Select {maker.entityName || 'its maker'}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem icon={ScanSearch} shortcut={shortcutOf('view.frameSelection')} onSelect={() => getPauseEditHandle()?.frameSelection()}>
          Look at it
        </DropdownMenuItem>
        <DropdownMenuItem icon={Code2} onSelect={() => void madeAt(spawned.madeBy).then(viewCodeAt)}>
          View code
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {ask}
      </>
    )
  }

  if (!primary) return <DropdownMenuLabel>Nothing selected</DropdownMenuLabel>
  const source = behaviorSource(behaviors, Object.keys(primary.components.behaviors ?? {}))
  // Marked in the scene file, or (unmarked) the game found it covers most of the view.
  const flag = (primary.components as Record<string, unknown>).backdrop
  const backdrop = flag === true || (flag !== false && guessed)
  return (
    <>
      <DropdownMenuLabel>{selection.length === 1 ? primary.name : `${selection.length} objects`}</DropdownMenuLabel>
      {parent ? (
        <DropdownMenuItem icon={ArrowUpToLine} onSelect={() => useSceneStore.getState().select(parent.id, 'replace')}>
          Select {parent.name}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem icon={CopyPlus} shortcut={shortcutOf('edit.duplicate')} onSelect={() => runCommand('edit.duplicate')}>
        Duplicate
      </DropdownMenuItem>
      <DropdownMenuItem icon={Trash2} danger shortcut={shortcutOf('edit.delete')} onSelect={() => runCommand('edit.delete')}>
        Delete
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {moved ? (
        <DropdownMenuItem icon={MapPin} onSelect={() => startHere(selection)} data-testid="pause-menu-start-here">
          Start here
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem icon={ScanSearch} shortcut={shortcutOf('view.frameSelection')} onSelect={() => getPauseEditHandle()?.frameSelection()}>
        Look at it
      </DropdownMenuItem>
      {source ? (
        <DropdownMenuItem icon={Code2} onSelect={() => viewCodeAt(source)}>
          View code
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuCheckboxItem checked={backdrop} onCheckedChange={(on) => toggleBackdrop(selection, on === true)} data-testid="pause-menu-backdrop">
        Backdrop (clicks go through)
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      {ask}
    </>
  )
}
