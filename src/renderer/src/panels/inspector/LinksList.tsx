/**
 * "When this happens" on a behavior card: the object's links whose event
 * belongs to this behavior ("When on → Open · Gate"), each a small row with
 * the event, the object acted on, the action and its value; "Add a link"
 * below. Links live in the object's `links` component (shared/gameplay/links.ts);
 * every edit is one undo step. Each row also says when the link can't work as
 * written (its target, event or action is missing) and how it went in the
 * last Play run (the event trace, shared/event-trace.ts).
 */
import { memo, useMemo } from 'react'
import { ArrowRight, CircleCheck, CircleX, Link2, Plus, TriangleAlert, X } from 'lucide-react'
import { checkSceneLinks } from '@shared/event-trace'
import { GAME_ACTIONS, LINKS_KEY, type Link } from '@shared/gameplay/links'
import type { BehaviorInfo } from '@shared/behavior'
import { Button, IconButton, Input, Select } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { EntityPicker } from './EntityPicker'
import { commitEntities, entityById, useEntitySlice } from './edit'
import { useTraceStore } from '@/play/trace-store'
import { linkRunResult, linkRunText, type LinkRunResult } from '../console/events-model'

function linksOf(components: Record<string, unknown> | undefined): Link[] {
  const v = components?.[LINKS_KEY]
  return Array.isArray(v) ? (v as Link[]) : []
}

export const LinksList = memo(function LinksList({ ids, info }: { ids: readonly string[]; info: BehaviorInfo }) {
  const events = info.events ?? []
  const comps = useEntitySlice(ids, (e) => e.components as Record<string, unknown>)
  const status = useLinkStatus(ids.length === 1 ? ids[0]! : null)
  const known = usePlayStore((s) => s.behaviors)
  if (!events.length || ids.length !== 1) return null
  const id = ids[0]!
  const all = linksOf(comps[0])
  // Links whose event none of the object's behaviors has any more show on the first card that has events, flagged.
  const own = Object.keys((comps[0]?.behaviors as Record<string, unknown> | undefined) ?? {})
  const withEvents = own.map((name) => known.find((b) => b.name === name)).filter((b): b is BehaviorInfo => !!b?.events?.length)
  const everyEvent = new Set(withEvents.flatMap((b) => b.events!.map((e) => e.name)))
  const strays = withEvents[0]?.name === info.name && own.every((name) => known.some((b) => b.name === name))
  const mine = all.map((link, index) => ({ link, index })).filter(({ link }) => events.some((e) => e.name === link.when) || (strays && !everyEvent.has(link.when)))

  const write = (label: string, next: Link[]) =>
    commitEntities(label, [id], () => ({ components: { [LINKS_KEY]: next.length ? next : null } as never }))
  const update = (index: number, patch: Partial<Link>) => write('Change a link', all.map((l, i) => (i === index ? clean({ ...l, ...patch }) : l)))
  const remove = (index: number) => write('Remove a link', all.filter((_, i) => i !== index))
  const add = () => write('Add a link', [...all, { when: events[0]!.name, do: 'message', value: '' }])

  return (
    <div role="group" aria-label="When this happens" className="flex flex-col gap-1.5 pt-1">
      <div className="flex items-center gap-1.5 pt-1 text-xs font-medium text-fg-subtle">
        <Link2 size={12} strokeWidth={2} aria-hidden />
        When this happens
      </div>
      {mine.map(({ link, index }) => (
        <LinkRow key={index} self={id} link={link} events={events} onChange={(p) => update(index, p)} onRemove={() => remove(index)} problem={status.problems.get(index)} run={status.run(index)} />
      ))}
      <Button size="sm" variant="ghost" icon={Plus} className="self-start" onClick={add}>
        {mine.length ? 'Add another' : 'Add a link'}
      </Button>
    </div>
  )
})

/**
 * For an object's links: what the static check says is wrong with each (by
 * index), and how each went in the last Play run of this scene.
 */
function useLinkStatus(id: string | null): { problems: ReadonlyMap<number, string>; run: (index: number) => LinkRunResult | null } {
  const entities = useSceneStore((s) => s.doc?.entities)
  const scene = useSceneStore((s) => s.path)
  const behaviors = usePlayStore((s) => s.behaviors)
  const trace = useTraceStore((s) => (id && s.scene === scene ? s.entries : null))
  const problems = useMemo(() => {
    const map = new Map<number, string>()
    if (!id || !entities) return map
    for (const p of checkSceneLinks(entities as never, behaviors, id)) if (!map.has(p.index)) map.set(p.index, p.problem)
    return map
  }, [id, entities, behaviors])
  return { problems, run: (index) => (id && trace ? linkRunResult(trace, id, index) : null) }
}

