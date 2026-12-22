/**
 * What belongs to an asset: the one place that says which files a copy gets
 * of its own and which stay shared. Used by Duplicate as unique in the world,
 * Duplicate in Assets and Claude (editor_command); `plan.ts` does the work.
 *
 * The rule in one sentence: a copy gets its own of everything it is MADE OF
 * (how it looks and sounds), so changing the copy never changes the original;
 * what it only POINTS AT or is made WITH stays shared.
 *
 *   kind               copied with it                              stays shared
 *   ----               --------------                              ------------
 *   reusable object    the files its parts look and sound like     objects its behaviors spawn, scenes and
 *                      (pictures, characters, models, materials,   screens they open, code; pieces of the
 *                      effects, sound recipes, painted layers,     built-in kits placed inside it
 *                      maps), other reusable objects placed
 *                      inside it
 *   pixel art          its exported image, sprite sheet and        reference pictures, shared paint code
 *                      normal map
 *   sprite sheet       its image and normal map (and the pixel
 *                      art they come from)
 *   image              the sprite sheet of the same name, the
 *                      pixel art it comes from
 *   layered character  every part picture (and the pixel art each  animation sets, another character's
 *                      comes from)                                 animations
 *   3D to pixel art    its three outputs and the 3D model          the project's style and palette
 *   3D model           its animation settings, the script or       animation packs (assets/motion)
 *                      .blend that makes it, its buffers and
 *                      textures (.gltf)
 *   material           its texture images                          materials used as layers
 *   effect             its pictures, its sound recipe              palette
 *   sound, song        itself, the code it is made by              recordings it plays
 *   tile map, terrain  its data folder                             tile sets, ground textures, scattered models
 *   scene              its tile maps, terrains and painted layers  the objects' originals and all other art
 *   screen (ui), plan board, filter, style, animation set, recording, any other file: itself only
 *   behavior code      itself, under a name of its own             code it imports
 *
 * Two decisions worth knowing:
 * - The 3D model of a "3D to pixel art" recipe is copied. Colors, size and
 *   outline live in the recipe, so sharing the model would do for a recolor,
 *   but "give the icy one spikes" changes the model file, and then both would
 *   grow them.
 * - Recordings (.wav, .mp3...) are never changed in place by the editor or
 *   its AI, and can be large: they stay shared when something else names them.
 *
 * Built-in art (`builtin:...`) is no file and is always shared: nothing can
 * change it.
 */
import { animatorPathFor } from '../animator/format'
import { BAKE_FILE_SUFFIX } from '../bake/recipe'
import { BLENDER_SCRIPT_SUFFIX } from '../blender'
import { BOARD_SUFFIX } from '../board'
import { EFFECT_FILE_SUFFIX } from '../effects/format'
import { FILTER_SUFFIX } from '../filters/format'
import { MATERIAL_FILE_SUFFIX } from '../material'
import { MOTION_SIDECAR_SUFFIX, sidecarPathFor } from '../motion/format'
import { COPY_KEY, OBJECT_FILE_SUFFIX } from '../objects/format'
import { KIT_DIR } from '../objects/kit'
import { KIT2D_DIR } from '../kit2d/catalog'
import { PIXEL_FILE_SUFFIX } from '../pixel/format'
import { PIXEL_STYLE_SUFFIX } from '../pixel/styles'
import { RIG_ANIMS_SUFFIX, RIG_FILE_SUFFIX } from '../rig/format'
import { isModelPath, SCENE_FILE_SUFFIX, type Entity } from '../scene'
import { isAudioPath, SOUND_FILE_SUFFIX } from '../sound/format'
import { isImagePath, SPRITE_FILE_SUFFIX } from '../sprite'
import { PAINT_SUFFIX } from '../surface/component'
import { TERRAIN_FILE_SUFFIX } from '../terrain/format'
import { TILEMAP_FILE_SUFFIX } from '../tilemap/format'
import { UI_DOC_SUFFIX } from '../ui-doc/format'
import { ANIMATOR_SUFFIX } from '../animator/format'
import type { JsonPath } from './json-text'
import { mapStrings } from './json-text'

