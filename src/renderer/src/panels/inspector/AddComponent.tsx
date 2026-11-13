/**
 * Bottom of the inspector: "Add behavior" (what most users add most often:
 * game mechanics written by the agent) next to "Add component" (built-in
 * looks and physics, plus custom data for advanced use).
 */
import { useState } from 'react'
import { Braces, Plus, Sparkles, TriangleAlert, Zap } from 'lucide-react'
import { BEHAVIORS_KEY, BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import type { BuiltinComponentKey } from '@shared/scene'
import {
  Button,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchList,
  Spinner,
} from '@/components/ui'
import type { SearchListItem } from '@/components/ui'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { usePlayStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { BUILTIN_META, builtinDefaults } from './BuiltinSection'
import { describeForAgent } from './BehaviorCard'
import { addBehaviorPatch, addableBehaviors, humanizeBehaviorName } from './behavior-model'
import { commitEntities, describeEntities, entityById, useEntitySlice } from './edit'

const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const CREATE = '\u0000create'

function validateKey(key: string, ids: readonly string[]): string | null {
  const trimmed = key.trim()
  if (!trimmed) return 'Enter a key.'
  if ((BUILTIN_COMPONENT_KEYS as readonly string[]).includes(trimmed) || trimmed === BEHAVIORS_KEY) {
    return `"${trimmed}" is a built-in component.`
  }
  if (RESERVED.has(trimmed)) return `"${trimmed}" is not allowed.`
  const doc = sceneStore.getState().doc
  if (ids.some((id) => Object.hasOwn(entityById(doc, id)?.components ?? {}, trimmed))) {
    return ids.length > 1 ? `Some selected entities already have "${trimmed}".` : `This entity already has "${trimmed}".`
  }
  return null
}

function firstLine(text: string, max = 90): string {
  const line = text.split('\n').find((l) => l.trim())?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

function BehaviorList({ ids, onDone }: { ids: readonly string[]; onDone: () => void }) {
  const behaviors = usePlayStore((s) => s.behaviors)
  const loaded = usePlayStore((s) => s.behaviorsLoaded)
  const buildStatus = usePlayStore((s) => s.buildStatus)
  const attached = useEntitySlice(ids, (e) => e.components.behaviors)
  const addable = addableBehaviors(behaviors, attached)

  const items: SearchListItem[] = addable.map((info) => ({
    value: info.name,
    label: humanizeBehaviorName(info.name),
    description: firstLine(info.description) || undefined,
    icon: Zap,
    iconClassName: 'text-accent-hover',
    keywords: info.name,
  }))

  const add = (name: string) => {
    onDone()
    if (name === CREATE) {
      draftAgentRequest(
        `Create a new behavior and attach it to ${describeForAgent(ids)} in ${sceneStore.getState().path ?? 'the open scene'}. Give it settings I can tune in the inspector.\n\nWhat it should do: `,
      )
      return
    }
    commitEntities(() => `Add ${humanizeBehaviorName(name)} to ${describeEntities(ids)}`, ids, (e) => addBehaviorPatch(e, name))
  }

  const header =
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

  return (
    <SearchList
      items={items}
      actions={[{ value: CREATE, label: 'Create a new behavior…', icon: Sparkles, iconClassName: 'text-accent-hover' }]}
      placeholder="Search behaviors"
      aria-label="Behaviors"
      header={header}
      empty={
        !loaded
          ? 'Looking for behaviors…'
          : behaviors.length === 0
            ? 'Your game has no behaviors yet. Describe one and the AI writes it.'
            : addable.length === 0
              ? 'Every behavior is already attached.'
              : 'No behavior matches.'
      }
      maxHeight={300}
      onSelect={add}
    />
  )
}

function AddBehavior({ ids }: { ids: readonly string[] }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="sm" icon={Zap} className="min-w-0 flex-1">
          <span className="hidden @min-[300px]:inline">Add behavior</span>
          <span className="@min-[300px]:hidden">Behavior</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent padded={false} align="start" className="w-[min(320px,calc(100vw-32px))]">
        {open ? <BehaviorList ids={ids} onDone={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

/** "Add behavior" and "Add component" at the bottom of the inspector. */
export function AddComponent({ ids }: { ids: readonly string[] }) {
  const components = useEntitySlice(ids, (e) => e.components)
  const [customOpen, setCustomOpen] = useState(false)
  const [key, setKey] = useState('')
  const [touched, setTouched] = useState(false)

  // Built-ins missing from at least one selected entity.
  const missing = BUILTIN_COMPONENT_KEYS.filter((k) => components.some((c) => !c[k]))

  const addBuiltin = (k: BuiltinComponentKey) =>
    commitEntities(
      () => `Add ${BUILTIN_META[k].noun} to ${describeEntities(ids)}`,
      ids,
      (e) => (e.components[k] ? null : { components: { [k]: builtinDefaults(k) } }),
    )

  const error = validateKey(key, ids)
  const addCustom = () => {
    setTouched(true)
    if (error) return
    const k = key.trim()
    commitEntities(() => `Add ${k} to ${describeEntities(ids)}`, ids, () => ({ components: { [k]: {} } }))
    setCustomOpen(false)
  }

  const groups = (['Looks', 'Physics'] as const).map((group) => ({
    group,
    keys: BUILTIN_COMPONENT_KEYS.filter((k) => BUILTIN_META[k].group === group),
  }))

  return (
    <div className="flex gap-1.5 px-3 py-3">
      <AddBehavior ids={ids} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm" icon={Plus} className="min-w-0 flex-1">
            <span className="hidden @min-[300px]:inline">Add component</span>
            <span className="@min-[300px]:hidden">Component</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {groups.map(({ group, keys }, index) => (
            <div key={group} role="group" aria-label={group}>
              {index > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuLabel>{group}</DropdownMenuLabel>
              {keys.map((k) => (
                <DropdownMenuItem key={k} icon={BUILTIN_META[k].icon} disabled={!missing.includes(k)} onSelect={() => addBuiltin(k)}>
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0">{BUILTIN_META[k].title}</span>
                    <span className="truncate text-xs text-fg-subtle">{BUILTIN_META[k].description}</span>
                  </span>
                </DropdownMenuItem>
              ))}
            </div>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            icon={Braces}
            onSelect={() => {
              setKey('')
              setTouched(false)
              setCustomOpen(true)
            }}
          >
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0">Custom data…</span>
              <span className="truncate text-xs text-fg-subtle">For game code and agents</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent
          title="Add custom component"
          description="Custom components hold any JSON data for your game code and agents. The value starts as {}."
          size="sm"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setCustomOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" disabled={touched && !!error} onClick={addCustom}>
                Add component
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
              aria-label="Component key"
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
