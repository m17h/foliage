/** Loaded on the first editor tool call. Build the immutable validators once
 * for this editor, and keep all scene reads inside the handlers. */
import { landing } from './landing'
import { sceneRevisions } from './scene-revisions'
import { GuidePatchSchema } from '@shared/art-guide'
import { applyDirection } from '@/palette/direction'
import { applyPaletteInput } from '@/palette/store'
import { PaletteInputSchema } from '@shared/kit2d/palette'
import {
  ACTION_ID_PATTERN,
  GAME_INPUT_LIMITS,
  KEY_CODE_PATTERN,
  WATCH_LIMITS,
  type EngineCapture,
  type EngineRpcMethods,
  type EntitySummary,
  type RendererEngineRpcMethod,
} from '@shared/engine-rpc'
import { EnvironmentSchema, EntitySchema, Vec3Schema, type Entity, type SceneDoc, type Transform } from '@shared/scene'
import { patchEnvironment } from '@shared/look/patch'
import { findMood, sceneTimeOfDay } from '@shared/look/moods'
import { QUALITY_LEVELS } from '@shared/look/schema'
import { z } from 'zod'
import {
  ENTITY_PRESETS,
  addEntity,
  createEntity,
  findEntity,
  removeEntities,
  reparentEntity,
  mergeComponentPatch,
  updateEntity,
} from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { projectStore } from '@/store/project'
import { getViewportHandle } from '@/viewport/handle'
import { reachForAgent } from '@/play/reach'
import { gameCanvasCapture, gameState, gameViewRect, listBehaviors, pauseGame, pickInGame, playGame, playGameTransition, sendGameInput, startsFromGame, stopGame, viewPausedGame } from '@/play/agent'
import { setGameNavmesh, setGameOutlines } from '@/play/controller'
import { PLAYER_VIEW } from '@shared/player-view'
import { beginGamePicture, endGamePicture, gamePictureReady } from '@/play/picture'
import { findBehavior, playStore } from '@/store/play'
import { behaviorListProblem } from '@shared/param-list'
import { boardHandlers, boardSchemas } from './board-handlers'
import { pixelHandlers, pixelSchemas } from './pixel-handlers'
import { pixelCraftHandlers, pixelCraftSchemas } from './pixel-craft-handlers'
import { rigHandlers, rigSchemas } from './rig-handlers'
import { modelHandlers, modelSchemas } from './model-handlers'
import { bakeHandlers, bakeSchemas } from './bake-handlers'
import { terrainHandlers, terrainSchemas } from './terrain-handlers'
import { tilemapHandlers, tilemapSchemas } from './tilemap-handlers'
import { effectHandlers, effectSchemas } from '@/effects/effect-handlers'
import { soundHandlers, soundSchemas } from '@/sound/sound-handlers'
import { characterHandlers, characterSchemas } from './character-handlers'
import { slidersHandlers, slidersSchemas } from '@/sliders/handlers'
import { uiHandlers, uiSchemas } from '@/ui-docs/handlers'
import { worldHandlers, worldSchemas } from '@/world/rpc-handlers'
import { surfaceHandlers, surfaceSchemas } from './surface-handlers'
import { editorHandlers, editorSchemas } from './editor-handlers'
import { applyMood2d, mood2dById } from '@shared/layers2d/moods'
import { sceneLayers, setEntitiesLayer } from '@shared/layers2d/ops'
import { layerSummary } from '@shared/layers2d/summary'
import { light2dPreset } from '@/layers2d/placement'
import { partMoveProblem } from '@/world/structure'
import { selectPausedUi } from '@/play/edit/actions'
import { hiddenFilterLabels } from '@/filters/view'

/** A layer of the scene (2D scenes with layers), else an error naming the layers there are. */
function requireLayer(doc: SceneDoc, layer: string): void {
  const ids = doc.mode === '2d' ? sceneLayers(doc).map((l) => l.id) : []
  if (!ids.includes(layer)) throw new Error(ids.length ? `No layer "${layer}". Layers: ${ids.join(', ')}.` : 'Layers are for 2D scenes.')
}

