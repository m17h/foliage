/**
 * "When this happens" on a behavior card: the object's links whose event
 * belongs to this behavior ("When on → Open · Gate"), each a small row with
 * the event, the object acted on, the action and its value; "Add a link"
 * below. Links live in the object's `links` component (shared/gameplay/links.ts);
 * every edit is one undo step.
 */
import { memo } from 'react'
import { ArrowRight, Link2, Plus, X } from 'lucide-react'
import { GAME_ACTIONS, LINKS_KEY, type Link } from '@shared/gameplay/links'
import type { BehaviorInfo } from '@shared/behavior'
import { Button, IconButton, Input, Select } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { EntityPicker } from './EntityPicker'
import { commitEntities, entityById, useEntitySlice } from './edit'

function linksOf(components: Record<string, unknown> | undefined): Link[] {
  const v = components?.[LINKS_KEY]
  return Array.isArray(v) ? (v as Link[]) : []
}

export const LinksList = memo(function LinksList({ ids, info }: { ids: readonly string[]; info: BehaviorInfo }) {
  const events = info.events ?? []
  const comps = useEntitySlice(ids, (e) => e.components as Record<string, unknown>)
  if (!events.length || ids.length !== 1) return null
  const id = ids[0]!
  const all = linksOf(comps[0])
  const mine = all.map((link, index) => ({ link, index })).filter(({ link }) => events.some((e) => e.name === link.when))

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
        <LinkRow key={index} self={id} link={link} events={events} onChange={(p) => update(index, p)} onRemove={() => remove(index)} />
      ))}
      <Button size="sm" variant="ghost" icon={Plus} className="self-start" onClick={add}>
        {mine.length ? 'Add another' : 'Add a link'}
      </Button>
    </div>
  )
})

/** Drops empty optional fields so files stay small. */
function clean(link: Link): Link {
  const out: Link = { when: link.when, do: link.do }
  if (link.target) out.target = link.target
  if (link.value !== undefined && link.value !== '') out.value = link.value
  return out
}

function LinkRow({ self, link, events, onChange, onRemove }: { self: string; link: Link; events: NonNullable<BehaviorInfo['events']>; onChange: (patch: Partial<Link>) => void; onRemove: () => void }) {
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
          options={events.map((e) => ({ value: e.name, label: e.label ?? e.name }))}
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
    </div>
  )
}