export type AssetKind =
  | 'object' | 'scene' | 'pixel' | 'sprite' | 'image' | 'paint' | 'character' | 'animations' | 'bake' | 'style' | 'model' | 'model-part'
  | 'material' | 'effect' | 'sound' | 'song' | 'recording' | 'tilemap' | 'terrain' | 'screen' | 'board' | 'filter' | 'code' | 'other'

interface AssetRule {
  kind: AssetKind
  suffix?: string
  test?(path: string): boolean
  /** How its JSON names other files: from its own folder, or from the project's. Omitted: it names none (or is not JSON). */
  names?: 'folder' | 'project'
  /** Only these top-level fields hold file names (the rest is free text and data). */
  fields?: readonly string[]
  /** Kinds of files it is made of: copied with it. */
  madeOf?: readonly AssetKind[]
  /** Fields that name files it WRITES (missing ones are fine): always given names of the copy's own. */
  writes?: readonly (readonly [string, string])[]
  /** Its data sits in the folder of its own name without ".json". */
  dataFolder?: boolean
  /** Top-level field holding the name people see. */
  label?: string
}

/** How something looks and sounds: what an object is made of. */
export const LOOK_AND_SOUND: readonly AssetKind[] = ['image', 'paint', 'sprite', 'pixel', 'character', 'bake', 'model', 'material', 'effect', 'sound', 'tilemap', 'terrain']

const CODE = /\.(ts|tsx|js|jsx|mjs|glsl|wgsl|frag|vert)$/i

/** First match wins (longer suffixes before the plain ones they end in). */
const RULES: readonly AssetRule[] = [
  { kind: 'object', suffix: OBJECT_FILE_SUFFIX, names: 'project', madeOf: LOOK_AND_SOUND, label: 'name' },
  { kind: 'scene', suffix: SCENE_FILE_SUFFIX, names: 'project', madeOf: ['tilemap', 'terrain', 'paint'], label: 'name' },
  { kind: 'pixel', suffix: PIXEL_FILE_SUFFIX, names: 'folder', fields: ['export', 'references'], writes: [['export', 'image'], ['export', 'sheet'], ['export', 'normalMap']] },
  { kind: 'sprite', suffix: SPRITE_FILE_SUFFIX, names: 'folder', fields: ['image', 'normalMap'], madeOf: ['image'] },
  { kind: 'character', suffix: RIG_FILE_SUFFIX, names: 'folder', madeOf: ['image', 'sprite'], label: 'name' },
  { kind: 'animations', suffix: RIG_ANIMS_SUFFIX, label: 'name' },
  { kind: 'bake', suffix: BAKE_FILE_SUFFIX, names: 'folder', fields: ['model', 'style', 'outputs'], madeOf: ['model'], writes: [['outputs', 'image'], ['outputs', 'normalMap'], ['outputs', 'sheet']] },
  { kind: 'style', suffix: PIXEL_STYLE_SUFFIX, label: 'name' },
  { kind: 'material', suffix: MATERIAL_FILE_SUFFIX, names: 'project', madeOf: ['image'] },
  { kind: 'effect', suffix: EFFECT_FILE_SUFFIX, names: 'project', fields: ['emitters', 'sound'], madeOf: ['image', 'sprite', 'pixel', 'sound'], label: 'name' },
  { kind: 'sound', suffix: SOUND_FILE_SUFFIX, names: 'project', fields: ['code'], madeOf: ['code'], label: 'name' },
  { kind: 'song', suffix: '.song.json', names: 'project', fields: ['code'], madeOf: ['code'], label: 'name' },
  { kind: 'tilemap', suffix: TILEMAP_FILE_SUFFIX, dataFolder: true },
  { kind: 'terrain', suffix: TERRAIN_FILE_SUFFIX, dataFolder: true },
  { kind: 'screen', suffix: UI_DOC_SUFFIX, label: 'name' },
  { kind: 'board', suffix: BOARD_SUFFIX, label: 'title' },
  { kind: 'filter', suffix: FILTER_SUFFIX, label: 'label' },
  // Files beside a model under its name (companionsOf).
  { kind: 'model-part', test: (p) => /\.(motion|animator)\.json$|\.blender\.py$|\.blend$/i.test(p) },
  { kind: 'model', suffix: '.gltf', names: 'folder', fields: ['buffers', 'images'], madeOf: ['image', 'other'] },
  { kind: 'model', test: isModelPath },
  { kind: 'paint', suffix: PAINT_SUFFIX },
  { kind: 'image', test: isImagePath },
  { kind: 'recording', test: isAudioPath },
  { kind: 'code', test: (p) => CODE.test(p) },
]
const OTHER: AssetRule = { kind: 'other' }

