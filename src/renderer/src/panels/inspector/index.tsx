/**
 * Inspector panel: properties of the selection (transform, behavior cards,
 * built-in components, custom components, add behavior / component),
 * or scene settings when nothing is selected. Every section subscribes to its own slice of the selected
 * entities, so scrubbing one value re-renders only that section.
 */
import { Fragment } from 'react'
import { FolderOpen, SlidersHorizontal } from 'lucide-react'
import { BEHAVIORS_KEY, BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import type { BuiltinComponentKey, SceneDoc } from '@shared/scene'
import { EmptyState, Panel, PanelBody, PanelHeader } from '@/components/ui'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { AddComponent } from './AddComponent'
import { BehaviorCard } from './BehaviorCard'
import { behaviorLayout } from './behavior-model'
import { BuiltinSection } from './BuiltinSection'
import { CustomSection } from './CustomSection'
import { entityById } from './edit'
import { EntityHeader } from './EntityHeader'
import { SceneSettings } from './SceneSettings'
import { TransformSection } from './TransformSection'
import { TagsSection } from './TagsSection'
import { TerrainSection } from '@/terrain/TerrainSection'
import { TilemapSection } from '@/tilemap/TilemapSection'
import { EffectSection } from '@/effects/EffectSection'
import { EffectFileSection } from '@/effects/EffectFileSection'
import { SoundSection } from '@/sound/SoundSection'
import { DecalSection } from '@/surfaces/DecalSection'
import { PathSection } from '@/paths/PathSection'
import { JointSection } from '@/joints/JointSection'
import { SequenceSection } from '@/sequences/SequenceSection'
import { SplatSection } from '@/splats/SplatSection'
import { SplatWorldSection } from '@/splats/world/SplatWorldSection'
import { ObjectLayerField, SpriteLayeringSection } from '@/layers2d/inspector'
import { FieldScope } from '@/components/ui'
import { CopyBar, CopyFieldMarks, useCopyKind } from '@/world/ui/CopyMarks'
import { WORLD_COMPONENT_KEYS } from '@/world/keys'
import { ObjectSettings, useEditingObject } from '@/world/ui/ObjectSettings'

const BUILTIN = BUILTIN_COMPONENT_KEYS as readonly string[]
/** Narrow docks give the label column less room so three-axis fields keep their values readable. */
const NARROW_LABELS = '@max-[300px]:[--field-label-width:72px]'

/**
 * Component keys shared by every selected entity (built-ins first, then custom
 * keys in the primary's order), plus how many keys only some entities have,
 * and the same for behaviors (shown as cards, never as a raw component).
 * Encoded as a string so the selector result is a stable primitive.
 */
function componentLayout(doc: SceneDoc | null, selection: readonly string[]): string {
  const entities = selection.map((id) => entityById(doc, id)).filter((e) => e !== undefined)
  const primary = entities[entities.length - 1]
  if (!primary) return ''
  const keySets = entities.map((e) => new Set(Object.keys(e.components).filter((k) => k !== BEHAVIORS_KEY)))
  const all = new Set(keySets.flatMap((s) => [...s]))
  const shared = [...all].filter((k) => keySets.every((s) => s.has(k)))
  const builtins = BUILTIN_COMPONENT_KEYS.filter((k) => shared.includes(k))
  const primaryOrder = Object.keys(primary.components)
  const custom = primaryOrder.filter((k) => !BUILTIN.includes(k) && shared.includes(k))
  const behaviors = behaviorLayout(entities.map((e) => e.components.behaviors))
  return JSON.stringify([builtins, custom, all.size - shared.length, behaviors.shared, behaviors.unshared])
}

function hiddenNote(components: number, behaviors: number): string | null {
  if (!components && !behaviors) return null
  const parts = [
    behaviors ? (behaviors === 1 ? '1 behavior' : `${behaviors} behaviors`) : null,
    components ? (components === 1 ? '1 other setting' : `${components} other settings`) : null,
  ].filter(Boolean)
  const one = components + behaviors === 1
  return `${parts.join(' and ')} ${one ? 'is' : 'are'} not on every selected object and ${one ? 'is' : 'are'} hidden.`
}

export function InspectorPanel() {
  const project = useProjectStore((s) => s.project)
  const hasDoc = useSceneStore((s) => s.doc !== null)
  const selection = useSceneStore((s) => s.selection)
  const layout = useSceneStore((s) => componentLayout(s.doc, s.selection))
  // A reusable object open on its own: its own settings instead of the scene's (world/ui/ObjectSettings).
  const editingObject = useEditingObject()
  // "Copy of Crate" in the header's kind line for a copy of a reusable object.
  const copyKind = useCopyKind(selection.length === 1 ? selection[0]! : null)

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
          description={project ? 'Open a scene to see its objects here.' : 'Open or create a project to get started.'}
        />
      </Panel>
    )
  }

  if (!selection.length || !layout) {
    return (
      <Panel aria-label="Inspector" className="@container">
        {header}
        <PanelBody className={NARROW_LABELS}>
          {editingObject ? <ObjectSettings file={editingObject} /> : <SceneSettings />}
        </PanelBody>
      </Panel>
    )
  }

  const [builtins, custom, hidden, behaviors, hiddenBehaviors] = JSON.parse(layout) as [
    BuiltinComponentKey[],
    string[],
    number,
    string[],
    number,
  ]
  const note = hiddenNote(hidden, hiddenBehaviors)

  return (
    <Panel aria-label="Inspector" className="@container">
      {header}
      <EntityHeader ids={selection} kind={copyKind} />
      {/* A copy of a reusable object: what it is a copy of, and marks where it differs (world/ui/CopyMarks). */}
      <CopyBar ids={selection} />
      <CopyFieldMarks ids={selection}>
      <PanelBody className={NARROW_LABELS}>
        {/* 2D scenes: the layer the objects are in (layers2d). */}
        <ObjectLayerField ids={selection} />
        <FieldScope.Provider value="transform"><TransformSection ids={selection} /></FieldScope.Provider>
        {/* Behaviors (game mechanics) first: they are what users tune most. */}
        {behaviors.map((name, index) => (
          <FieldScope.Provider key={name} value={`behaviors.${name}`}><BehaviorCard name={name} ids={selection} index={index} count={behaviors.length} /></FieldScope.Provider>
        ))}
        {builtins.map((key) => (
          <FieldScope.Provider key={key} value={key}><BuiltinSection componentKey={key} ids={selection} /></FieldScope.Provider>
        ))}
        {/* 2D sprites: mixing, glow, shadow, outline, recolor, extra images (layers2d). */}
        {builtins.includes('sprite') ? <SpriteLayeringSection ids={selection} /> : null}
        {custom.map((key) =>
          key === 'effect' ? (
            <Fragment key={key}>
              <EffectSection ids={selection} />
              {/* The effect's own settings (its file), edited without JSON (effects/EffectFileSection). */}
              <EffectFileSection ids={selection} />
            </Fragment>
          ) : key === 'sound' ? (
            <SoundSection key={key} ids={selection} />
          ) : key === 'terrain' ? (
            <TerrainSection key={key} id={selection[selection.length - 1]!} />
          ) : key === 'tilemap' ? (
            <TilemapSection key={key} id={selection[selection.length - 1]!} />
          ) : key === 'path' ? (
            <PathSection key={key} ids={selection} />
          ) : key === 'joint' ? (
            <JointSection key={key} ids={selection} />
          ) : key === 'sequence' ? (
            <SequenceSection key={key} ids={selection} />
          ) : key === 'decal' ? (
            <DecalSection key={key} ids={selection} />
          ) : key === 'splat' ? (
            <Fragment key={key}>
              <SplatSection ids={selection} />
              {/* Walking on it, collision, light for objects, shaping (splats/world). */}
              <SplatWorldSection ids={selection} />
            </Fragment>
          ) : key === 'tags' || key === 'surface' || key === 'links' || WORLD_COMPONENT_KEYS.has(key) ? null : (
            <CustomSection key={key} componentKey={key} ids={selection} />
          ),
        )}
        {/* Tags: a quiet last section, in plain words. */}
        {custom.includes('tags') ? <TagsSection ids={selection} /> : null}
        {note ? <p className="border-b border-line px-3 py-2 text-xs text-fg-subtle">{note}</p> : null}
        <AddComponent ids={selection} />
      </PanelBody>
      </CopyFieldMarks>
    </Panel>
  )
}
