/**
 * Inspector panel: properties of the selection (transform, built-in and
 * custom components, add component), or scene settings when nothing is
 * selected. Every section subscribes to its own slice of the selected
 * entities, so scrubbing one value re-renders only that section.
 */
import { FolderOpen, SlidersHorizontal } from 'lucide-react'
import { BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import type { BuiltinComponentKey, SceneDoc } from '@shared/scene'
import { EmptyState, Panel, PanelBody, PanelHeader } from '@/components/ui'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { AddComponent } from './AddComponent'
import { BuiltinSection } from './BuiltinSection'
import { CustomSection } from './CustomSection'
import { entityById } from './edit'
import { EntityHeader } from './EntityHeader'
import { SceneSettings } from './SceneSettings'
import { TransformSection } from './TransformSection'

const BUILTIN = BUILTIN_COMPONENT_KEYS as readonly string[]
/** Narrow docks give the label column less room so three-axis fields keep their values readable. */
const NARROW_LABELS = '@max-[300px]:[--field-label-width:72px]'

/**
 * Component keys shared by every selected entity (built-ins first, then custom
 * keys in the primary's order), plus how many keys only some entities have.
 * Encoded as a string so the selector result is a stable primitive.
 */
function componentLayout(doc: SceneDoc | null, selection: readonly string[]): string {
  const entities = selection.map((id) => entityById(doc, id)).filter((e) => e !== undefined)
  const primary = entities[entities.length - 1]
  if (!primary) return ''
  const keySets = entities.map((e) => new Set(Object.keys(e.components)))
  const all = new Set(keySets.flatMap((s) => [...s]))
  const shared = [...all].filter((k) => keySets.every((s) => s.has(k)))
  const builtins = BUILTIN_COMPONENT_KEYS.filter((k) => shared.includes(k))
  const primaryOrder = Object.keys(primary.components)
  const custom = primaryOrder.filter((k) => !BUILTIN.includes(k) && shared.includes(k))
  return JSON.stringify([builtins, custom, all.size - shared.length])
}

export function InspectorPanel() {
  const project = useProjectStore((s) => s.project)
  const hasDoc = useSceneStore((s) => s.doc !== null)
  const selection = useSceneStore((s) => s.selection)
  const layout = useSceneStore((s) => componentLayout(s.doc, s.selection))

  const header = (
    <PanelHeader title="Inspector" icon={SlidersHorizontal} count={selection.length > 1 ? selection.length : undefined} />
  )

  if (!project || !hasDoc) {
    return (
      <Panel aria-label="Inspector">
        {header}
        <EmptyState
          icon={FolderOpen}
          title={project ? 'No scene open' : 'No project open'}
          description={project ? 'Open a scene to inspect its entities.' : 'Open or create a project to get started.'}
        />
      </Panel>
    )
  }

  if (!selection.length || !layout) {
    return (
      <Panel aria-label="Inspector" className="@container">
        {header}
        <PanelBody className={NARROW_LABELS}>
          <SceneSettings />
        </PanelBody>
      </Panel>
    )
  }

  const [builtins, custom, hidden] = JSON.parse(layout) as [BuiltinComponentKey[], string[], number]

  return (
    <Panel aria-label="Inspector" className="@container">
      {header}
      <EntityHeader ids={selection} />
      <PanelBody className={NARROW_LABELS}>
        <TransformSection ids={selection} />
        {builtins.map((key) => (
          <BuiltinSection key={key} componentKey={key} ids={selection} />
        ))}
        {custom.map((key) => (
          <CustomSection key={key} componentKey={key} ids={selection} />
        ))}
        {hidden > 0 ? (
          <p className="border-b border-line px-3 py-2 text-xs text-fg-subtle">
            {hidden === 1 ? '1 component is' : `${hidden} components are`} not shared by all selected entities and
            {hidden === 1 ? ' is' : ' are'} hidden.
          </p>
        ) : null}
        <AddComponent ids={selection} />
      </PanelBody>
    </Panel>
  )
}
