/**
 * Visual identity of an entity (icon, tint, short type label), derived from
 * its components. Shared by the hierarchy rows and the inspector header.
 */
import {
  Box,
  Circle,
  Cone,
  Cuboid,
  Cylinder,
  Image,
  Lightbulb,
  MountainSnow,
  PaintbrushVertical,
  Sparkles,
  Stamp,
  Route,
  Move3d,
  Pill,
  Puzzle,
  Spotlight,
  Square,
  Sun,
  SunDim,
  Torus,
  Video,
  Volume2,
  Clapperboard,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Components, Entity, LightKind, MeshShape } from '@shared/scene'
import { BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import { looksLikePath } from '@shared/path/format'
import { looksLikeSequence } from '@shared/sequence/format'
import type { EntityPreset } from '@shared/scene-ops'

export const MESH_ICONS: Record<MeshShape, LucideIcon> = {
  box: Box,
  sphere: Circle,
  plane: Square,
  cylinder: Cylinder,
  cone: Cone,
  capsule: Pill,
  torus: Torus,
}

export const LIGHT_ICONS: Record<LightKind, LucideIcon> = {
  directional: Sun,
  point: Lightbulb,
  spot: Spotlight,
  ambient: SunDim,
}

export const CAMERA_ICON = Video
export const SPRITE_ICON = Image
export const MODEL_ICON = Cuboid
export const EMPTY_ICON = Move3d
export const CUSTOM_ICON = Puzzle

/** Icon tints (token classes only). */
export const TONE = {
  mesh: 'text-fg-muted',
  light: 'text-warning',
  camera: 'text-info',
  sprite: 'text-success',
  model: 'text-warning',
  empty: 'text-fg-subtle',
  custom: 'text-fg-subtle',
} as const

export interface EntityVisual {
  icon: LucideIcon
  tone: string
  /** Short type label, e.g. "Box shape", "Point light". */
  label: string
}

const MESH_LABEL: Record<MeshShape, string> = {
  box: 'Cube',
  sphere: 'Sphere',
  plane: 'Plane',
  cylinder: 'Cylinder',
  cone: 'Cone',
  capsule: 'Capsule',
  torus: 'Torus',
}

const LIGHT_LABEL: Record<LightKind, string> = {
  directional: 'Directional light',
  point: 'Point light',
  spot: 'Spot light',
  ambient: 'Ambient light',
}

/** Component keys that are bookkeeping, not what an object is (tags, world building marks, surface settings). */
const QUIET_KEYS = new Set(['tags', 'surface', 'copyOf', 'locked', 'paintedSources', 'objectAbout', '__placeholderPart', 'behaviors'])

/** "playerStats" or "player_stats" -> "Player stats". */
function sentence(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Camera wins over light wins over sprite wins over model wins over mesh, mirroring how prominent each is in the scene. */
export function entityVisual(entity: Entity): EntityVisual {
  return componentsVisual(entity.components)
}

export function componentsVisual(components: Components): EntityVisual {
  const { camera, light, mesh, sprite, model } = components
  if (camera) return { icon: CAMERA_ICON, tone: TONE.camera, label: 'Camera' }
  if (light) return { icon: LIGHT_ICONS[light.kind] ?? Lightbulb, tone: TONE.light, label: LIGHT_LABEL[light.kind] ?? 'Light' }
  if (sprite) return { icon: SPRITE_ICON, tone: TONE.sprite, label: sprite.image ? 'Sprite' : 'Sprite (no image)' }
  if (model) return { icon: MODEL_ICON, tone: TONE.model, label: model.file ? '3D model' : '3D model (no file)' }
  if (mesh) return { icon: MESH_ICONS[mesh.shape] ?? Box, tone: TONE.mesh, label: `${MESH_LABEL[mesh.shape] ?? 'Simple'} shape` }
  if ((components as Record<string, unknown>).terrain) return { icon: MountainSnow, tone: TONE.mesh, label: 'Terrain' }
  // Particle effects (renderer/src/effects): fire, smoke, magic...
  if ((components as Record<string, unknown>).effect) return { icon: Sparkles, tone: TONE.light, label: 'Effect' }
  // Sounds (renderer/src/sound): an object that plays a sound.
  if ((components as Record<string, unknown>).sound) return { icon: Volume2, tone: TONE.camera, label: 'Sound' }
  // Decals (renderer/src/surfaces): an image or material projected onto what is under it.
  if ((components as Record<string, unknown>).decal) return { icon: Stamp, tone: TONE.mesh, label: 'Decal' }
  // Paths (renderer/src/paths): a route that platforms and enemies follow.
  if (looksLikePath((components as Record<string, unknown>).path)) return { icon: Route, tone: TONE.empty, label: 'Path' }
  // Sequences (renderer/src/sequences): a timeline of keys.
  if (looksLikeSequence((components as Record<string, unknown>).sequence)) return { icon: Clapperboard, tone: TONE.empty, label: 'Sequence' }
  // What the place brush painted (world building): a group of copies.
  if ((components as Record<string, unknown>).paintedGroup) return { icon: PaintbrushVertical, tone: TONE.empty, label: 'Painted with the brush' }
  // Anything else says what its own part is ("Sound", "Health"...), in sentence case; housekeeping keys do not count.
  const custom = Object.keys(components).filter((key) => !(BUILTIN_COMPONENT_KEYS as readonly string[]).includes(key) && !QUIET_KEYS.has(key))
  if (custom.length === 1) return { icon: CUSTOM_ICON, tone: TONE.custom, label: sentence(custom[0]!) }
  if (custom.length) return { icon: CUSTOM_ICON, tone: TONE.custom, label: 'Object' }
  return { icon: EMPTY_ICON, tone: TONE.empty, label: 'Empty object' }
}

/** Entity presets grouped the way the Add menus show them. */
export const PRESET_GROUPS: ReadonlyArray<{ label: string | null; items: ReadonlyArray<{ preset: EntityPreset; icon: LucideIcon; tone: string }> }> = [
  { label: null, items: [{ preset: 'empty', icon: EMPTY_ICON, tone: TONE.empty }] },
  {
    label: 'Shapes',
    items: (['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'] as const).map((shape) => ({
      preset: shape,
      icon: MESH_ICONS[shape],
      tone: TONE.mesh,
    })),
  },
  { label: '3D models', items: [{ preset: 'model', icon: MODEL_ICON, tone: TONE.model }] },
  { label: '2D', items: [{ preset: 'sprite', icon: SPRITE_ICON, tone: TONE.sprite }] },
  {
    label: 'Lights',
    items: [
      { preset: 'directional-light', icon: LIGHT_ICONS.directional, tone: TONE.light },
      { preset: 'point-light', icon: LIGHT_ICONS.point, tone: TONE.light },
      { preset: 'spot-light', icon: LIGHT_ICONS.spot, tone: TONE.light },
    ],
  },
  { label: null, items: [{ preset: 'camera', icon: CAMERA_ICON, tone: TONE.camera }] },
]
