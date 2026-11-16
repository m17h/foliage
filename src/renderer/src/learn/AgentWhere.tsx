/**
 * The AI panel teaches too. Before anything is asked it suggests requests
 * that fit the project and the selection; after each turn that changed the
 * scene it says where the new things live and how to change them by hand,
 * with a click that goes there. The scene is remembered when a turn starts
 * and compared when it ends (changes.ts).
 */
import { useMemo } from 'react'
import { ArrowUpRight, MousePointerClick } from 'lucide-react'
import { create } from 'zustand'
import type { SceneDoc } from '@shared/scene'
import { isEmptyWorld } from '@shared/scene-ops'
import { kindForGravity } from '@/characters2d/playable'
import { agentStore, type AgentThread } from '@/store/agent'
import { editorStore } from '@/store/editor'
import { sceneStore, useSceneStore } from '@/store/scene'
import { shellStore } from '@/shell/shell-store'
import { whereItLives, type WhereLine } from './changes'
import { attacksOf, selectedKind, suggestRequests, type GameKind } from './suggest'
import { findTarget, pointAt } from './Tour'

// --- what each turn made ---------------------------------------------------------------------------

interface TurnState {
  /** Lines by the id of the user message that started the turn. */
  lines: Record<string, WhereLine[]>
}

export const useTurnLines = create<TurnState>(() => ({ lines: {} }))

const lastUserId = (thread: AgentThread) => {
  for (let i = thread.items.length - 1; i >= 0; i--) if (thread.items[i]!.kind === 'user') return thread.items[i]!.id
  return null
}

const started = new Map<string, { doc: SceneDoc | null; user: string | null }>()

agentStore.subscribe((state, previous) => {
  for (const thread of state.threads) {
    const was = previous.threads.find((t) => t.id === thread.id)
    if (thread.running && !was?.running) started.set(thread.id, { doc: sceneStore.getState().doc, user: lastUserId(thread) })
    if (!thread.running && was?.running) {
      const start = started.get(thread.id)
      started.delete(thread.id)
      if (!start?.user) continue
      const lines = whereItLives(start.doc, sceneStore.getState().doc)
      if (lines.length) useTurnLines.setState((s) => ({ lines: { ...s.lines, [start.user!]: lines } }))
    }
  }
})

/** Takes the person to where a thing lives: selects it, shows the inspector, points at its card. */
export function goTo(line: WhereLine): void {
  if (shellStore.getState().screen !== 'world') shellStore.getState().setScreen('world')
  editorStore.getState().setPanelVisible('inspector', true)
  if (line.section === 'Objects') {
    editorStore.getState().setPanelVisible('hierarchy', true)
    pointAt('[data-dock-region=hierarchy]', 'Everything the AI made is listed here: select one to change it.')
    return
  }
  sceneStore.getState().select(line.entityId ? [line.entityId] : [])
  void (async () => {
    // The inspector mounts the selection a frame later.
    for (let i = 0; i < 30 && !findTarget(`text:${line.section}`); i++) await new Promise((r) => requestAnimationFrame(r))
    pointAt(`text:${line.section}`, 'Here: everything the AI set can be changed by hand.')
  })()
}

/** After a turn: one quiet line per thing made, each a way to it. */
export function WhereItLives({ thread }: { thread: AgentThread }) {
  const user = lastUserId(thread)
  const lines = useTurnLines((s) => (user ? s.lines[user] : undefined))
  if (thread.running || !lines?.length) return null
  return (
    <div className="mt-3 flex flex-col gap-1 rounded-md border border-line bg-raised/60 px-2.5 py-2" data-testid="where-it-lives">
      <span className="text-2xs font-medium text-fg-subtle select-none">Yours to change by hand</span>
      {lines.map((line, i) => (
        <button key={i} type="button" onClick={() => goTo(line)} className="group/where flex items-start gap-1.5 rounded-sm text-left text-xs text-fg-muted transition-colors hover:text-fg">
          <MousePointerClick size={12} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-fg-faint group-hover/where:text-accent" />
          <span className="min-w-0">{line.text}</span>
        </button>
      ))}
    </div>
  )
}

// --- suggestions ---------------------------------------------------------------------------------

/** Requests that fit the open project and selection (suggest.ts). */
export function useSuggestions(): string[] {
  const doc = useSceneStore((s) => s.doc)
  const selected = useSceneStore((s) => s.selection[s.selection.length - 1] ?? null)
  return useMemo(() => {
    if (!doc) return []
    const kind: GameKind = doc.mode === '2d' ? kindForGravity(doc.gravity) : '3d'
    const entity = selected ? doc.entities.find((e) => e.id === selected) : undefined
    const hasPlayer = doc.entities.some((e) => selectedKind(e.components as Record<string, unknown>) === 'player')
    return suggestRequests({
      kind,
      empty: isEmptyWorld(doc),
      hasPlayer,
      hasTerrain: doc.entities.some((e) => e.components.terrain),
      selection: entity ? { name: entity.name, kind: selectedKind(entity.components as Record<string, unknown>), attacks: attacksOf(entity.components as Record<string, unknown>) } : null,
    })
  }, [doc, selected])
}

export function SuggestionButton({ text, onPick }: { text: string; onPick(text: string): void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(text)}
      className="group/ex flex min-h-8 items-center gap-2 rounded-md border border-line bg-raised px-2.5 py-1.5 text-left text-sm text-fg-muted transition-colors duration-100 ease-out hover:border-line-strong hover:bg-hover hover:text-fg"
    >
      <span className="min-w-0 flex-1">{text}</span>
      <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-faint opacity-0 transition-opacity duration-100 group-hover/ex:opacity-100" />
    </button>
  )
}
