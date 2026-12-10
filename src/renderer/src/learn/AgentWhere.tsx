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
import { stampOrigin } from '@/store/history-stamp'
import { sceneStore, useSceneStore } from '@/store/scene'
import { shellStore } from '@/shell/shell-store'
import { whereItLives, type WhereLine } from './changes'
import { describeSelection, hasPlayer, suggestRequests, type GameKind } from './suggest'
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

const started = new Map<string, { doc: SceneDoc | null; user: string | null; shared: boolean }>()

/** Objects of the open scene the reply's own steps made or changed (another conversation may have worked in it too). */
function changedInReply(turnId: string | null): Set<string> {
  const { past, doc } = sceneStore.getState()
  const ids = new Set<string>()
  past.forEach((step, i) => {
    if (!turnId || stampOrigin(step.stamp)?.reply !== turnId) return
    const before = new Set(step.doc.entities)
    for (const entity of (past[i + 1]?.doc ?? doc)?.entities ?? []) if (!before.has(entity)) ids.add(entity.id)
  })
  return ids
}

agentStore.subscribe((state, previous) => {
  if (state.threads === previous.threads) return
  const working = state.threads.filter((t) => t.running).length
  if (working > 1) for (const start of started.values()) start.shared = true
  for (const thread of state.threads) {
    const was = previous.threads.find((t) => t.id === thread.id)
    if (thread.running && !was?.running) started.set(thread.id, { doc: sceneStore.getState().doc, user: lastUserId(thread), shared: working > 1 })
    if (!thread.running && was?.running) {
      const start = started.get(thread.id)
      started.delete(thread.id)
      if (!start?.user) continue
      const mine = start.shared ? changedInReply(was.turnId) : null
      const lines = whereItLives(start.doc, sceneStore.getState().doc, mine ? 100 : undefined).filter((line) => !mine || (line.entityId !== null && mine.has(line.entityId))).slice(0, 3)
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
  const selection = useSceneStore((s) => s.selection)
  return useMemo(() => {
    if (!doc) return []
    const kind: GameKind = doc.mode === '2d' ? kindForGravity(doc.gravity) : '3d'
    const entities = doc.entities as unknown as { id: string; name: string; components: Record<string, unknown> }[]
    const selected = selection.map((id) => entities.find((e) => e.id === id)).filter((e) => e !== undefined)
    return suggestRequests({
      kind,
      empty: isEmptyWorld(doc),
      hasPlayer: hasPlayer(entities),
      hasTerrain: doc.entities.some((e) => e.components.terrain),
      selection: describeSelection(selected),
    })
  }, [doc, selection])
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