/** Drops empty optional fields so files stay small. */
function clean(link: Link): Link {
  const out: Link = { when: link.when, do: link.do }
  if (link.target) out.target = link.target
  if (link.value !== undefined && link.value !== '') out.value = link.value
  return out
}

function LinkRow({ self, link, events, onChange, onRemove, problem, run }: { self: string; link: Link; events: NonNullable<BehaviorInfo['events']>; onChange: (patch: Partial<Link>) => void; onRemove: () => void; problem?: string; run?: LinkRunResult | null }) {
  const behaviors = usePlayStore((s) => s.behaviors)
  const targetBehaviors = useSceneStore((s) => {
    const t = link.target ? entityById(s.doc, link.target) : null
    return t ? Object.keys(t.components.behaviors ?? {}).join('|') : ''
  })
  // What the target can do: its behaviors' actions, then turning it on or off; without a target, the game actions.
  const actions: { value: string; label: string; needs?: string }[] = []
  if (link.target) {
    for (const name of targetBehaviors.split('|').filter(Boolean)) {
      for (const a of behaviors.find((b) => b.name === name)?.actions ?? []) if (!actions.some((x) => x.value === a.name)) actions.push({ value: a.name, label: a.label ?? a.name, needs: a.value })
    }
    for (const a of GAME_ACTIONS) if ('target' in a) actions.push({ value: a.name, label: a.label })
  } else for (const a of GAME_ACTIONS) if (!('target' in a)) actions.push({ value: a.name, label: a.label, needs: 'value' in a ? a.value : undefined })
  if (!actions.some((a) => a.value === link.do)) actions.unshift({ value: link.do, label: link.do })
  const chosen = actions.find((a) => a.value === link.do)
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line p-1.5">
      <div className="flex items-center gap-1">
        <Select<string>
          size="sm"
          className="min-w-0 flex-1"
          aria-label="When"
          value={link.when}
          options={[...events.map((e) => ({ value: e.name, label: e.label ?? e.name })), ...(events.some((e) => e.name === link.when) ? [] : [{ value: link.when, label: `${link.when} (not an event here)` }])]}
          onValueChange={(when) => onChange({ when })}
        />
        <IconButton size="sm" variant="ghost" icon={X} label="Remove this link" onClick={onRemove} />
      </div>
      <div className="flex items-center gap-1">
        <ArrowRight size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-faint" />
        <EntityPicker aria-label="Acts on" self={self} value={link.target ?? null} onChange={(target) => onChange({ target: target ?? undefined, do: target ? (link.do === 'message' ? 'enable' : link.do) : 'message' })} />
      </div>
      <div className="flex items-center gap-1 pl-4">
        <Select<string> size="sm" className="min-w-0 flex-1" aria-label="Does" value={link.do} options={actions.map((a) => ({ value: a.value, label: a.label }))} onValueChange={(d) => onChange({ do: d })} />
      </div>
      {chosen?.needs ? (
        <div className="flex items-center gap-1 pl-4">
          <Input
            size="sm"
            className="min-w-0 flex-1"
            aria-label={chosen.needs}
            placeholder={chosen.needs}
            defaultValue={link.value === undefined ? '' : String(link.value)}
            key={`${link.do}:${String(link.value ?? '')}`}
            onBlur={(e) => {
              const v = e.currentTarget.value
              if (v !== String(link.value ?? '')) onChange({ value: v })
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </div>
      ) : null}
      {problem ? (
        <div className="flex items-start gap-1 pl-4 text-xs text-warning">
          <TriangleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{problem}</span>
        </div>
      ) : null}
      {run ? (
        <div className={run.ok ? 'flex items-start gap-1 pl-4 text-xs text-fg-subtle' : 'flex items-start gap-1 pl-4 text-xs text-danger'}>
          {run.ok ? <CircleCheck size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0 text-success" /> : <CircleX size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />}
          <span className="min-w-0 break-words">{linkRunText(run)}</span>
        </div>
      ) : null}
    </div>
  )
}

