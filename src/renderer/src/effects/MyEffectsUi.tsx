/**
 * The hand controls of My effects (my-effects.ts), shared by the effect
 * picker, the workbench, the inspector and Assets:
 *
 *   - `MyEffectsDialogs`: "Replace it or keep both?" when a name is in use,
 *     and renaming; mounted once with the picker;
 *   - `EffectCardMenu`: the "…" menu on a picker card (save to my effects,
 *     export; for a saved one: open in the workbench, rename, export, show in
 *     folder, remove);
 *   - `MyEffectsMenu`: the same for the effect open in the workbench;
 *   - `MyEffectsGroupActions` and `MyEffectsEmpty`: the picker's My effects
 *     heading (Import…, the folder) and what it says while there are none.
 */
import { useEffect, useState } from 'react'
import { Bookmark, BookmarkPlus, Flame, FolderOpen, Import, MoreHorizontal, Pencil, Trash2, Upload } from 'lucide-react'
import type { MyEffectInfo } from '@shared/effects/my-effects'
import {
  Button,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
} from '@/components/ui'
import {
  exportEffectFile,
  importIntoMyEffects,
  refreshMyEffects,
  removeMyEffect,
  renameMyEffect,
  revealMyEffect,
  saveToMyEffects,
  startRenameMyEffect,
  putMyEffectInProject,
  useMyEffects,
} from './my-effects'
import { openEffectWorkbench } from './workbench/store'

/** The questions My effects asks: a name in use (replace or keep both), and a new name. */
export function MyEffectsDialogs() {
  const asking = useMyEffects((s) => s.asking)
  const renaming = useMyEffects((s) => s.renaming)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (renaming) setName(renaming.name)
  }, [renaming])
  const closeRename = () => useMyEffects.setState({ renaming: null })
  const rename = async () => {
    if (!renaming || !name.trim()) return
    setBusy(true)
    const done = await renameMyEffect(renaming.id, name.trim())
    setBusy(false)
    if (done) closeRename()
  }
  return (
    <>
      <Dialog open={!!asking} onOpenChange={(open) => (open ? null : asking?.answer(null))}>
        {asking ? (
          <DialogContent
            size="sm"
            title={`“${asking.existing.name}” is in my effects already`}
            description="Replace the saved one with this one, or keep both: this one is then saved with a number after its name."
            data-testid="my-effects-clash"
            footer={
              <>
                <Button variant="ghost" onClick={() => asking.answer(null)}>
                  Cancel
                </Button>
                <Button variant="secondary" onClick={() => asking.answer('keep-both')} data-testid="my-effects-keep-both">
                  Keep both
                </Button>
                <Button variant="primary" onClick={() => asking.answer('replace')} data-testid="my-effects-replace">
                  Replace
                </Button>
              </>
            }
          />
        ) : null}
      </Dialog>
      <Dialog open={!!renaming} onOpenChange={(open) => (open ? null : closeRename())}>
        {renaming ? (
          <DialogContent
            size="sm"
            title="Rename in my effects"
            description="Projects that use it keep the name they have."
            footer={
              <>
                <Button variant="ghost" onClick={closeRename}>
                  Cancel
                </Button>
                <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void rename()} data-testid="my-effects-rename-ok">
                  Rename
                </Button>
              </>
            }
          >
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void rename()
              }}
            >
              <Input size="lg" value={name} maxLength={80} aria-label="Name" onChange={(event) => setName(event.target.value)} />
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  )
}

/** Copies a saved effect into the project, then opens that copy in the workbench. */
async function openSavedInWorkbench(info: MyEffectInfo, ids: readonly string[], before?: () => void): Promise<void> {
  const path = await putMyEffectInProject(info.id, { quiet: true })
  if (!path) return
  before?.()
  openEffectWorkbench(path, { ids: [...ids] })
}

