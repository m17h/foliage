/**
 * The Console's Events view: what happened between the game's objects in
 * the current Play run (or the last one after Stop), one plain sentence
 * each: "Switch “Lever” on → Door “Gate”: open ✓", or ✗ with the reason a
 * link didn't work. Problems stand out and can be handed to the AI; names
 * select the object; filters narrow it to the selected object or to
 * problems. Entries come from the event trace (play/trace-store.ts).
 */
import { memo, useEffect, useMemo, useRef } from 'react'
import { ArrowDown, CircleAlert, CircleCheck, CircleX, Crosshair, Hash, Map as MapIcon, Play, Radio, SearchX, WandSparkles, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { traceFailed, traceParts, traceSentence, traceTime, type TraceEntry, type TraceRef } from '@shared/event-trace'
import { Button, EmptyState, ICON_STROKE, IconButton, SearchInput, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { runCommand, shortcutOf } from '@/shell/commands'
import { usePlayStore } from '@/store/play'
import { sceneStore, useSceneStore } from '@/store/scene'
import { useTraceStore } from '@/play/trace-store'
import { entityById } from '../inspector/edit'
import { countProblems, filterTrace } from './events-model'
import { useConsoleUi } from './console-store'
import { useVirtualList } from './useVirtualList'

const keyOf = (e: TraceEntry) => e.seq
const estimate = () => 25

function iconOf(e: TraceEntry): { icon: LucideIcon; tone: string; label: string } {
  if (traceFailed(e)) return { icon: e.kind === 'error' ? CircleAlert : CircleX, tone: 'text-danger', label: 'Didn’t work' }
  switch (e.kind) {
    case 'link': return { icon: CircleCheck, tone: 'text-success', label: 'Worked' }
    case 'emit': return { icon: Radio, tone: 'text-fg-subtle', label: 'Game event' }
    case 'scene': return { icon: MapIcon, tone: 'text-fg-subtle', label: 'Scene' }
    case 'counter': return { icon: Hash, tone: 'text-fg-subtle', label: 'Counter' }
    default: return { icon: Zap, tone: 'text-fg-subtle', label: 'Event' }
  }
}

/** The id of the object the "selected object only" filter follows (the primary selection). */
function useSelectedId(): string | null {
  return useSceneStore((s) => s.selection[s.selection.length - 1] ?? null)
}

// --- header -------------------------------------------------------------------------------

/** The Events view's filters, for the Console header. */
export function EventsFilters() {
  const selectedOnly = useConsoleUi((s) => s.eventsSelected)
  const problemsOnly = useConsoleUi((s) => s.eventsProblems)
  const query = useConsoleUi((s) => s.eventsQuery)
  const setFilter = useConsoleUi((s) => s.setEventsFilter)
  const problems = useTraceStore((s) => countProblems(s.entries))
  return (
    <div className="flex shrink-0 items-center gap-1">
      <IconButton
        label={selectedOnly ? 'Show every object' : 'Only the selected object'}
        icon={Crosshair}
        pressed={selectedOnly}
        onClick={() => setFilter({ eventsSelected: !selectedOnly })}
      />
      <Tooltip content={problemsOnly ? 'Show everything' : 'Only what didn’t work'}>
        <button
          type="button"
          aria-pressed={problemsOnly}
          aria-label={`Didn’t work: ${problems}`}
          onClick={() => setFilter({ eventsProblems: !problemsOnly })}
          className={cn(
            'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs tabular select-none',
            'transition-colors duration-100 ease-out hover:bg-hover',
            problemsOnly ? 'bg-active text-fg' : 'text-fg-muted',
          )}
        >
          <CircleX size={13} strokeWidth={ICON_STROKE} aria-hidden className={problems ? 'text-danger' : 'text-fg-faint'} />
          <span className="hidden @min-[600px]:inline">{problems > 999 ? '999+' : problems}</span>
        </button>
      </Tooltip>
      <span aria-hidden className="mx-1 hidden h-4 w-px shrink-0 bg-line @min-[600px]:block" />
      <SearchInput
        value={query}
        onValueChange={(eventsQuery) => setFilter({ eventsQuery })}
        placeholder="Search"
        aria-label="Search events"
        className="w-18 @min-[600px]:w-32 @min-[720px]:w-44"
      />
    </div>
  )
}

// --- rows ---------------------------------------------------------------------------------

function ObjectName({ refTo }: { refTo: TraceRef }) {
  const exists = useSceneStore((s) => entityById(s.doc, refTo.id) !== undefined)
  const label = `“${refTo.name || refTo.id}”`
  if (!exists) return <span className="text-fg">{label}</span>
  return (
    <button
      type="button"
      title="Select this object"
      onClick={(event) => {
        event.stopPropagation()
        sceneStore.getState().select(refTo.id)
      }}
      className="rounded-sm text-fg underline decoration-fg-faint underline-offset-2 hover:decoration-fg-subtle"
    >
      {label}
    </button>
  )
}

function askAi(entry: TraceEntry): void {
  const scene = usePlayStore.getState().scene ?? useTraceStore.getState().scene ?? sceneStore.getState().path
  draftAgentRequest(`While playing${scene ? ` ${scene}` : ''}, this didn’t work (from the Events list):\n${traceSentence(entry)}\nWhy, and can you fix it?`)
}

export const EventRow = memo(function EventRow({ entry }: { entry: TraceEntry }) {
  const failed = traceFailed(entry)
  const meta = iconOf(entry)
  const Icon = meta.icon
  return (
    <div className={cn('group/row relative border-b border-line', failed && 'bg-[color-mix(in_srgb,var(--color-danger)_6%,transparent)]')}>
      {failed ? <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-danger" /> : null}
      <div className="flex min-w-0 items-start gap-2 py-1 pr-2 pl-2.5">
        <Icon size={14} strokeWidth={ICON_STROKE} aria-label={meta.label} className={cn('mt-px shrink-0', meta.tone)} />
        <div className={cn('min-w-0 flex-1 text-sm break-words', failed ? 'text-fg' : 'text-fg-muted')}>
          {traceParts(entry).map((part, i) => (typeof part === 'string' ? <span key={i}>{part}</span> : <ObjectName key={i} refTo={part.ref} />))}
          {entry.count > 1 ? (
            <span className="ml-1.5 rounded-sm bg-active px-1 text-2xs leading-4 text-fg-muted tabular" title={`Happened ${entry.count} times in a row`}>
              ×{entry.count > 9999 ? '9999+' : entry.count}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {failed ? (
            <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => askAi(entry)}>
              <span className="hidden @min-[440px]:inline">Ask AI</span>
            </Button>
          ) : null}
          <span className="hidden w-13 text-right text-2xs text-fg-faint tabular @min-[520px]:inline" title="Game time since the scene started">
            {traceTime(entry.t)}
          </span>
        </div>
      </div>
    </div>
  )
})

// --- list ---------------------------------------------------------------------------------

function EmptyEvents({ filtered, needsSelection }: { filtered: boolean; needsSelection: boolean }) {
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const setFilter = useConsoleUi((s) => s.setEventsFilter)
  if (needsSelection) {
    return <EmptyState icon={Crosshair} title="Select an object" description="Pick an object in the scene to see what happened to it while playing." className="min-h-0" />
  }
  if (filtered) {
    return (
      <EmptyState
        icon={SearchX}
        title="Nothing matches"
        description="Nothing that happened matches these filters."
        action={
          <Button size="sm" variant="ghost" onClick={() => setFilter({ eventsSelected: false, eventsProblems: false, eventsQuery: '' })}>
            Show everything
          </Button>
        }
        className="min-h-0"
      />
    )
  }
  return (
    <EmptyState
      icon={Zap}
      title={playing ? 'Nothing has happened yet' : 'Play to see what happens'}
      description={
        playing
          ? 'Switches, doors, pickups, links and game events show here as they happen, with the reason when a link doesn’t work.'
          : 'While your game plays, this lists what happens between objects (“Lever on → Gate: open”) and why something didn’t happen. The last run stays here after you stop.'
      }
      action={
        playing ? undefined : (
          <Button size="sm" variant="secondary" icon={Play} onClick={() => runCommand('play.toggle')}>
            Play {shortcutOf('play.toggle') ? `(${shortcutOf('play.toggle')})` : ''}
          </Button>
        )
      }
      className="min-h-0"
    />
  )
}

export function EventsList() {
  const entries = useTraceStore((s) => s.entries)
  const lost = useTraceStore((s) => s.lost)
  const run = useTraceStore((s) => s.run)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const selectedOnly = useConsoleUi((s) => s.eventsSelected)
  const problemsOnly = useConsoleUi((s) => s.eventsProblems)
  const query = useConsoleUi((s) => s.eventsQuery)
  const selected = useSelectedId()
  const objectId = selectedOnly ? selected : null
  const scrollRef = useRef<HTMLDivElement>(null)
  const visible = useMemo(() => (selectedOnly && !selected ? [] : filterTrace(entries, { objectId, problemsOnly, query })), [entries, selectedOnly, selected, objectId, problemsOnly, query])
  const list = useVirtualList({ scrollRef, items: visible, keyOf, estimate, resetKey: `${run}|${objectId ?? ''}|${problemsOnly}|${query}` })
  // Old entries drop off the front: their measured heights go too.
  const firstSeq = entries[0]?.seq ?? 0
  const forget = list.forget
  useEffect(() => {
    forget((key) => key >= firstSeq)
  }, [firstSeq, forget])
  const filtered = visible.length === 0 && entries.length > 0
  const note = !playing && entries.length ? 'From the last run. Play again to update.' : lost ? `${lost} older event${lost === 1 ? ' was' : 's were'} left out (too many at once).` : null

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {note ? <div className="shrink-0 border-b border-line px-2.5 py-1 text-xs text-fg-subtle">{note}</div> : null}
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} role="log" aria-label="Events" aria-live="off" onScroll={list.onScroll} className="h-full overflow-x-hidden overflow-y-auto">
          <div className="relative w-full" style={{ height: list.total }}>
            {list.rows.map(({ item, top }) => (
              <div key={item.seq} ref={list.measure} data-virtual-key={item.seq} className="absolute inset-x-0" style={{ transform: `translateY(${top}px)` }}>
                <EventRow entry={item} />
              </div>
            ))}
          </div>
        </div>
        {visible.length === 0 ? (
          <div className="absolute inset-0 overflow-y-auto">
            <EmptyEvents filtered={filtered} needsSelection={selectedOnly && !selected && entries.length > 0} />
          </div>
        ) : null}
        {!list.stuck && visible.length > 0 ? (
          <Button size="sm" variant="secondary" icon={ArrowDown} onClick={list.scrollToBottom} className="absolute right-3 bottom-2 shadow-popover">
            Latest
          </Button>
        ) : null}
      </div>
    </div>
  )
}
