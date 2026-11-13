/**
 * The sprite sheet editor screen (`sprites` in `shell/screens.tsx`): shows
 * the file requested with `openSpriteEditor` in the shared screen host, so
 * the agent panel stays visible beside it and the user can ask the AI for
 * new art or animations and watch the sheet reload. Asks before discarding
 * unsaved changes when leaving the screen, switching files, closing or
 * replacing the project, or closing the window.
 */
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogContent } from '@/components/ui'
import { guardScreen, shellStore, type ScreenId } from '@/shell/shell-store'
import { guardProjectLeave } from '@/store/project'
import { sheetEditorHandle, useSpriteEditor } from './editor-store'
import type { SpriteEditorTarget } from './editor-store'
import { SheetEditor } from './editor/SheetEditor'
import { basename } from './sheet-model'

type Pending =
  | { kind: 'leave'; screen: ScreenId; focus: string | null }
  | { kind: 'switch'; target: SpriteEditorTarget }
  /** The project is closing or being replaced, or the window is closing: resolve(true) lets it go ahead. */
  | { kind: 'project'; resolve(proceed: boolean): void }

export function SpriteEditorHost() {
  const requested = useSpriteEditor((s) => s.target)
  const [shown, setShown] = useState<SpriteEditorTarget | null>(null)
  const [pending, setPendingState] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const pendingRef = useRef<Pending | null>(null)
  /** Replacing or dismissing a project question answers it "keep the project open". */
  const setPending = (next: Pending | null) => {
    const previous = pendingRef.current
    if (previous?.kind === 'project' && previous !== next) previous.resolve(false)
    pendingRef.current = next
    setPendingState(next)
  }

  // Follow open requests; ask first when the open file has unsaved changes.
  useEffect(() => {
    if (!requested) return
    if (shown && requested.request === shown.request) return
    if (shown && requested.path === shown.path) {
      setShown(requested)
      return
    }
    if (shown && sheetEditorHandle.current?.dirty) setPending({ kind: 'switch', target: requested })
    else setShown(requested)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested])

  // Leaving the screen (Close, Escape, the screen switcher, Play...) asks first when there are unsaved changes.
  useEffect(
    () =>
      guardScreen('sprites', (screen, focus) => {
        if (!sheetEditorHandle.current?.dirty) return true
        setPending({ kind: 'leave', screen, focus })
        return false
      }),
    [],
  )

  // Closing or replacing the project (or the window) asks too; Save writes to this project before it goes.
  useEffect(
    () =>
      guardProjectLeave({
        pending: () => !!sheetEditorHandle.current?.dirty,
        confirm: () => new Promise<boolean>((resolve) => setPending({ kind: 'project', resolve })),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // Unmounted when the screen closes: forget the file.
  useEffect(
    () => () => {
      const open = pendingRef.current
      if (open?.kind === 'project') open.resolve(false)
      sheetEditorHandle.current = null
      useSpriteEditor.getState().close()
    },
    [],
  )

  const finish = (target: Pending) => {
    pendingRef.current = null
    setPendingState(null)
    if (target.kind === 'leave') shellStore.getState().setScreen(target.screen, target.focus, { force: true })
    else if (target.kind === 'project') target.resolve(true)
    else setShown(target.target)
  }

  return (
    <>
      {shown ? (
        <div role="region" aria-label={`Sprite sheet editor: ${basename(shown.path)}`} className="h-full border-r border-line">
          <SheetEditor
            key={shown.path}
            path={shown.path}
            entityIds={shown.entityIds}
            onClose={() => shellStore.getState().setScreen('world')}
            handleRef={sheetEditorHandle}
          />
        </div>
      ) : null}
      <Dialog open={pending !== null} onOpenChange={(open) => !open && !busy && setPending(null)}>
        <DialogContent
          title="Save your changes?"
          description={
            pending?.kind === 'switch'
              ? `You changed the sheet you are editing. Save it before opening ${basename(pending.target.path)}?`
              : pending?.kind === 'project'
                ? 'You changed this sprite sheet. Save it before closing?'
                : 'You changed this sprite sheet. Save it before closing the editor?'
          }
          size="sm"
          footer={
            <>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setPending(null)}>
                Cancel
              </Button>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => pending && finish(pending)}>
                Don’t save
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                onClick={async () => {
                  if (!pending) return
                  setBusy(true)
                  try {
                    if (await sheetEditorHandle.current?.save()) finish(pending)
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Save
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  )
}