/** Menu items for a saved effect: open in the workbench, rename, export, show in folder, remove. */
function SavedItems({ info, onLeave }: { info: MyEffectInfo; onLeave?: () => void }) {
  return (
    <>
      <DropdownMenuItem icon={Flame} onSelect={() => void openSavedInWorkbench(info, [], onLeave)}>
        Open in workbench
      </DropdownMenuItem>
      <DropdownMenuItem icon={Pencil} onSelect={() => startRenameMyEffect(info)}>
        Rename…
      </DropdownMenuItem>
      <DropdownMenuItem icon={Upload} onSelect={() => void exportEffectFile({ id: info.id })}>
        Export as a file…
      </DropdownMenuItem>
      <DropdownMenuItem icon={FolderOpen} onSelect={() => revealMyEffect(info.id)}>
        Show in folder
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem icon={Trash2} danger onSelect={() => void removeMyEffect(info)} data-testid="my-effects-remove">
        Remove from my effects
      </DropdownMenuItem>
    </>
  )
}

/** The "…" menu of a picker card: a built-in or project effect, or a saved one (`info`). */
export function EffectCardMenu({ effect, info, onLeave, className }: { effect: string; info?: MyEffectInfo; onLeave?: () => void; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="More" icon={MoreHorizontal} variant="subtle" tooltipSide="bottom" className={className} data-testid="effect-card-menu" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {info ? (
          <SavedItems info={info} onLeave={onLeave} />
        ) : (
          <>
            <DropdownMenuItem icon={BookmarkPlus} onSelect={() => void saveToMyEffects(effect)} data-testid="effect-card-save-mine">
              Save to my effects
            </DropdownMenuItem>
            <DropdownMenuItem icon={Upload} onSelect={() => void exportEffectFile({ ref: effect })}>
              Export as a file…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The saved effect this one most likely is (saved from this file, or with its name). */
function savedMatch(list: readonly MyEffectInfo[], ref: string, name: string | null): MyEffectInfo | null {
  return list.find((e) => e.source?.path === ref) ?? (name ? (list.find((e) => e.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null) : null)
}

/** The workbench's My effects menu for the effect it shows: save, export, and for the saved one: rename, show in folder, remove. */
export function MyEffectsMenu({ effect, name }: { effect: string; name: string | null }) {
  const list = useMyEffects((s) => s.list)
  useEffect(() => void refreshMyEffects(), [])
  const saved = savedMatch(list, effect, name)
  return (
    <DropdownMenu onOpenChange={(open) => (open ? void refreshMyEffects() : undefined)}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" icon={saved ? Bookmark : BookmarkPlus} data-testid="workbench-my-effects">
          My effects
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem icon={BookmarkPlus} onSelect={() => void saveToMyEffects(effect)} data-testid="workbench-save-mine">
          {saved ? 'Save to my effects again…' : 'Save to my effects'}
        </DropdownMenuItem>
        <DropdownMenuItem icon={Upload} onSelect={() => void exportEffectFile({ ref: effect })}>
          Export as a file…
        </DropdownMenuItem>
        {saved ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Pencil} onSelect={() => startRenameMyEffect(saved)}>
              Rename “{saved.name}” in my effects…
            </DropdownMenuItem>
            <DropdownMenuItem icon={FolderOpen} onSelect={() => revealMyEffect(saved.id)}>
              Show in folder
            </DropdownMenuItem>
            <DropdownMenuItem icon={Trash2} danger onSelect={() => void removeMyEffect(saved)}>
              Remove from my effects
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={FolderOpen} onSelect={() => revealMyEffect()}>
              Show my effects folder
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The picker's My effects heading actions: Import… and the folder. */
export function MyEffectsGroupActions() {
  return (
    <span className="flex items-center gap-0.5 normal-case tracking-normal">
      <IconButton label="Import an effect file into my effects…" icon={Import} size="sm" onClick={() => void importIntoMyEffects()} data-testid="my-effects-import" />
      <IconButton label="Show my effects folder" icon={FolderOpen} size="sm" onClick={() => revealMyEffect()} />
    </span>
  )
}

/** What the picker's My effects group says while there are none. */
export function MyEffectsEmpty() {
  return (
    <p className="flex items-center gap-2 rounded-md border border-dashed border-line px-3 py-2.5 text-xs text-fg-muted" data-testid="my-effects-empty">
      <BookmarkPlus size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
      Effects you save here can be used in every project. Choose Save to my effects in a card’s menu, in the workbench, or in the inspector.
    </p>
  )
}
