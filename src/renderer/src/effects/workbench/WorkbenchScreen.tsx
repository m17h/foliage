/**
 * The effect workbench (the `effect` screen, shell/screens.tsx): one effect on
 * its own, beside the agent panel. Opened from Assets (double-click an
 * effect), the effect picker ("Open in workbench") and the inspector's
 * Particles section.
 *
 * Layout: header (the effect, where it lives, undo and redo, Close); the
 * parts on the left (PartsList); the stage in the middle (WorkbenchStage);
 * every setting of the selected part, or of the whole effect, on the right
 * (SettingsPanel).
 *
 * Changes go to the effect's file as they are made (effect-files.ts): live in
 * the scene and a running game, one undo step each (the world's Ctrl+Z),
 * kept for Claude as set by hand. A built-in becomes the project's own copy
 * at the first change; the header then offers it to the objects in the scene
 * that still play the built-in.
 */
import { useEffect, useMemo, useRef } from 'react'
import { Flame, Redo2, Sparkles, TriangleAlert, Undo2 } from 'lucide-react'
import { isBuiltinEffect } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import { effectUsers } from '@shared/effects/edit'
import { Button, EmptyState, ICON_STROKE, IconButton, Spinner, Tooltip, toast, Collapse } from '@/components/ui'
import { HelpButton } from '@/learn/HelpButton'
import { shortcutOf } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useSceneStore } from '@/store/scene'
import { useTerrainStore, worldUndoTarget } from '@/terrain/store'
import { openEffectPicker } from '../EffectPicker'
import { pointObjectsAt } from '../effect-files'
import { useWorkbenchEffect, type WorkbenchEffect } from './edit'
import { PartsList } from './PartsList'
import { SettingsPanel } from './SettingsPanel'
import { useWorkbench, workbenchStore } from './store'
import { WorkbenchStage } from './WorkbenchStage'
import { MyEffectsMenu } from '../MyEffectsUi'

export function WorkbenchScreen() {
  const rootRef = useRef<HTMLDivElement>(null)
  const target = useWorkbench((s) => s.target)
  const effect = useWorkbenchEffect()

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  // "Hold to see before" compares with the effect as it was when the workbench opened.
  useEffect(() => {
    if (target && !target.before && effect?.raw) workbenchStore.getState().setBefore(effect.raw)
  }, [target, effect?.raw])

  return (
    <div ref={rootRef} tabIndex={-1} role="region" aria-label={effect?.doc ? `Effect workbench: ${effect.doc.name}` : 'Effect workbench'} className="flex h-full flex-col border-r border-line bg-panel outline-none" data-testid="effect-workbench">
      {!target || !effect ? (
        <>
          <Header effect={null} />
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              icon={Flame}
              title="No effect open"
              description="Open an effect from Assets, from the effect picker, or from an object’s Particles in the inspector."
              action={
                <Button size="sm" variant="primary" icon={Sparkles} onClick={() => openEffectPicker((ref) => ref && workbenchStore.getState().open(ref), { title: 'Open an effect in the workbench', description: 'Built-in effects become your own copy when you change them.' })}>
                  Choose an effect…
                </Button>
              }
            />
          </div>
        </>
      ) : !effect.doc ? (
        <>
          <Header effect={effect} />
          <div className="flex flex-1 items-center justify-center p-8">
            {effect.loading && !effect.error ? (
              <Spinner label="Reading the effect" />
            ) : (
              <div className="flex max-w-md flex-col items-center gap-3 text-center">
                <TriangleAlert size={24} strokeWidth={1.5} aria-hidden className="text-warning" />
                <p className="text-md font-semibold text-fg">This effect file cannot be read</p>
                <p className="text-sm whitespace-pre-wrap text-fg-muted selectable">
                  {effect.ref}: {effect.error ?? 'It could not be read.'}
                </p>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" variant="accent" icon={Sparkles} onClick={() => draftAgentRequest(`The effect file ${effect.ref} cannot be read: ${effect.error ?? ''} Please fix it, keeping what it was meant to look like.`)}>
                    Fix with AI
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => shellStore.getState().setScreen('world')}>
                    Close
                  </Button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <Header effect={effect} />
          <CopyBanner effect={effect} />
          <div className="flex min-h-0 flex-1">
            <PartsList effect={effect} />
            <WorkbenchStage effect={effect} />
            <SettingsPanel effect={effect} />
          </div>
        </>
      )}
    </div>
  )
}

function useWorldUndo() {
  // Re-render when any history moves.
  useSceneStore((s) => s.past.length + s.future.length * 1000)
  useTerrainStore((s) => s.past.length + s.future.length * 1000)
  useSceneStore((s) => s.doc)
  return worldUndoTarget()
}

function Header({ effect }: { effect: WorkbenchEffect | null }) {
  const undo = useWorldUndo()
  const builtin = !!effect && effect.builtin
  const name = effect?.doc?.name ?? (effect ? (effect.ref.split('/').pop()?.replace(/\.effect\.json$/i, '') ?? effect.ref) : 'Effect workbench')
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
      <Flame size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-warning" />
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="truncate text-md font-semibold text-fg" data-testid="workbench-title">
          {name}
        </h2>
        <HelpButton topic="place.workbench" quiet={false} />
        {effect ? <span className="truncate text-xs text-fg-subtle">{builtin ? 'Built-in: your first change makes your own copy' : effect.ref}</span> : null}
      </div>
      <span className="flex-1" />
      {/* Keep it for every project, or share it as one file (effects/my-effects.ts). */}
      {effect?.doc ? <MyEffectsMenu effect={effect.ref} name={effect.doc.name} /> : null}
      <IconButton label={undo.undoLabel ? `Undo ${undo.undoLabel}` : 'Nothing to undo'} icon={Undo2} shortcut={shortcutOf('edit.undo')} disabled={!undo.canUndo} onClick={() => undo.undo()} />
      <IconButton label={undo.redoLabel ? `Redo ${undo.redoLabel}` : 'Nothing to redo'} icon={Redo2} shortcut={shortcutOf('edit.redo')} disabled={!undo.canRedo} onClick={() => undo.redo()} />
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <Tooltip content="Back to the world (your changes are saved as you go)" shortcut="Esc">
        <Button size="sm" variant="ghost" onClick={() => shellStore.getState().setScreen('world')} data-testid="workbench-close">
          Close
        </Button>
      </Tooltip>
    </header>
  )
}

