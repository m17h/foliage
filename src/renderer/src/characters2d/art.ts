/**
 * "Use my own art…" for 2D characters: the sprite gets other art (a sheet,
 * an image, a layered character) while its behavior stays, and its
 * Collision is fitted to the new art's first standing frame, all in one undo
 * step. Starting a layered character or redrawing the built-in one in Pixel
 * Studio ends the same way.
 */
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { composeForEditor } from '@/lib/rig-source'
import { encodePng } from '@shared/pixel/png'
import { bytesToBase64 } from '@shared/pixel/base64'
import { builtinSpriteSheet } from '@shared/character2d/placeholder'
import { planAnimations } from '@shared/character2d/animations'
import { isRigPath } from '@shared/rig/format'
import { ColliderComponentSchema } from '@shared/scene'
import { frameIndex, sheetFrames, type FrameRect, type SpriteSheet } from '@shared/sprite'
import { serializeSpriteSheet } from '@shared/sprite'
import { commitEntities, describeEntities } from '@/panels/inspector/edit'
import { openNewCharacterDialog } from '@/panels/character/character-store'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { fileVersion, loadImage, plainImageSheet, readSheet } from '@/panels/sprites/sprite-assets'
import { basename, resolveFrom } from '@/panels/sprites/sheet-model'
import { useProjectStore } from '@/store/project'
import { colliderForFrame, type FittedCollider } from './fit'
export { colliderForFrame, type FittedCollider } from './fit'
import { getFileIndex } from '@/panels/assets/file-index'

/** The art's sheet, decoded pixels and frames (sheets, plain images, layered characters). */
async function loadArt(path: string): Promise<{ sheet: SpriteSheet; pixels: ImageData; frames: FrameRect[] } | null> {
  let sheet: SpriteSheet
  let bitmap: ImageBitmap
  let frames: FrameRect[]
  if (isRigPath(path)) {
    const rig = await composeForEditor(path, fileVersion(path))
    sheet = rig.sheet
    bitmap = rig.bitmap
    frames = rig.frames
  } else {
    let image = path
    if (path.toLowerCase().endsWith('.sprite.json')) {
      const read = await readSheet(path)
      if (!read.ok) return null
      sheet = read.sheet
      image = resolveFrom(path, sheet.image)
    } else sheet = plainImageSheet(path)
    const loaded = await loadImage(image, fileVersion(image))
    bitmap = loaded.bitmap
    frames = sheetFrames(sheet, loaded.width, loaded.height)
  }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(bitmap, 0, 0)
  return { sheet, pixels: ctx.getImageData(0, 0, bitmap.width, bitmap.height), frames }
}

/** Collision fitted to a piece of art's standing frame (its idle animation's first frame, else frame 0), and that animation's name. */
export async function fitColliderToArt(path: string): Promise<(FittedCollider & { idle: string }) | null> {
  try {
    const art = await loadArt(path)
    if (!art) return null
    const { sheet, pixels, frames } = art
    const names = Object.keys(sheet.animations)
    const idle = planAnimations(names, { directions: sheet.directions ?? [] }).idle.animation
    const clip = sheet.animations[idle] ?? sheet.animations[`${idle}@right`] ?? sheet.animations[`${idle}@down`] ?? Object.entries(sheet.animations).find(([k]) => k.startsWith(`${idle}@`))?.[1]
    const first = clip?.frames[0] ?? 0
    const index = typeof first === 'number' ? first : frameIndex(sheet, first, frames.length)
    const rect = frames[Math.max(0, index)]
    if (!rect) return null
    const fit = colliderForFrame((x, y) => pixels.data[(y * pixels.width + x) * 4 + 3] ?? 0, rect, sheet.pixelsPerUnit)
    return fit ? { ...fit, idle } : null
  } catch {
    return null
  }
}

/** A sprite without a facing (scene data never holds undefined: it would not save). */
function withoutDirection<T extends { direction?: string }>(sprite: T): T {
  const { direction: _facing, ...rest } = sprite
  return rest as T
}

/** Puts other art on 2D characters: the behavior stays, Collision fits the new art. One undo step. */
export async function swapArt(ids: readonly string[], path: string): Promise<void> {
  const fitted = await fitColliderToArt(path)
  commitEntities(
    () => `Use ${basename(path)} on ${describeEntities(ids)}`,
    ids,
    (entity) => {
      const sprite = entity.components.sprite
      if (!sprite) return null
      const collider = entity.components.collider
      return {
        components: {
          // The behavior picks the animation; facing starts fresh for the new art.
          sprite: withoutDirection({ ...sprite, image: path, frame: 0, animation: fitted?.idle ?? '' }),
          ...(fitted && collider ? { collider: ColliderComponentSchema.parse({ ...collider, shape: 'capsule', size: fitted.size, offset: fitted.offset }) } : {}),
        },
      }
    },
  )
  toast.success(`${basename(path)} is the character now`, { description: 'It moves the same; its animations are chosen by their names (see “Which animation plays when” on its card).' })
}

/** Opens "New layered character"; when it is made, it becomes these characters' art. */
export function startLayeredCharacter(ids: readonly string[]): void {
  openNewCharacterDialog({ onCreated: (path) => void swapArt(ids, path) })
}

/** A free project path like `assets/characters/sprout 2.png`. */
function freePath(folder: string, name: string, ext: string): string {
  const files = new Set(getFileIndex(useProjectStore.getState().files).all.map((n) => n.path.toLowerCase()))
  for (let i = 1; ; i++) {
    const base = i === 1 ? name : `${name} ${i}`
    const path = `${folder}/${base}${ext}`
    if (!files.has(path.toLowerCase()) && !files.has(`${folder}/${base}.sprite.json`.toLowerCase())) return path
  }
}

/**
 * Copies the built-in character into the project (a PNG and its sprite
 * sheet), puts that copy on the characters and opens it in Pixel Studio to
 * redraw. Its frames and animation names stay, so it keeps animating.
 */
export async function drawOverBuiltin(ids: readonly string[], builtin: string): Promise<void> {
  const built = builtinSpriteSheet(builtin)
  if (!built) return
  const png = freePath('assets/characters', builtin.replace(/^builtin:/, ''), '.png')
  const sheetPath = png.replace(/\.png$/, '.sprite.json')
  const sheet = { ...built.sheet, image: png.slice(png.lastIndexOf('/') + 1) }
  const wrote = await bridge.invoke('project:writeBytes', png, bytesToBase64(encodePng(built.image)))
  if (!wrote.ok) return void toast.error('The character could not be copied', { description: wrote.error })
  const sheetWrote = await bridge.invoke('project:writeFile', sheetPath, serializeSpriteSheet(sheet))
  if (!sheetWrote.ok) return void toast.error('The character could not be copied', { description: sheetWrote.error })
  commitEntities(
    () => `Use ${basename(sheetPath)} on ${describeEntities(ids)}`,
    ids,
    (entity) => (entity.components.sprite ? { components: { sprite: { ...entity.components.sprite, image: sheetPath } } } : null),
  )
  openPixelStudio(png)
  toast.info('Redraw it in Pixel Studio', { description: `Its frames and animations are kept: save and the character in the world changes. Saved as ${png}.`, duration: 8000 })
}
