/**
 * The settings of what the game made while playing, where it was clicked: the
 * reusable object it is a copy of, changed in its own file (world/originals.ts).
 * First what it does (its behaviors), then the part that was clicked: its
 * place, look and physics, with the way to its other parts.
 */
import { useMemo, useState } from 'react'
import { BUILTIN_COMPONENT_KEYS, type BuiltinComponentKey } from '@shared/scene'
import { FieldScope } from '@/components/ui'
import { BehaviorCard } from '@/panels/inspector/BehaviorCard'
import { BuiltinSection } from '@/panels/inspector/BuiltinSection'
import { ObjectPath } from '@/panels/inspector/ObjectPath'
import { TransformSection } from '@/panels/inspector/TransformSection'
import { normalizeObjectPath } from '@shared/objects/format'
import { originalDoc, originalId, originalRootId, useOriginals } from '@/world/originals'

export function OriginalSettings({ file, part }: { file: string; part: string | null }) {
  useOriginals((s) => s.version)
  const root = originalRootId(file)
  const doc = originalDoc(file)
  const [picked, setPicked] = useState<string | null>(() => (part === null ? null : originalId(normalizeObjectPath(file), part)))
  const whole = doc?.entities.find((e) => e.id === root)
  const shown = doc?.entities.find((e) => e.id === picked) ?? whole
  // The same lists while a value is dragged: a card's drag belongs to its list.
  const wholeId = whole?.id ?? ''
  const shownId = shown?.id ?? ''
  const wholeIds = useMemo(() => [wholeId], [wholeId])
  const shownIds = useMemo(() => [shownId], [shownId])
  if (!doc || !whole || !shown) return null
  const behaviors = (ids: string[], names: string[]) =>
    names.map((name, index) => (
      <FieldScope.Provider key={`${ids[0]}.${name}`} value={`behaviors.${name}`}>
        <BehaviorCard name={name} ids={ids} index={index} count={names.length} />
      </FieldScope.Provider>
    ))
  const looks = BUILTIN_COMPONENT_KEYS.filter((key) => shown.components[key]) as BuiltinComponentKey[]
  const own = shown.id === whole.id ? [] : Object.keys(shown.components.behaviors ?? {})
  return (
    <div data-testid="original-settings">
      {behaviors(wholeIds, Object.keys(whole.components.behaviors ?? {}))}
      {doc.entities.length > 1 ? (
        <div className="flex h-7 items-center gap-1.5 border-b border-line bg-raised px-3 text-xs">
          <span className="shrink-0 text-fg-subtle">{shown.id === whole.id ? 'The whole of it:' : 'Its part:'}</span>
          <span className="truncate font-medium text-fg" data-testid="original-part">{shown.name}</span>
        </div>
      ) : null}
      <ObjectPath ids={shownIds} doc={doc} pick={setPicked} />
      <FieldScope.Provider value="transform">
        <TransformSection ids={shownIds} />
      </FieldScope.Provider>
      {behaviors(shownIds, own)}
      {looks.map((key) => (
        <FieldScope.Provider key={`${shown.id}.${key}`} value={key}>
          <BuiltinSection componentKey={key} ids={shownIds} />
        </FieldScope.Provider>
      ))}
    </div>
  )
}