type Handlers = {
  [M in RendererEngineRpcMethod]: (
    params: EngineRpcMethods[M]['params'],
    signal?: AbortSignal,
  ) => EngineRpcMethods[M]['result'] | Promise<EngineRpcMethods[M]['result']>
}

function requireDoc(): SceneDoc {
  const { doc } = sceneStore.getState()
  if (!doc) throw new Error('No scene is open in the editor.')
  return doc
}

function requireEntity(doc: SceneDoc, id: string): Entity {
  const entity = findEntity(doc, id)
  if (!entity) throw new Error(`Entity "${id}" does not exist.`)
  return entity
}

function summarize(entity: Entity): EntitySummary {
  const behaviors = entity.components.behaviors
  const names = behaviors && typeof behaviors === 'object' ? Object.keys(behaviors) : []
  return {
    id: entity.id,
    name: entity.name,
    parent: entity.parent,
    enabled: entity.enabled,
    components: Object.keys(entity.components),
    position: entity.transform.position,
    ...(names.length ? { behaviors: names } : {}),
  }
}

/** describe_scene lists at most this many entities; the rest are counted ("more"). */
export const DESCRIBE_LIMIT = 150

/** True when every word of `find` is in the entity's name, id, a tag or a behavior name (any case). */
function matchesFind(entity: Entity, words: string[]): boolean {
  const tags = Array.isArray(entity.components.tags) ? entity.components.tags.filter((t): t is string => typeof t === 'string') : []
  const behaviors = entity.components.behaviors && typeof entity.components.behaviors === 'object' ? Object.keys(entity.components.behaviors) : []
  const text = [entity.name, entity.id, ...tags, ...behaviors].join(' ').toLowerCase()
  return words.every((word) => text.includes(word))
}

/** Validates an entity after an agent edit so bad data never enters the scene. */
function validated(entity: Entity): Entity {
  const parsed = EntitySchema.safeParse(entity)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(`Invalid entity data at ${issue?.path.join('.') ?? '(root)'}: ${issue?.message ?? 'unknown'}`)
  }
  const camera = parsed.data.components.camera
  if (camera && camera.near >= camera.far) throw new Error('Camera near must be less than far.')
  return parsed.data
}

/** List parameters the AI sends must fit their declared item shape (a wrong row would silently read as the default). */
function checkBehaviorLists(components: Record<string, unknown> | undefined): void {
  const problem = behaviorListProblem(components?.behaviors, (name) => findBehavior(playStore.getState().behaviors, name))
  if (problem) throw new Error(`${problem} A list is replaced whole: send every item.`)
}

/** The entity a create call makes (validated), without committing it. */
function buildEntity(doc: SceneDoc, params: EngineRpcMethods['scene.createEntity']['params']): Entity {
  if (!ENTITY_PRESETS.includes(params.preset)) {
    throw new Error(`Unknown preset "${params.preset}". Use one of: ${ENTITY_PRESETS.join(', ')}.`)
  }
  checkBehaviorLists(params.components as Record<string, unknown> | undefined)
  const parent = params.parent ?? null
  if (parent !== null) requireEntity(doc, parent)

  if (params.id !== undefined && findEntity(doc, params.id)) throw new Error(`The id "${params.id}" is taken: pick another or leave it out.`)
  const base = createEntity(params.preset, { parent, ...(params.id ? { id: params.id } : {}) })
  const components: Record<string, unknown> = { ...base.components }
  // 2D scenes with layers: a soft pool a few units wide, in the scene's light units (as the Add menu makes).
  if (doc.mode === '2d' && doc.layers && (params.preset === 'point-light' || params.preset === 'spot-light')) components.light = light2dPreset(params.preset)
  for (const [key, value] of Object.entries(params.components ?? {})) {
    if (value === null) delete components[key]
    else {
      const current = components[key]
      const merged =
        current && typeof current === 'object' && value && typeof value === 'object'
          ? { ...current, ...value }
          : value
      Object.defineProperty(components, key, { value: merged, enumerable: true, configurable: true, writable: true })
    }
  }
  const entity = validated({
    ...base,
    name: params.name?.trim() || base.name,
    transform: { ...base.transform, ...params.transform },
    components,
  })
  if (params.layer !== undefined) requireLayer(doc, params.layer)
  return entity
}

