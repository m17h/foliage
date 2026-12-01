/**
 * Bottom of the inspector: one "Add" with a searchable list, behaviors first
 * (game mechanics the AI writes, what people add most), then built-in looks
 * and physics; "Create a new behavior…" and custom data for game code stay
 * pinned below the list.
 */
import { useState } from 'react'
import { Braces, Link2, Plus, Sparkles, TriangleAlert, Zap } from 'lucide-react'
import { jointOf } from '@shared/joint/format'
import { addJoint, missingPhysics } from '@/joints/actions'
import type { ReactNode } from 'react'
import { BEHAVIORS_KEY, BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import type { BuiltinComponentKey } from '@shared/scene'
import {
  Button,
  Dialog,
  DialogContent,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchList,
  Spinner,
  toast,
} from '@/components/ui'
import type { SearchListItem } from '@/components/ui'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { usePlayStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { BUILTIN_META, builtinDefaults } from './BuiltinSection'
import { describeForAgent } from './BehaviorCard'
import { addBehaviorWithNeedsPatch, addableBehaviors, humanizeBehaviorName, missingNeeds } from './behavior-model'
import { commitEntities, describeEntities, entityById, useEntitySlice } from './edit'

const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const CREATE = '\u0000create'

function validateKey(key: string, ids: readonly string[]): string | null {
  const trimmed = key.trim()
  if (!trimmed) return 'Enter a key.'
  if ((BUILTIN_COMPONENT_KEYS as readonly string[]).includes(trimmed) || trimmed === BEHAVIORS_KEY) {
    return `"${trimmed}" is a built-in name.`
  }
  if (RESERVED.has(trimmed)) return `"${trimmed}" is not allowed.`
  const doc = sceneStore.getState().doc
  if (ids.some((id) => Object.hasOwn(entityById(doc, id)?.components ?? {}, trimmed))) {
    return ids.length > 1 ? `Some selected objects already have "${trimmed}".` : `This object already has "${trimmed}".`
  }
  return null
}

function firstLine(text: string, max = 90): string {
  const line = text.split('\n').find((l) => l.trim())?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** How the engine's behaviors are grouped in the Add list (their `category`), in order. */
const BEHAVIOR_GROUPS: readonly string[] = ['Characters', 'Enemies', 'Things', 'Rules', 'HUD']
const ONLY_3D_BEHAVIORS = new Set(['ThirdPersonCharacter', 'ThirdPersonCamera', 'FirstPersonCharacter', 'Wanderer'])
const ONLY_2D_BEHAVIORS = new Set(['PlatformerCharacter', 'TopDownCharacter', 'FollowCamera2D', 'Patroller', 'OneWayPlatform', 'MovingPlatform', 'Ladder'])

const BUILTIN_PREFIX = '\u0000builtin:'
const CUSTOM = '\u0000custom'
const JOINT = '\u0000joint'
const GROUP_TITLES = { Looks: 'Looks', Physics: 'Physics' } as const

function AddList({ ids, onDone, onCustom }: { ids: readonly string[]; onDone: () => void; onCustom: () => void }) {
  const behaviors = usePlayStore((s) => s.behaviors)
  const loaded = usePlayStore((s) => s.behaviorsLoaded)
  const buildStatus = usePlayStore((s) => s.buildStatus)
  const attached = useEntitySlice(ids, (e) => e.components.behaviors)
  const components = useEntitySlice(ids, (e) => e.components)
  const addable = addableBehaviors(behaviors, attached)
  // Built-ins missing from at least one selected object; ones every object has are left out of the list.
  const missing = BUILTIN_COMPONENT_KEYS.filter((k) => components.some((c) => !c[k]))

  // The game's own behaviors first, then the engine's by kind (Characters, Enemies, Things, Rules, HUD).
  const groupOf = (info: (typeof addable)[number]) => (info.source.startsWith('engine:') ? (info.category && BEHAVIOR_GROUPS.includes(info.category) ? info.category : 'More behaviors') : 'Your game’s')
  const rank = (g: string) => (g === 'Your game’s' ? -1 : BEHAVIOR_GROUPS.includes(g) ? BEHAVIOR_GROUPS.indexOf(g) : BEHAVIOR_GROUPS.length)
  // Within a group, the behaviors made for the other kind of scene come last (still found by typing).
  const mode = sceneStore.getState().doc?.mode ?? '3d'
  const otherKind = (name: string) => (mode === '2d' ? ONLY_3D_BEHAVIORS.has(name) : ONLY_2D_BEHAVIORS.has(name))
  const sorted = [...addable].sort((a, b) => rank(groupOf(a)) - rank(groupOf(b)) || Number(otherKind(a.name)) - Number(otherKind(b.name)))
  const items: SearchListItem[] = [
    ...sorted.map((info) => ({
      value: info.name,
      label: humanizeBehaviorName(info.name),
      description: firstLine(info.description) || undefined,
      icon: Zap,
      iconClassName: 'text-accent-hover',
      keywords: `${info.name} behavior ${info.category ?? ''} ${(info.events ?? []).map((e) => e.label ?? e.name).join(' ')}`,
      group: groupOf(info),
    })),
    ...(['Looks', 'Physics'] as const).flatMap((group) =>
      missing
        .filter((k) => BUILTIN_META[k].group === group)
        .map((k) => ({
          value: BUILTIN_PREFIX + k,
          label: BUILTIN_META[k].title,
          description: BUILTIN_META[k].description,
          icon: BUILTIN_META[k].icon,
          keywords: `${k} ${BUILTIN_META[k].noun} component`,
          group: GROUP_TITLES[group],
        })),
    ),
    // A joint (shared/joint): kept with Physics, brings a body and collider where missing.
    ...(components.some((c) => !jointOf(c as Record<string, unknown>))
      ? [{ value: JOINT, label: 'Joint', description: 'Hinge, rope, slider or weld to another object or the world', icon: Link2, keywords: 'joint hinge rope slider spring ball weld chain door pendulum swing connect attach constraint', group: GROUP_TITLES.Physics }]
      : []),
  ]

  const add = (name: string) => {
    onDone()
    if (name === CUSTOM) {
      onCustom()
      return
    }
    if (name === JOINT) {
      const doc = sceneStore.getState().doc
      const brought = ids.some((id) => { const e = entityById(doc, id); return !!e && missingPhysics(e).length > 0 })
      addJoint(ids)
      if (brought) toast('Joint added with Physics and Collision', { description: 'It needs them to swing. Pick what it connects to in its Joint settings; empty holds it to the world.' })
      return
    }
    if (name.startsWith(BUILTIN_PREFIX)) {
      const k = name.slice(BUILTIN_PREFIX.length) as BuiltinComponentKey
      commitEntities(
        () => `Add ${BUILTIN_META[k].noun} to ${describeEntities(ids)}`,
        ids,
        (e) => (e.components[k] ? null : { components: { [k]: builtinDefaults(k) } }),
      )
      return
    }
    if (name === CREATE) {
      draftAgentRequest(
        `Create a new behavior and attach it to ${describeForAgent(ids)} in ${sceneStore.getState().path ?? 'the open scene'}. Give it settings I can tune in the inspector.\n\nWhat it should do: `,
      )
      return
    }
    // What the behavior declares it needs (Physics, Collision) comes with it, in the same undo step.
    const info = behaviors.find((b) => b.name === name)
    const doc = sceneStore.getState().doc
    const brought = new Set<string>(ids.flatMap((id) => { const e = entityById(doc, id); return e ? missingNeeds(e, info) : [] }))
    for (const other of info?.needs?.behaviors ?? []) if (ids.some((id) => !entityById(doc, id)?.components.behaviors?.[other])) brought.add(`behavior:${other}`)
    commitEntities(() => `Add ${humanizeBehaviorName(name)} to ${describeEntities(ids)}`, ids, (e) => addBehaviorWithNeedsPatch(e, name, info))
    if (brought.size) {
      const parts = [...brought].map((k) => (k.startsWith('behavior:') ? humanizeBehaviorName(k.slice(9)) : BUILTIN_META[k as 'body' | 'collider'].title))
      toast(`${humanizeBehaviorName(name)} added with ${parts.join(' and ')}`, { description: 'It needs them to work. Undo removes all of it; each can be removed on its own from its ⋯ menu.' })
    }
  }

  const header: ReactNode =
    !loaded || buildStatus === 'building' ? (
      <div className="flex items-center gap-2 px-3 pb-1.5 text-xs text-fg-subtle">
        <Spinner size={12} label={null} />
        {loaded ? 'Updating the list…' : 'Loading your behaviors…'}
      </div>
    ) : buildStatus === 'failed' ? (
      <div className="flex gap-1.5 px-3 pb-1.5 text-xs text-warning">
        <TriangleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
        The game’s code has a problem, so this list may be out of date.
      </div>
    ) : null

  const noBehaviors = !loaded
    ? 'Looking for behaviors…'
    : behaviors.length === 0
      ? 'Your game has no behaviors yet. Describe one and the AI writes it.'
      : 'Every behavior is already on it.'
  return (
    <SearchList
      items={items}
      actions={[
        { value: CREATE, label: 'Create a new behavior…', description: 'Describe what it should do; the AI writes it', icon: Sparkles, iconClassName: 'text-accent-hover' },
        { value: CUSTOM, label: 'Custom data…', description: 'A named value for game code and the AI', icon: Braces },
      ]}
      placeholder="Search behaviors, physics, lights…"
      aria-label="Add to the object"
      header={
        <>
          {header}
          {loaded && !addable.length ? <p className="px-3 pb-1 text-xs text-fg-subtle">{noBehaviors}</p> : null}
        </>
      }
      empty="Nothing matches."
      maxHeight={340}
      onSelect={add}
    />
  )
}

/** The one Add at the bottom of the inspector. */
export function AddComponent({ ids }: { ids: readonly string[] }) {
  const [open, setOpen] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [key, setKey] = useState('')
  const [touched, setTouched] = useState(false)

  const error = validateKey(key, ids)
  const addCustom = () => {
    setTouched(true)
    if (error) return
    const k = key.trim()
    commitEntities(() => `Add ${k} to ${describeEntities(ids)}`, ids, () => ({ components: { [k]: {} } }))
    setCustomOpen(false)
  }

  return (
    <div className="flex px-3 py-3">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="secondary" size="sm" icon={Plus} className="min-w-0 flex-1" aria-label="Add a behavior, physics, a light…">
            Add
          </Button>
        </PopoverTrigger>
        <PopoverContent padded={false} align="center" className="w-[min(340px,calc(100vw-32px))]">
          {open ? (
            <AddList
              ids={ids}
              onDone={() => setOpen(false)}
              onCustom={() => {
                setKey('')
                setTouched(false)
                setCustomOpen(true)
              }}
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent
          title="Add custom data"
          description="Custom data is a named value (any JSON) that game code and the AI can read. It starts as {}."
          size="sm"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setCustomOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" disabled={touched && !!error} onClick={addCustom}>
                Add
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-1.5">
            <Input
              size="md"
              mono
              autoFocus
              value={key}
              placeholder="health"
              aria-label="Name of the data"
              invalid={touched && !!error}
              onChange={(event) => setKey(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addCustom()
                }
              }}
            />
            <p className="min-h-4 text-xs text-danger">{touched && error ? error : ''}</p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
