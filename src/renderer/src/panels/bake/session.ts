/**
 * Opening the pixel-art screen ("Turn into pixel art…") for a model or a
 * recipe, and the actions after a bake: placing the character in the scene
 * or swapping a selected 3D entity for its sprite.
 */
import { BakeRecipeSchema, defaultView, isBakeRecipePath, resolveFromRecipe, type BakeRecipe } from '@shared/bake'
import { SpriteComponentSchema, type Entity } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { toast } from '@/components/ui'
import { bakeController } from '@/bake/controller'
import { shellStore } from '@/shell/shell-store'
import { bakeStore } from '@/store/bake'
import { sceneStore } from '@/store/scene'
import { commitEntities, describeEntities, entityById } from '../inspector/edit'

let requests = 0

/** A draft recipe for a model with defaults picked for the open scene (nothing is written). */
export function draftFor(modelPath: string): BakeRecipe {
  const project = bakeController().projectFacts()
  const view = defaultView({}, null, project)
  return BakeRecipeSchema.parse({ model: modelPath, view })
}

/**
 * Shows the screen. A model opens its existing recipe when it has one
 * (the most recent), else a fresh draft; a recipe path opens that recipe.
 */
export async function openBakeScreen(target: { modelPath?: string; recipePath?: string; entityIds?: string[] }): Promise<void> {
  const c = bakeController()
  let recipePath = target.recipePath && isBakeRecipePath(target.recipePath) ? target.recipePath : null
  let modelPath = target.modelPath ?? null
  let draft: BakeRecipe | null = null
  try {
    if (!recipePath && modelPath) {
      const recipes = await c.scan(false)
      for (const path of recipes) {
        const recipe = await c.readRecipe(path).catch(() => null)
        if (recipe && resolveFromRecipe(path, recipe.model) === modelPath) {
          recipePath = path
          draft = recipe
          break
        }
      }
    }
    if (recipePath && !draft) draft = await c.readRecipe(recipePath)
    if (recipePath && draft) modelPath = resolveFromRecipe(recipePath, draft.model)
  } catch (error) {
    toast.error('The pixel-art recipe can’t be opened', { description: error instanceof Error ? error.message : String(error) })
    return
  }
  if (!modelPath) {
    toast.error('Choose a 3D model to turn into pixel art')
    return
  }
  draft ??= draftFor(modelPath)
  bakeStore.getState().setSession({
    request: ++requests,
    modelPath,
    recipePath,
    draft,
    animation: null,
    direction: '',
    entityIds: target.entityIds ?? [],
  })
  shellStore.getState().setScreen('bake', recipePath ?? modelPath)
}

/** Adds an entity showing the sprite sheet to the open scene (playing `animation`); returns its id. */
export function placeSprite(sheetPath: string, animation: string, name: string): string | null {
  const scene = sceneStore.getState()
  if (!scene.doc) return null
  const preset = createEntity('sprite')
  const entity: Entity = { ...preset, name, components: { ...preset.components, sprite: SpriteComponentSchema.parse({ ...preset.components.sprite, image: sheetPath, animation, autoplay: true }) } }
  scene.commit(`Add ${name}`, (doc) => addEntity(doc, entity))
  scene.select([entity.id])
  return entity.id
}

/** Replaces the model of entities with the sprite (keeping position, name and behaviors), as one undo step. */
export function swapToSprite(ids: readonly string[], sheetPath: string, animations: readonly string[]): number {
  let count = 0
  commitEntities(
    () => `Use pixel art on ${describeEntities(ids)}`,
    ids,
    (entity: Entity) => {
      if (!entity.components.model && !entity.components.sprite) return null
      count++
      const wanted = entity.components.model?.animation ?? entity.components.sprite?.animation ?? ''
      const animation = animations.includes(wanted) ? wanted : (animations.find((a) => /idle/i.test(a)) ?? animations[0] ?? '')
      return { components: { model: null, sprite: { ...SpriteComponentSchema.parse({}), ...entity.components.sprite, image: sheetPath, animation, frame: 0 } } }
    },
  )
  return count
}

/** Entities of the selection that show a 3D model (candidates for swapping). */
export function selectedModelEntities(): string[] {
  const scene = sceneStore.getState()
  return scene.selection.filter((id) => !!entityById(scene.doc, id)?.components.model)
}