/** Where the objects of `fromGame` updates are in the paused game, as scene-file transforms (empty when none asks). */
function gameStarts(updates: readonly EngineRpcMethods['scene.updateEntity']['params'][]): Promise<Map<string, Transform>> {
  const ids = updates.filter((u) => u.fromGame).map((u) => u.id)
  return ids.length ? startsFromGame(ids) : Promise.resolve(new Map())
}

/** The scene after an update call (the same doc when nothing changes), without committing it. */
function applyUpdate(doc: SceneDoc, { id, patch, parent, replace, fromGame }: EngineRpcMethods['scene.updateEntity']['params'], live?: Map<string, Transform>): SceneDoc {
  const current = requireEntity(doc, id)
  if (parent !== undefined && parent !== null) requireEntity(doc, parent)
  const { layer, ...rest } = patch ?? {}
  // fromGame: where it is in the paused game becomes its start; transform fields given in the patch win.
  const start = fromGame ? live?.get(id) : undefined
  if (start) rest.transform = { ...start, ...rest.transform }
  if (layer) requireLayer(doc, layer)
  // Components merge so a small change keeps what it does not mention (the user's tuned values); replace: whole components.
  checkBehaviorLists(rest.components as Record<string, unknown> | undefined)
  if (rest.components && !replace) rest.components = mergeComponentPatch(current.components, rest.components)
  let next = updateEntity(doc, id, rest)
  // 2D layer: an id moves it there; null makes it inherit its parent's (or the default) layer.
  if (layer) next = setEntitiesLayer(next, [id], layer)
  else if (layer === null && current.layer) next = { ...next, entities: next.entities.map((e) => (e.id === id ? (({ layer: _drop, ...keep }) => keep)(e) : e)) }
  if (parent !== undefined && parent !== current.parent) {
    // A part of a copy of a reusable object keeps the original's structure (world/structure.ts).
    const problem = partMoveProblem(doc, id)
    if (problem) throw new Error(problem)
    const moved = reparentEntity(next, id, parent)
    if (moved === next) throw new Error('That parent would create a cycle in the hierarchy.')
    next = moved
  }
  if (next === doc) return doc
  const entity = validated(requireEntity(next, id))
  return { ...next, entities: next.entities.map((e) => (e.id === id ? entity : e)) }
}

/** Many creations and edits in one undo step (scene.batch). */
function batchUpdate({ create = [], update = [] }: EngineRpcMethods['scene.batch']['params'], live?: Map<string, Transform>): EngineRpcMethods['scene.batch']['result'] {
  const doc = requireDoc()
  if (!create.length && !update.length) throw new Error('Nothing to do: give entities to create or updates.')
  let next = doc
  const created: { id: string; name: string }[] = []
  for (const [i, params] of create.entries()) {
    try {
      // Parents may be entities created earlier in the same call.
      const entity = buildEntity(next, params)
      next = params.layer ? setEntitiesLayer(addEntity(next, entity), [entity.id], params.layer) : addEntity(next, entity)
      created.push({ id: entity.id, name: entity.name })
    } catch (error) { throw new Error(`entities[${i}]: ${error instanceof Error ? error.message : String(error)} (nothing was changed)`) }
  }
  for (const [i, params] of update.entries()) {
    try { next = applyUpdate(next, params, live) } catch (error) { throw new Error(`updates[${i}] (${params.id}): ${error instanceof Error ? error.message : String(error)} (nothing was changed)`) }
  }
  const label = create.length && update.length ? `Agent: create ${create.length} and edit ${update.length} objects` : create.length ? (create.length === 1 ? `Agent: create ${created[0]!.name}` : `Agent: create ${create.length} objects`) : `Agent: edit ${update.length} objects`
  if (next !== doc) sceneStore.getState().commit(label, () => next)
  return { created, updated: update.map((u) => u.id) }
}

