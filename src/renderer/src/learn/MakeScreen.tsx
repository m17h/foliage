/**
 * The Make place: everything a person can make in Foliage, as pictures in
 * plain words, grouped the way people think about a game (a character, a
 * world, things in it, how it looks, how it plays, a plan). Each card has
 * "Make it" (starts it by hand) and "Ask the AI" (puts a request in the chat
 * box beside it, never sends it). The kind of the open game comes first;
 * what arrived since the last visit is marked New, what the person already
 * tried is checked. A screen beside World, Plan and Controls, so the AI
 * panel stays in view.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, MapPin, Sparkles, Wand2 } from 'lucide-react'
import { Badge, Button, ICON_STROKE, SearchInput, SegmentedControl, Tooltip } from '@/components/ui'
import { shellStore } from '@/shell/shell-store'
import { useSceneStore } from '@/store/scene'
import { allHowTos, howToVersion, isNew, makeGroups, type HowTo, type SceneKind } from './howto'
import { useLearnMemory } from './memory'
import { HowToPicture } from './Preview'
import { askAI, makeIt, showWhere } from './run'
import { searchHowTos } from './search'
import './entries'
import './learn.css'

export function MakeScreen() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => root.current?.focus(), [])
  const visit = useLearnMemory((s) => s.visitMake)
  useEffect(() => visit(), [visit])
  return (
    <div ref={root} tabIndex={-1} role="region" aria-label="Make" className="ui-fade @container/make flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none">
      <MakeGallery />
    </div>
  )
}

export function MakeGallery() {
  const sceneKind = useSceneStore((s) => (s.doc?.mode === '2d' ? '2d' : s.doc ? '3d' : null))
  const [kind, setKind] = useState<SceneKind>(sceneKind ?? '3d')
  useEffect(() => {
    if (sceneKind) setKind(sceneKind)
  }, [sceneKind])
  const [query, setQuery] = useState('')
  const entries = useMemo(() => allHowTos(), [howToVersion()]) // eslint-disable-line react-hooks/exhaustive-deps
  const makeable = useMemo(() => entries.filter((e) => e.group), [entries])
  const groups = useMemo(() => makeGroups(makeable, kind), [makeable, kind])
  const found = useMemo(() => (query.trim() ? searchHowTos(makeable, query, { mode: kind, limit: 12 }).map((h) => h.entry) : null), [makeable, query, kind])
  const other: SceneKind = kind === '2d' ? '3d' : '2d'

  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <Wand2 size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
        <h2 className="shrink-0 text-md font-semibold text-fg">Make</h2>
        <p className="hidden min-w-0 truncate text-sm text-fg-subtle @min-[760px]/make:block">Everything you can make here. Start it yourself, or hand it to the AI.</p>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <SegmentedControl
            aria-label="Kind of game"
            size="sm"
            value={kind}
            onValueChange={(v: SceneKind) => setKind(v)}
            options={[
              { value: '2d', label: '2D game' },
              { value: '3d', label: '3D game' },
            ]}
          />
          <div className="mx-1 h-4 w-px bg-line" aria-hidden />
          <Tooltip content="Back to the world" shortcut="Esc">
            <Button size="sm" variant="ghost" onClick={() => shellStore.getState().setScreen('world')}>
              Close
            </Button>
          </Tooltip>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-7 px-5 pt-4 pb-10">
          <div className="max-w-[420px]">
            <SearchInput value={query} onValueChange={setQuery} placeholder="What do you want to make? Rain, a knight, a forest…" aria-label="Find something to make" />
          </div>
          {found ? (
            <section aria-label="Found" className="flex flex-col gap-3">
              {found.length ? <Cards entries={found} kind={kind} /> : <p className="text-sm text-fg-subtle">Nothing here matches “{query.trim()}”. The AI can still try: describe it in the chat.</p>}
            </section>
          ) : (
            groups.map(({ group, entries: mine, other: theirs }) =>
              mine.length ? (
                <section key={group.id} aria-labelledby={`make-${group.id}`} className="flex flex-col gap-2.5">
                  <div className="flex items-baseline gap-2">
                    <h3 id={`make-${group.id}`} className="text-sm font-semibold text-fg">
                      {group.title}
                    </h3>
                    <span className="text-xs text-fg-subtle">{group.line}</span>
                  </div>
                  <Cards entries={mine} kind={kind} />
                  {theirs.length ? (
                    <button type="button" onClick={() => setKind(other)} className="self-start rounded-sm text-xs text-fg-subtle transition-colors hover:text-fg">
                      {theirs.length === 1 ? `1 more for ${other.toUpperCase()} games: ${theirs[0]!.title}` : `${theirs.length} more for ${other.toUpperCase()} games: ${theirs.map((e) => e.title).join(', ')}`}
                    </button>
                  ) : null}
                </section>
              ) : null,
            )
          )}
        </div>
      </div>
    </>
  )
}

function Cards({ entries, kind }: { entries: HowTo[]; kind: SceneKind }) {
  const lastVisit = useLearnMemory((s) => s.lastVisit)
  const tried = useLearnMemory((s) => s.tried)
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(228px,1fr))] gap-3">
      {entries.map((entry) => (
        <Card key={entry.id} entry={entry} fresh={isNew(entry, lastVisit)} tried={tried.includes(entry.id)} otherKind={!!entry.modes && !entry.modes.includes(kind)} />
      ))}
    </div>
  )
}

function Card({ entry, fresh, tried, otherKind }: { entry: HowTo; fresh: boolean; tried: boolean; otherKind: boolean }) {
  const hasScene = useSceneStore((s) => s.doc !== null)
  // The picture moves while the card is hovered or has focus; still otherwise, so the screen is calm.
  const [live, setLive] = useState(false)
  return (
    <article
      className="learn-card flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-app"
      data-howto={entry.id}
      onMouseEnter={() => setLive(true)}
      onMouseLeave={() => setLive(false)}
      onFocus={() => setLive(true)}
      onBlur={() => setLive(false)}
    >
      <HowToPicture preview={entry.preview} playing={live} className="aspect-[5/2] w-full border-b border-line" />
      <div className="flex min-h-0 flex-1 flex-col gap-1 px-3 pt-2 pb-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <h4 className="min-w-0 truncate text-sm font-medium text-fg">{entry.title}</h4>
          {fresh ? <Badge variant="accent">New</Badge> : null}
          {otherKind ? <Badge variant="neutral">{entry.modes![0]!.toUpperCase()}</Badge> : null}
          {tried ? (
            <Tooltip content="You have tried this">
              <span className="ml-auto flex shrink-0 text-fg-faint" aria-label="Tried">
                <Check size={13} strokeWidth={2} />
              </span>
            </Tooltip>
          ) : null}
        </div>
        <p className="line-clamp-2 text-xs leading-[1.45] text-fg-muted" title={entry.sentence}>
          {entry.sentence}
        </p>
        <div className="mt-auto flex items-center gap-1.5 pt-1.5">
          {entry.make ? (
            <Button size="sm" variant="secondary" disabled={!hasScene} onClick={() => makeIt(entry)} data-testid="make-it">
              Make it
            </Button>
          ) : null}
          <Button size="sm" variant="accent" icon={Sparkles} onClick={() => askAI(entry)} data-testid="ask-ai">
            Ask the AI
          </Button>
          <Tooltip content={entry.where} side="bottom">
            <button type="button" onClick={() => showWhere(entry)} className="ml-auto flex shrink-0 items-center gap-1 rounded-sm text-2xs text-fg-subtle transition-colors hover:text-fg" aria-label={`Where is it? ${entry.where}`} data-testid="where">
              <MapPin size={11} strokeWidth={2} aria-hidden />
              Where?
            </button>
          </Tooltip>
        </div>
      </div>
    </article>
  )
}
