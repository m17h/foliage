/**
 * Console panel (bottom dock): messages, warnings and errors from the
 * running game and problems building its code. Newest at the bottom, follows
 * new entries unless the user scrolled up, virtualized for long sessions.
 *
 * Errors carry a prominent "Fix with AI" action that drafts a request for
 * the coding agent: for someone who cannot read code that is the main thing
 * to do with an error.
 *
 * "Events" switches to what happened between the game's objects (switches,
 * doors, links and why one didn't work): EventsView.tsx.
 */
import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowDown,
  Ban,
  ChevronRight,
  CircleAlert,
  Copy,
  Info,
  Play,
  SearchX,
  SquareTerminal,
  TriangleAlert,
  WandSparkles,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ConsoleEntry } from '@shared/play'
import { Button, EmptyState, ICON_STROKE, IconButton, Panel, PanelHeader, SearchInput, SegmentedControl, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { tagForAi } from '@/tags/draft'
import { runCommand, shortcutOf } from '@/shell/commands'
import { playStore, usePlayStore } from '@/store/play'
import { sceneStore, useSceneStore } from '@/store/scene'
import { copyText } from '../hierarchy/commands'
import { entityById } from '../inspector/edit'
import { humanizeBehaviorName } from '../inspector/behavior-model'
import { bucketCounts, bucketOf, describeEntry, entryToText, filterEntries, fixRequest, formatLocation, formatTime } from './console-model'
import type { LevelBucket } from './console-model'
import { useConsoleUi, type ConsoleView } from './console-store'
import { EventsFilters, EventsList } from './EventsView'
import './events-opener'
import { useVirtualList } from './useVirtualList'
import { CodeLink, LinkedText } from '../code/CodeLink'

const BUCKET_META: Record<LevelBucket, { label: string; plural: string; icon: LucideIcon; tone: string }> = {
  error: { label: 'Errors', plural: 'errors', icon: CircleAlert, tone: 'text-danger' },
  warning: { label: 'Warnings', plural: 'warnings', icon: TriangleAlert, tone: 'text-warning' },
  message: { label: 'Messages', plural: 'messages', icon: Info, tone: 'text-fg-subtle' },
}

const keyOf = (entry: ConsoleEntry) => entry.id
/** Errors (and entries with a "where" line) take two lines. */
const estimate = (entry: ConsoleEntry) => (entry.level === 'error' || entry.origin || entry.source === 'build' ? 44 : 25)

/** Opens the console tab (and the bottom dock if hidden) without moving focus. */
export function openConsole(): void {
  runCommand('panel.console.show')
}

export function fixWithAi(entry: ConsoleEntry): void {
  const scene = playStore.getState().scene ?? sceneStore.getState().path
  const { before, after, name, facts } = fixRequest(entry, { scene })
  tagForAi({ kind: 'problem', ref: { text: entry.text, file: formatLocation(entry.location) || null }, name, facts }, { before, after })
}

// --- header --------------------------------------------------------------------------

function LevelToggles() {
  const levels = useConsoleUi((s) => s.levels)
  const toggleLevel = useConsoleUi((s) => s.toggleLevel)
  // Counts change with every entry; this small component is the only subscriber.
  const counts = usePlayStore(
    (s) => {
      const c = bucketCounts(s.console)
      return `${c.error},${c.warning},${c.message}`
    },
  )
  const [errors, warnings, messages] = counts.split(',').map(Number) as [number, number, number]
  const value: Record<LevelBucket, number> = { error: errors, warning: warnings, message: messages }
  return (
    <div role="group" aria-label="Show levels" className="flex shrink-0 items-center gap-0.5">
      {(['error', 'warning', 'message'] as const).map((bucket) => {
        const meta = BUCKET_META[bucket]
        const on = levels.has(bucket)
        const Icon = meta.icon
        return (
          <Tooltip key={bucket} content={on ? `Hide ${meta.plural}` : `Show ${meta.plural}`}>
            <button
              type="button"
              aria-pressed={on}
              aria-label={`${meta.label}: ${value[bucket]}`}
              onClick={() => toggleLevel(bucket)}
              className={cn(
                'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs tabular select-none',
                'transition-colors duration-100 ease-out hover:bg-hover',
                on ? 'text-fg-muted' : 'text-fg-faint line-through decoration-fg-faint',
              )}
            >
              <Icon size={13} strokeWidth={ICON_STROKE} aria-hidden className={on ? meta.tone : 'text-fg-faint'} />
              <span className="hidden @min-[600px]:inline">{value[bucket] > 999 ? '999+' : value[bucket]}</span>
            </button>
          </Tooltip>
        )
      })}
    </div>
  )
}

function ConsoleSearch() {
  const query = useConsoleUi((s) => s.query)
  const setQuery = useConsoleUi((s) => s.setQuery)
  return (
    <SearchInput
      value={query}
      onValueChange={setQuery}
      placeholder="Search"
      aria-label="Search console"
      className="w-18 @min-[600px]:w-32 @min-[720px]:w-44"
    />
  )
}

const VIEWS = [
  { value: 'messages', label: 'Messages', tooltip: 'Messages, warnings and errors' },
  { value: 'events', label: 'Events', tooltip: 'What happened between objects, and why something didn’t' },
] as const satisfies readonly { value: ConsoleView; label: string; tooltip: string }[]

function ViewSwitch() {
  const view = useConsoleUi((s) => s.view)
  const setView = useConsoleUi((s) => s.setView)
  return <SegmentedControl<ConsoleView> aria-label="Show" value={view} onValueChange={setView} options={VIEWS} />
}

// --- rows ---------------------------------------------------------------------------------

function OriginEntity({ id, name }: { id?: string; name?: string }) {
  const exists = useSceneStore((s) => (id ? entityById(s.doc, id) !== undefined : false))
  const label = `“${name || id}”`
  if (!id || !exists) return <span>{label}</span>
  return (
    <button
      type="button"
      title="Select this object"
      onClick={(event) => {
        event.stopPropagation()
        sceneStore.getState().select(id)
      }}
      className="rounded-sm text-fg-muted underline decoration-fg-faint underline-offset-2 hover:text-fg hover:decoration-fg-subtle"
    >
      {label}
    </button>
  )
}

/** "In Enemy Chase on “Enemy” · behaviors/enemy.ts:12" with the entity clickable. */
function WhereLine({ entry }: { entry: ConsoleEntry }) {
  const origin = entry.origin
  const location = formatLocation(entry.location)
  const parts: ReactNode[] = []
  if (entry.source === 'build') {
    // The problem's place opens in the code view (panels/code).
    parts.push(
      entry.location?.file ? (
        <CodeLink key="d" file={entry.location.file} line={entry.location.line} className="min-w-0 truncate">{describeEntry(entry).detail}</CodeLink>
      ) : (
        <span key="d" className="min-w-0 truncate">{describeEntry(entry).detail}</span>
      ),
    )
  } else {
    if (origin?.behavior) parts.push(<span key="b" className="min-w-0 shrink truncate">In {humanizeBehaviorName(origin.behavior)}</span>)
    if (origin?.entityId || origin?.entityName) {
      parts.push(
        <span key="e" className="shrink-0 whitespace-nowrap">
          {origin.behavior ? 'on ' : 'On '}
          <OriginEntity id={origin.entityId} name={origin.entityName} />
        </span>,
      )
    }
    if (location) {
      if (parts.length) parts.push(<span key="s" aria-hidden className="shrink-0 text-fg-faint">·</span>)
      parts.push(
        <CodeLink key="l" file={entry.location!.file} line={entry.location!.line} className="min-w-0 shrink-[2] truncate font-mono text-2xs">
          {location}
        </CodeLink>,
      )
    }
  }
  if (!parts.length) return null
  return <div className="flex min-w-0 items-center gap-1 overflow-hidden text-xs whitespace-nowrap text-fg-subtle">{parts}</div>
}

const ConsoleRow = memo(function ConsoleRow({ entry, expanded }: { entry: ConsoleEntry; expanded: boolean }) {
  const bucket = bucketOf(entry.level)
  const meta = BUCKET_META[bucket]
  const Icon = meta.icon
  const build = entry.source === 'build'
  const wording = describeEntry(entry, humanizeBehaviorName)
  const types = build && entry.check === 'types'
  const hasWhere = build ? !!wording.detail : !!entry.origin?.behavior || !!entry.origin?.entityId || !!entry.origin?.entityName || (bucket !== 'message' && !!entry.location)
  const fixable = bucket === 'error'
  const technical = build ? wording.technical : entry.stack
  const multiline = entry.text.includes('\n') || entry.text.length > 140
  const expandable = multiline || !!technical || bucket === 'warning'
  const setExpanded = useConsoleUi((s) => s.setExpanded)
  const toggle = () => {
    if (expandable) setExpanded(entry.id, !expanded)
  }

  return (
    <div
      className={cn(
        'group/row relative border-b border-line',
        bucket === 'error' && 'bg-[color-mix(in_srgb,var(--color-danger)_6%,transparent)]',
        bucket === 'warning' && 'bg-[color-mix(in_srgb,var(--color-warning)_5%,transparent)]',
      )}
    >
      {bucket !== 'message' ? (
        <span aria-hidden className={cn('absolute inset-y-0 left-0 w-0.5', bucket === 'error' ? 'bg-danger' : 'bg-warning')} />
      ) : null}
      <div
        className={cn('flex min-w-0 items-start gap-2 py-1 pr-2 pl-2.5', expandable && 'cursor-pointer hover:bg-hover/60')}
        onClick={toggle}
      >
        <span className="flex h-4 w-3 shrink-0 items-center justify-center pt-px">
          {expandable ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? 'Hide details' : 'Show details'}
              onClick={(event) => {
                event.stopPropagation()
                toggle()
              }}
              className="flex text-fg-faint hover:text-fg-muted"
            >
              <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('transition-transform duration-100', expanded && 'rotate-90')} />
            </button>
          ) : null}
        </span>
        <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={cn('mt-px shrink-0', meta.tone)} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                'min-w-0 text-sm',
                expanded ? 'whitespace-pre-wrap break-words selectable' : 'truncate',
                bucket === 'error' ? 'font-medium text-fg' : bucket === 'warning' ? 'text-fg' : 'text-fg-muted',
              )}
            >
              {expanded && !build ? entry.text : wording.title}
            </span>
            {entry.count > 1 ? (
              <span className="shrink-0 rounded-sm bg-active px-1 text-2xs leading-4 text-fg-muted tabular" title={`Repeated ${entry.count} times`}>
                ×{entry.count > 9999 ? '9999+' : entry.count}
              </span>
            ) : null}
          </div>
          {hasWhere ? <WhereLine entry={entry} /> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
          {bucket === 'message' && entry.location ? (
            <CodeLink file={entry.location.file} line={entry.location.line} className="hidden max-w-48 truncate font-mono text-2xs text-fg-subtle @min-[560px]:inline">
              {formatLocation(entry.location)}
            </CodeLink>
          ) : null}
          <IconButton
            label="Copy"
            icon={Copy}
            className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
            onClick={() => void copyText(entryToText(entry), 'message')}
          />
          {fixable ? (
            <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => fixWithAi(entry)}>
              <span className="hidden @min-[440px]:inline">Fix with AI</span>
              <span className="@min-[440px]:hidden">Fix</span>
            </Button>
          ) : null}
          <span className="hidden w-13 text-right text-2xs text-fg-faint tabular @min-[520px]:inline">{formatTime(entry.time)}</span>
        </div>
      </div>
      {expanded ? (
        <div className="flex flex-col gap-1.5 pr-2 pb-2 pl-10.5" onClick={(event) => event.stopPropagation()}>
          {technical?.trim() ? (
            <div className="flex flex-col gap-1">
              <span className="text-2xs font-semibold tracking-wide text-fg-subtle uppercase">
                {build ? 'Technical details' : 'Where in the code (stack trace)'}
              </span>
              <pre className="max-h-56 overflow-auto rounded-md border border-line bg-raised px-2 py-1.5 font-mono text-2xs leading-4 whitespace-pre-wrap break-words text-fg-muted selectable">
                <LinkedText text={technical.trim()} />
              </pre>
            </div>
          ) : null}
          {types ? (
            <p className="text-xs text-fg-subtle">
              The game still runs. The type check found something that is usually a real mistake, such as a misspelled name or a wrong value.
            </p>
          ) : null}
          {bucket === 'warning' ? (
            <div>
              <Button size="sm" variant="ghost" icon={WandSparkles} onClick={() => fixWithAi(entry)}>
                Ask AI about this
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
})

// --- panel --------------------------------------------------------------------------------

function EmptyConsole({ filtered }: { filtered: boolean }) {
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const resetFilters = useConsoleUi((s) => s.resetFilters)
  if (filtered) {
    return (
      <EmptyState
        icon={SearchX}
        title="Nothing matches"
        description="No messages match the current search and level filter."
        action={
          <Button size="sm" variant="ghost" onClick={resetFilters}>
            Show everything
          </Button>
        }
        className="min-h-0"
      />
    )
  }
  return (
    <EmptyState
      icon={SquareTerminal}
      title={playing ? 'Nothing logged yet' : 'No messages yet'}
      description={
        playing
          ? 'Messages, warnings and errors from your game will appear here as it runs.'
          : 'When you play your game, its messages, warnings and errors appear here. Problems with the game’s code show up here too.'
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

export function ConsolePanel({ tabs, active }: { tabs?: ReactNode; active: boolean }) {
  const entries = usePlayStore((s) => s.console)
  const levels = useConsoleUi((s) => s.levels)
  const query = useConsoleUi((s) => s.query)
  const expanded = useConsoleUi((s) => s.expanded)
  const markSeen = useConsoleUi((s) => s.markSeen)
  const scrollRef = useRef<HTMLDivElement>(null)

  const visible = useMemo(() => filterEntries(entries, { levels, query }), [entries, levels, query])
  const filterKey = `${[...levels].sort().join(',')}|${query}`
  const list = useVirtualList({ scrollRef, items: visible, keyOf, estimate, resetKey: filterKey })

  // The user sees the newest entry while the console is the visible tab.
  const lastId = entries[entries.length - 1]?.id ?? 0
  useEffect(() => {
    if (active && lastId) markSeen(lastId)
  }, [active, lastId, markSeen])

  const forget = list.forget
  // Old entries drop off the front of the capped list: drop their measured heights too.
  const firstId = entries[0]?.id ?? 0
  useEffect(() => {
    forget((key) => key >= firstId)
  }, [firstId, forget])

  const clear = useCallback(() => {
    playStore.getState().clearConsole()
    useConsoleUi.setState({ expanded: new Set() })
    forget(() => false)
  }, [forget])

  const filtered = visible.length === 0 && entries.length > 0
  const view = useConsoleUi((s) => s.view)
  const events = view === 'events'

  return (
    <Panel aria-label="Console" className="@container">
      <PanelHeader
        title="Console"
        tabs={tabs}
        // Narrow (a laptop with the side panels open): tighter, counts and dividers go, so the search and Clear stay in view.
        className="gap-2 @min-[600px]:gap-3"
        actions={
          <>
            <ViewSwitch />
            <span aria-hidden className="mx-1 hidden h-4 w-px shrink-0 bg-line @min-[600px]:block" />
            {events ? (
              <EventsFilters />
            ) : (
              <>
                <LevelToggles />
                <span aria-hidden className="mx-1 hidden h-4 w-px shrink-0 bg-line @min-[600px]:block" />
                <ConsoleSearch />
                <IconButton label="Clear console" icon={Ban} disabled={entries.length === 0} onClick={clear} className="@min-[600px]:ml-1" />
              </>
            )}
          </>
        }
      />
      {events ? <EventsList /> : null}
      <div className={cn('relative min-h-0 flex-1', events && 'hidden')}>
        {/* The scroller stays mounted (even when empty) so its size and scroll position are tracked. */}
        <div
          ref={scrollRef}
          role="log"
          aria-label="Console messages"
          aria-live="off"
          onScroll={list.onScroll}
          className="h-full overflow-x-hidden overflow-y-auto"
        >
          <div className="relative w-full" style={{ height: list.total }}>
            {list.rows.map(({ item, top }) => (
              <div
                key={item.id}
                ref={list.measure}
                data-virtual-key={item.id}
                className="absolute inset-x-0"
                style={{ transform: `translateY(${top}px)` }}
              >
                <ConsoleRow entry={item} expanded={expanded.has(item.id)} />
              </div>
            ))}
          </div>
        </div>
        {visible.length === 0 ? (
          <div className="absolute inset-0 overflow-y-auto">
            <EmptyConsole filtered={filtered} />
          </div>
        ) : null}
        {!list.stuck && visible.length > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            icon={ArrowDown}
            onClick={list.scrollToBottom}
            className="absolute right-3 bottom-2 shadow-popover"
          >
            Latest
          </Button>
        ) : null}
      </div>
    </Panel>
  )
}