/** After a built-in became the project's own copy here: the scene's objects that still play the built-in can switch to it. */
function CopyBanner({ effect }: { effect: WorkbenchEffect }) {
  const target = useWorkbench((s) => s.target)
  const entities = useSceneStore((s) => s.doc?.entities)
  const from = target?.copiedFrom ?? null
  const users = useMemo(() => (from && entities ? effectUsers(entities, from) : []), [from, entities])
  const builtinName = from ? (builtinEffect(from.slice(8))?.name ?? from) : ''
  return (
    <Collapse open={!!from && !isBuiltinEffect(effect.ref) && users.length > 0}>
    <div role="status" className="flex min-h-9 shrink-0 items-center gap-2 border-b border-line bg-accent-soft px-4 py-1.5 text-xs text-fg" data-testid="workbench-copy-banner">
      <Sparkles size={13} strokeWidth={2} aria-hidden className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        Your own copy is in the project ({effect.ref}). {users.length === 1 ? 'One object' : `${users.length} objects`} in this scene still {users.length === 1 ? 'plays' : 'play'} the built-in {builtinName}.
      </span>
      <Button
        size="sm"
        variant="secondary"
        data-testid="workbench-use-copy"
        onClick={() => {
          pointObjectsAt(users, effect.ref, `Play my own ${builtinName.toLowerCase()} on ${users.length === 1 ? 'this object' : 'these objects'}`)
          workbenchStore.setState((s) => (s.target ? { target: { ...s.target, ids: [...new Set([...s.target.ids, ...users])] } } : {}))
          toast.success(users.length === 1 ? 'The object plays your copy now' : `${users.length} objects play your copy now`)
        }}
      >
        Use it on {users.length === 1 ? 'it' : 'them'}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => workbenchStore.setState((s) => (s.target ? { target: { ...s.target, copiedFrom: null } } : {}))}>
        Not now
      </Button>
    </div>
    </Collapse>
  )
}
