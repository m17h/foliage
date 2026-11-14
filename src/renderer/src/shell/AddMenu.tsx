/**
 * The Add menu's rows, rendered from `add-items.ts` for a dropdown (toolbar,
 * Objects panel +) or a context menu (right-click in the Objects panel).
 */
import { Fragment } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { Brush, Gamepad2, Import, MountainSnow, PersonStanding } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui'
import { toast } from '@/components/ui'
import type { IconSource } from '@/components/ui'
import { ColliderComponentSchema } from '@shared/scene'
import type { Entity } from '@shared/scene'
import type { EntityPreset } from '@shared/scene-ops'
import { importWithPicker } from '@/panels/assets/import'
import { openNewCharacterDialog } from '@/panels/character/character-store'
import { newPixelArt } from '@/panels/pixel/NewPixelArtDialog'
import { PRESET_GROUPS } from '@/panels/hierarchy/entity-kind'
import { newTerrain } from '@/terrain/NewTerrainDialog'
import { terrainStandPoint } from '@/terrain/actions'
import { getViewportHandle } from '@/viewport/handle'
import { sceneStore, useSceneStore } from '@/store/scene'
import { addPlayableCharacter } from './playable-character'
import { addMenuLayout } from './add-items'
import type { AddAction, AddGroup, AddItem, AddItemId, SceneKind } from './add-items'

const ACTION_ICONS: Record<AddAction, LucideIcon> = {
  'playable-character': Gamepad2,
  terrain: MountainSnow,
  'pixel-art': Brush,
  'layered-character': PersonStanding,
  import: Import,
}

const PRESET_ICONS = new Map<string, LucideIcon>(PRESET_GROUPS.flatMap((group) => group.items.map((entry) => [entry.preset, entry.icon] as const)))

export function addItemIcon(id: AddItemId): LucideIcon {
  return (ACTION_ICONS as Record<string, LucideIcon>)[id] ?? PRESET_ICONS.get(id) ?? Import
}

const SHAPES = new Set<EntityPreset>(['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'])

/**
 * Parts that come with a preset added by hand (Add menus, palette): a shape
 * is solid, like in every other editor (Collision that matches the shape, not
 * moving). The agent's tools create presets as they always did.
 */
export function presetExtras(preset: EntityPreset): Partial<Entity['components']> | undefined {
  return SHAPES.has(preset) ? { collider: ColliderComponentSchema.parse({}) } : undefined
}

/** Adds a preset object by hand: with its extras, at the root or under `parent`, selected. */
export function addPresetByHand(preset: EntityPreset, options: { parent?: string | null } = {}): string | null {
  return sceneStore.getState().createFromPreset(preset, { ...options, components: presetExtras(preset) })
}

/** Adds a character that runs on Play (see playable-character.ts), as one undo step, and selects it. */
export function addPlayableCharacterByHand(): void {
  const store = sceneStore.getState()
  if (!store.doc) return
  const standAt = terrainStandPoint()
  let result: ReturnType<typeof addPlayableCharacter> | null = null
  store.commit('Add playable character', (doc) => (result = addPlayableCharacter(doc, { standAt })).doc)
  const done = result as ReturnType<typeof addPlayableCharacter> | null
  if (!done) return
  store.select(done.player)
  // On a terrain the view may be far away or under a hill: look at the new character.
  if (standAt) getViewportHandle()?.frameAround([standAt[0], standAt[1] + 1, standAt[2]], 7)
  const where = done.ground ? 'It has a ground to run on' : standAt ? 'It stands on the terrain' : 'It is at the middle of the scene'
  const camera = done.cameraAdded ? 'a new camera follows it' : 'the camera follows it'
  toast('Player added', { description: `${where} and ${camera}. Press Play to run around (WASD or a controller).` })
}

/** Runs an Add item that is not a preset. */
export function runAddAction(id: AddAction): void {
  if (id === 'playable-character') addPlayableCharacterByHand()
  else if (id === 'terrain') newTerrain()
  else if (id === 'pixel-art') newPixelArt()
  else if (id === 'layered-character') openNewCharacterDialog()
  else void importWithPicker()
}

/** The kind of the open scene. */
export function useSceneKind(): SceneKind {
  return useSceneStore((s) => (s.doc?.mode === '2d' ? '2d' : '3d'))
}

interface Parts {
  Item: ComponentType<{ icon?: IconSource; onSelect?: () => void; children?: ReactNode; 'data-testid'?: string }>
  Label: ComponentType<{ children?: ReactNode }>
  Separator: ComponentType
  Sub: ComponentType<{ children?: ReactNode }>
  SubTrigger: ComponentType<{ children?: ReactNode }>
  SubContent: ComponentType<{ children?: ReactNode; className?: string }>
}

const DROPDOWN: Parts = {
  Item: DropdownMenuItem,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
}
const CONTEXT: Parts = {
  Item: ContextMenuItem,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
}

function Groups({ groups, parts, onPreset, presetsOnly }: { groups: AddGroup[]; parts: Parts; onPreset: (preset: EntityPreset) => void; presetsOnly?: boolean }) {
  const { Item, Label, Separator } = parts
  const shown = groups.map((group) => ({ ...group, items: group.items.filter((i) => !presetsOnly || i.preset) })).filter((g) => g.items.length)
  const pick = (entry: AddItem) => (entry.preset ? onPreset(entry.id as EntityPreset) : runAddAction(entry.id as AddAction))
  return (
    <>
      {shown.map((group, index) => (
        <Fragment key={group.label ?? group.items[0]!.id}>
          {index > 0 ? <Separator /> : null}
          {group.label ? <Label>{group.label}</Label> : null}
          {group.items.map((entry) => (
            <Item key={entry.id} icon={addItemIcon(entry.id)} onSelect={() => pick(entry)} data-testid={entry.id === 'terrain' ? 'add-terrain' : undefined}>
              {entry.label}
            </Item>
          ))}
        </Fragment>
      ))}
    </>
  )
}

/**
 * Rows of an Add menu for the open scene's kind. `presetsOnly` leaves out
 * the rows that open a dialog (used by "Add child", which places the new
 * object under the clicked one).
 */
export function AddMenuItems({ menu, onPreset, presetsOnly }: { menu: 'dropdown' | 'context'; onPreset: (preset: EntityPreset) => void; presetsOnly?: boolean }) {
  const kind = useSceneKind()
  const layout = addMenuLayout(kind)
  const parts = menu === 'dropdown' ? DROPDOWN : CONTEXT
  const { Separator, Sub, SubTrigger, SubContent } = parts
  return (
    <>
      <Groups groups={layout.main} parts={parts} onPreset={onPreset} presetsOnly={presetsOnly} />
      <Separator />
      <Sub>
        <SubTrigger>{layout.other.label}</SubTrigger>
        <SubContent className="min-w-48">
          <Groups groups={layout.other.groups} parts={parts} onPreset={onPreset} presetsOnly={presetsOnly} />
        </SubContent>
      </Sub>
    </>
  )
}