/** One edit (scene.updateEntity). */
function updateOne(params: EngineRpcMethods['scene.updateEntity']['params'], live?: Map<string, Transform>): EngineRpcMethods['scene.updateEntity']['result'] {
  const doc = requireDoc()
  const current = requireEntity(doc, params.id)
  const next = applyUpdate(doc, params, live)
  if (next === doc) return { entity: current }
  sceneStore.getState().commit(`Agent: edit ${current.name}`, () => next)
  return { entity: requireEntity(requireDoc(), params.id) }
}

const listing = sceneRevisions()

export const handlers: Handlers = {
  'scene.describe'({ find, since }) {
    const state = sceneStore.getState()
    const doc = requireDoc()
    const words = (find ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const matched = words.length ? doc.entities.filter((e) => matchesFind(e, words)) : doc.entities
    const layers = layerSummary(doc)
    const page = words.length ? { rows: matched.slice(0, DESCRIBE_LIMIT), info: {} }
      : listing(projectStore.getState().project, state.path, matched, DESCRIBE_LIMIT, since)
    return {
      ...page.info,
      path: state.path,
      name: doc.name,
      environment: doc.environment,
      entityCount: doc.entities.length,
      ...(layers.length ? { layers } : {}),
      entities: page.rows.map(summarize),
      selection: state.selection,
      ...(words.length ? { matched: matched.length } : {}),
      ...(matched.length > DESCRIBE_LIMIT ? { more: matched.length - DESCRIBE_LIMIT } : {}),
    }
  },

  'scene.getEntities'({ ids }) {
    const doc = requireDoc()
    const entities: Entity[] = []
    const missing: string[] = []
    for (const id of ids) {
      const entity = findEntity(doc, id)
      if (entity) entities.push(entity)
      else missing.push(id)
    }
    return { entities, missing }
  },

  'scene.createEntity'(params) {
    const doc = requireDoc()
    const entity = buildEntity(doc, params)
    const store = sceneStore.getState()
    store.commit(`Agent: create ${entity.name}`, (d) => (params.layer ? setEntitiesLayer(addEntity(d, entity), [entity.id], params.layer) : addEntity(d, entity)))
    // The user's selection stays theirs unless the AI asks (select: true).
    if (params.select === true) store.select(entity.id)
    return { entity: requireEntity(requireDoc(), entity.id) }
  },

  // fromGame asks the paused game first; without it the edit lands synchronously, as always.
  'scene.batch': (params) => (params.update?.some((u) => u.fromGame) ? gameStarts(params.update).then((live) => batchUpdate(params, live)) : batchUpdate(params)),
  'scene.updateEntity': (params) => (params.fromGame ? gameStarts([params]).then((live) => updateOne(params, live)) : updateOne(params)),

  'scene.deleteEntities'({ ids }) {
    const doc = requireDoc()
    const existing = ids.filter((id) => findEntity(doc, id))
    if (existing.length) {
      sceneStore
        .getState()
        .commit(
          existing.length === 1 ? `Agent: delete ${findEntity(doc, existing[0]!)!.name}` : `Agent: delete ${existing.length} entities`,
          (d) => removeEntities(d, existing),
        )
    }
    return { deleted: existing }
  },

  async 'scene.setEnvironment'({ environment: patch }) {
    const base = requireDoc()
    // The game palette is the project's (art/palette.json), not the scene's: written on its own.
    const { palette, artDirection, ...environment0 } = patch
    if (artDirection !== undefined) {
      if (palette !== undefined || Object.keys(environment0).length) throw new Error('Change artDirection separately from palette and scene settings.')
      return { environment: base.environment, timeOfDay: sceneTimeOfDay(base), artDirection: await applyDirection(artDirection) }
    }
    let environment: typeof environment0 = environment0
    const paletteLine = palette !== undefined ? await applyPaletteInput(palette) : undefined
    const withPalette = <T extends object>(r: T) => (paletteLine ? { ...r, palette: paletteLine } : r)
    // 2D moods ("2d-dusk"...) set the fill light, look, lit layers and a wash (shared/layers2d/moods.ts).
    const mood2d = mood2dById(environment.mood)
    const doc = mood2d ? applyMood2d(base, mood2d.id) : base
    if (mood2d) environment = { ...environment, mood: undefined }
    // Mood, sky / fog / look fields and the time of day in one undo step (shared/look/patch.ts).
    const next = patchEnvironment(doc, environment)
    if (next === base || JSON.stringify(next) === JSON.stringify(base)) return withPalette({ environment: base.environment, timeOfDay: sceneTimeOfDay(base) })
    const label = mood2d ? `Agent: ${mood2d.label} mood` : environment.mood ? `Agent: ${environment.mood === 'none' ? 'plain look' : `${findMood(environment.mood)?.name ?? environment.mood} mood`}` : 'Agent: edit environment'
    sceneStore.getState().commit(label, () => next)
    return withPalette({ environment: next.environment, timeOfDay: sceneTimeOfDay(next) })
  },

  'editor.select'({ ids, focus, ui }) {
    requireDoc()
    const store = sceneStore.getState()
    if (ui !== undefined) {
      const piece = selectPausedUi(ui)
      return { selection: sceneStore.getState().selection, ui: piece }
    }
    store.select(ids)
    if (focus) getViewportHandle()?.focusSelection()
    return { selection: sceneStore.getState().selection }
  },

  async 'viewport.capture'({ maxSize, view, colliders, size }) {
    const viewport = getViewportHandle()
    if (!viewport) throw new Error('The viewport is not visible right now.')
    // Judged as a player sees it, whatever the shape of the panel, unless asked for the panel or another size.
    const options = { ...(colliders ? { colliders } : {}), ...(size === 'panel' ? {} : { size: size ?? PLAYER_VIEW }) }
    // Screen filters are left out of the editing view unless "Show screen filters" is on (filters/view.ts): say so.
    const hidden = hiddenFilterLabels()
    const withNote = (shot: EngineCapture): EngineCapture => {
      if (!hidden.length) return shot
      const note = `Screen filters (${hidden.join(', ')}) are not in this picture: the editing view leaves them out unless the user turns on View › Show screen filters. play_game capture shows them.`
      return { ...shot, note: shot.note ? `${shot.note}\n${note}` : note }
    }
    if (!view) return withNote(await viewport.capture(maxSize ?? 1280, options))
    // A picture from elsewhere: the user's camera is put back afterwards (and not borrowed while its shaders are made).
    await viewport.prepareCapture?.({ view, ...(options.size ? { size: options.size } : {}) })
    const saved = viewport.saveCamera?.()
    viewport.viewFrom?.(view.at, view.from, view.distance)
    try {
      return withNote(await viewport.capture(maxSize ?? 1280, options))
    } finally {
      if (saved !== undefined) viewport.restoreCamera?.(saved)
    }
  },

  'game.listBehaviors': () => listBehaviors(),
  'game.play': (params) => playGame(params),
  'game.reach': async () => ({ findings: (await reachForAgent()).map(({ title, why, where, fix }) => ({ title, why, where, fix })) }),
  'game.runCheck': async ({ path }, signal) => {
    const at = landing()
    const [{ loadCheck }, { runPlayCheck }] = await Promise.all([import('@/play/checks-ui/files'), import('@/play/checks')])
    signal?.throwIfAborted()
    const { check } = await loadCheck(path)
    signal?.throwIfAborted()
    const now = landing()
    if (!at.project || at.project !== now.project || at.scene !== now.scene) throw new Error('The project or scene changed before the check could start.')
    return runPlayCheck(check, { signal })
  },
  'game.stop': () => stopGame(),
  'game.state': (params) => gameState(params),
  'game.input': (params) => sendGameInput(params),
  'game.viewRect': () => gameViewRect(),
  'game.canvasCapture': (params) => gameCanvasCapture(params),
  'game.pictureBegin': (params) => beginGamePicture(params),
  'game.pictureReady': (params) => gamePictureReady(params),
  'game.pictureEnd': (params) => endGamePicture(params),
  'game.outlines': (params) => ({ ok: setGameOutlines(params.on, params.tiles !== false) }),
  'game.navmesh': (params) => ({ ok: setGameNavmesh(params.on, 'capture') }),
  'game.pause': (params) => pauseGame(params),
  'game.pickHere': (params) => pickInGame(params),
  'game.transition': (params) => playGameTransition(params),
  'game.view': (params) => viewPausedGame(params),
  ...boardHandlers,
  ...pixelHandlers,
  ...pixelCraftHandlers,
  ...rigHandlers,
  ...modelHandlers,
  ...bakeHandlers,
  ...terrainHandlers,
  ...tilemapHandlers,
  ...effectHandlers,
  ...soundHandlers,
  ...characterHandlers,
  ...slidersHandlers,
  ...uiHandlers,
  ...worldHandlers,
  ...surfaceHandlers,
  ...editorHandlers,
}

const axis = z.number().finite().min(-1).max(1)
const actionValue = z.union([z.boolean(), axis, z.tuple([axis, axis])])
const inputStep = z.strictObject({
  actions: z.record(z.string().regex(ACTION_ID_PATTERN), actionValue)
    .refine((actions) => Object.keys(actions).length <= GAME_INPUT_LIMITS.maxActions, `At most ${GAME_INPUT_LIMITS.maxActions} actions per step.`)
    .optional(),
  keys: z.array(z.string().regex(KEY_CODE_PATTERN)).max(GAME_INPUT_LIMITS.maxKeys).optional(),
  look: z.strictObject({
    dx: z.number().finite().min(-GAME_INPUT_LIMITS.maxLook).max(GAME_INPUT_LIMITS.maxLook),
    dy: z.number().finite().min(-GAME_INPUT_LIMITS.maxLook).max(GAME_INPUT_LIMITS.maxLook),
  }).optional(),
  ms: z.number().finite().min(0).max(GAME_INPUT_LIMITS.maxStepMs),
})
const inputSteps = z.array(inputStep).min(1).max(GAME_INPUT_LIMITS.maxSteps).refine(
  (steps) => steps.reduce((total, step) => total + step.ms, 0) <= GAME_INPUT_LIMITS.maxTotalMs,
  `The steps may last at most ${GAME_INPUT_LIMITS.maxTotalMs} ms in total.`,
)

const viewSize = z.strictObject({ width: z.number().min(16).max(4096), height: z.number().min(16).max(4096) })

const id = z.string().min(1)
const ids = z.array(id).max(10_000)
const watch = z.array(id.max(WATCH_LIMITS.length)).max(WATCH_LIMITS.count).optional()
const components = z.record(z.string(), z.json()).optional()
// Zod 4 optional/default fields still fill defaults inside partial objects.
// Patches must only contain fields the caller actually supplied.
const transform = z.strictObject({
  position: Vec3Schema.optional(), rotation: Vec3Schema.optional(), scale: Vec3Schema.optional(),
}).optional()
const createParams = z.strictObject({
  preset: z.enum(ENTITY_PRESETS), id: z.string().min(1).max(100).optional(), name: z.string().optional(), parent: id.nullable().optional(),
  transform, components, select: z.boolean().optional(), layer: z.string().min(1).optional(),
})
const updateParams = z.strictObject({
  id, parent: id.nullable().optional(), replace: z.boolean().optional(), fromGame: z.boolean().optional(),
  patch: z.strictObject({ name: z.string().optional(), enabled: z.boolean().optional(), transform, components, layer: z.string().min(1).nullable().optional() }),
})
export const schemas = {
  'scene.describe': z.strictObject({ find: z.string().max(200).optional(), since: z.string().max(64).optional() }),
  'scene.getEntities': z.strictObject({ ids }),
  'scene.createEntity': createParams,
  'scene.updateEntity': updateParams,
  'scene.batch': z.strictObject({ create: z.array(createParams).max(500).optional(), update: z.array(updateParams).max(1000).optional() }),
  'scene.deleteEntities': z.strictObject({ ids }),
  'scene.setEnvironment': z.strictObject({ environment: z.strictObject({
    background: EnvironmentSchema.shape.background.removeDefault().optional(),
    ambientColor: EnvironmentSchema.shape.ambientColor.removeDefault().optional(),
    ambientIntensity: EnvironmentSchema.shape.ambientIntensity.removeDefault().optional(),
    mood: z.string().optional(),
    timeOfDay: z.number().min(0).max(24).optional(),
    sky: z.record(z.string(), z.unknown()).nullable().optional(),
    fog: z.record(z.string(), z.unknown()).nullable().optional(),
    look: z.record(z.string(), z.unknown()).nullable().optional(),
    quality: z.enum(QUALITY_LEVELS).nullable().optional(),
    indoor: z.record(z.string(), z.unknown()).nullable().optional(),
    pixels: z.record(z.string(), z.unknown()).nullable().optional(),
    weather: z.record(z.string(), z.unknown()).nullable().optional(),
    sound: z.record(z.string(), z.unknown()).nullable().optional(),
    palette: PaletteInputSchema.optional(),
    artDirection: GuidePatchSchema.optional(),
  }) }),
  'editor.select': z.strictObject({ ids, focus: z.boolean().optional(), ui: z.string().min(1).max(300).optional() }),
  'viewport.capture': z.strictObject({ maxSize: z.number().int().min(1).max(4096).optional(), view: z.strictObject({ at: Vec3Schema, from: Vec3Schema.optional(), distance: z.number().positive().max(100_000).optional() }).optional(), colliders: z.union([z.boolean(), z.literal('objects')]).optional(), size: z.union([z.literal('panel'), viewSize]).optional() }),
  'game.listBehaviors': z.strictObject({}),
  'game.reach': z.strictObject({}),
  'game.play': z.strictObject({
    scene: z.string().min(1).max(500).optional(),
    restart: z.boolean().optional(),
    waitMs: z.number().int().min(0).max(10_000).optional(),
    watch,
  }),
  'game.runCheck': z.strictObject({ path: z.string().max(260).regex(/^tests\/(?!\.)[^\\/:\x00-\x1f]+\.playcheck\.json$/) }),
  'game.stop': z.strictObject({}),
  'game.state': z.strictObject({
    compareQuality: z.boolean().optional(),
    replayFrame: z.string().uuid().optional(),
    consoleLimit: z.number().int().min(0).max(200).optional(),
    sinceConsoleId: z.number().int().min(0).optional(),
    entities: z.boolean().optional(),
  }),
  'game.input': z.strictObject({ steps: inputSteps, consoleLimit: z.number().int().min(0).max(200).optional(), watch }),
  'game.viewRect': z.strictObject({}),
  'game.canvasCapture': z.strictObject({ maxSize: z.number().int().min(16).max(4096).optional(), size: viewSize.optional() }),
  'game.pictureBegin': z.strictObject({ size: viewSize.optional(), still: z.string().startsWith('data:image/').optional() }),
  'game.pictureReady': z.strictObject({ again: z.boolean().optional() }),
  'game.pictureEnd': z.strictObject({ drawn: z.boolean().optional() }),
  'game.outlines': z.strictObject({ on: z.boolean(), tiles: z.boolean().optional() }),
  'game.navmesh': z.strictObject({ on: z.boolean() }),
  'game.pause': z.strictObject({ pause: z.boolean() }),
  'game.pickHere': z.strictObject({ x: z.number().finite().min(0).max(1), y: z.number().finite().min(0).max(1) }),
  'game.transition': z.strictObject({ transition: z.union([z.boolean(), z.string().min(1).max(40)]) }),
  'game.view': z.union([z.strictObject({ at: Vec3Schema, from: Vec3Schema.optional() }), z.strictObject({ off: z.literal(true) })]),
  ...boardSchemas,
  ...pixelSchemas,
  ...pixelCraftSchemas,
  ...rigSchemas,
  ...modelSchemas,
  ...bakeSchemas,
  ...terrainSchemas,
  ...tilemapSchemas,
  ...effectSchemas,
  ...soundSchemas,
  ...characterSchemas,
  ...slidersSchemas,
  ...uiSchemas,
  ...worldSchemas,
  ...surfaceSchemas,
  ...editorSchemas,
} satisfies Record<RendererEngineRpcMethod, z.ZodType>