export function ruleFor(path: string): AssetRule {
  const lower = path.toLowerCase()
  return RULES.find((r) => (r.suffix ? lower.endsWith(r.suffix) : r.test!(lower))) ?? OTHER
}

export function assetKind(path: string): AssetKind {
  return ruleFor(path).kind
}

/** Every ending a file name can have, longest first: "bat.pixel.json" is "bat" + ".pixel.json". */
const ENDINGS = [...RULES.map((r) => r.suffix), PAINT_SUFFIX, MOTION_SIDECAR_SUFFIX, ANIMATOR_SUFFIX, BLENDER_SCRIPT_SUFFIX].filter((s): s is string => !!s).sort((a, b) => b.length - a.length)

/** "art/bat.pixel.json" -> { folder: "art", stem: "bat", ending: ".pixel.json" }. */
export function splitAssetPath(path: string): { folder: string; stem: string; ending: string } {
  const slash = path.lastIndexOf('/')
  const file = path.slice(slash + 1)
  const ending = ENDINGS.find((e) => file.length > e.length && file.toLowerCase().endsWith(e))
  const cut = ending ? file.length - ending.length : file.lastIndexOf('.') > 0 ? file.lastIndexOf('.') : file.length
  return { folder: slash < 0 ? '' : path.slice(0, slash), stem: file.slice(0, cut), ending: file.slice(cut) }
}

/** Files that belong to a model by sitting beside it under its name (only those that exist matter). */
export function companionsOf(path: string): string[] {
  if (assetKind(path) !== 'model') return []
  const base = path.replace(/\.(glb|gltf)$/i, '')
  return [sidecarPathFor(path), animatorPathFor(path), `${base}${BLENDER_SCRIPT_SUFFIX}`, `${base}.blend`]
}

/** Project copies of the built-in kits' pieces: placed inside something, they stay linked. */
export function isKitPiece(path: string): boolean {
  return path.startsWith(`${KIT_DIR}/`) || path.startsWith(`${KIT2D_DIR}/`)
}

/** Is this field the original a placed copy is linked to? */
export function isCopyLink(path: JsonPath, field: 'file' | 'id' = 'file'): boolean {
  return path.length >= 2 && path[path.length - 1] === field && path[path.length - 2] === COPY_KEY
}

/** Whether something of kind `owner` is made of the file `ref` named at `at` in its JSON (else it only points at it). */
export function isMadeOf(owner: AssetKind, ref: string, at: JsonPath): boolean {
  const rule = RULES.find((r) => r.kind === owner && r.madeOf)
  if (!rule) return false
  // Objects placed inside an object are parts of it; objects its behaviors spawn are not.
  if (assetKind(ref) === 'object') return owner === 'object' && isCopyLink(at) && !isKitPiece(ref)
  return rule.madeOf!.includes(assetKind(ref))
}

/**
 * Whether objects in the world use anything of the project's that a plain duplicate would share:
 * an original they are linked to, or a file they are made of. When not, a duplicate is already on its own.
 */
export function sharesAssets(entities: readonly Pick<Entity, 'components'>[], exists: (path: string) => boolean): boolean {
  let found = false
  for (const entity of entities) {
    if (found) break
    mapStrings(entity.components as unknown, (value, path) => {
      if (!found && (isCopyLink(path) || (value.includes('.') && exists(value) && isMadeOf('object', value, path)))) found = true
      return undefined
    })
  }
  return found
}
