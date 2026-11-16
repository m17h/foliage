/**
 * Renderer side of Engine RPC: executes calls from the main process (agent
 * tools) against the live editor. Scene edits go through the scene store, so
 * they render immediately, autosave, and land in the user's undo history.
 */
import {
  ACTION_ID_PATTERN,
  GAME_INPUT_LIMITS,
  KEY_CODE_PATTERN,
  type EngineRpcMethods,
  type EngineRpcRequest,
  type EntitySummary,
  type RendererEngineRpcMethod,
} from '@shared/engine-rpc'
import { EnvironmentSchema, EntitySchema, Vec3Schema, type Entity, type SceneDoc } from '@shared/scene'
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
  updateEntity,
} from '@shared/scene-ops'
import { bridge } from '@/lib/bridge'
import { sceneStore, waitForGestureEnd } from '@/store/scene'
import { runAsAi } from '@/store/ai-edits'
import { getViewportHandle } from '@/viewport/handle'
import { gameCanvasCapture, gameState, gameViewRect, listBehaviors, playGame, sendGameInput, stopGame } from '@/play/agent'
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
import { worldHandlers, worldSchemas } from '@/world/rpc-handlers'
import { surfaceHandlers, surfaceSchemas } from './surface-handlers'
import { editorHandlers, editorSchemas } from './editor-handlers'
import { splatMakeHandlers, splatMakeSchemas } from '@/splats/make/rpc-handlers'
import { splatWorldHandlers, splatWorldSchemas } from '@/splats/world/rpc-handlers'
import { applyMood2d, mood2dById } from '@shared/layers2d/moods'
import { sceneLayers, setEntitiesLayer } from '@shared/layers2d/ops'
import { light2dPreset } from '@/layers2d/placement'
import { partMoveProblem } from '@/world/structure'

/** A layer of the scene (2D scenes with layers), else an error naming the layers there are. */
function requireLayer(doc: SceneDoc, layer: string): void {
  const ids = doc.mode === '2d' ? sceneLayers(doc).map((l) => l.id) : []
  if (!ids.includes(layer)) throw new Error(ids.length ? `No layer "${layer}". Layers: ${ids.join(', ')}.` : 'Layers are for 2D scenes.')
}

type Handlers = {
  [M in RendererEngineRpcMethod]: (
    params: EngineRpcMethods[M]['params'],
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
  return {
    id: entity.id,
    name: entity.name,
    parent: entity.parent,
    enabled: entity.enabled,
    components: Object.keys(entity.components),
    position: entity.transform.position,
  }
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

/** The entity a create call makes (validated), without committing it. */
function buildEntity(doc: SceneDoc, params: EngineRpcMethods['scene.createEntity']['params']): Entity {
  if (!ENTITY_PRESETS.includes(params.preset)) {
    throw new Error(`Unknown preset "${params.preset}". Use one of: ${ENTITY_PRESETS.join(', ')}.`)
  }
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

/** The scene after an update call (the same doc when nothing changes), without committing it. */
function applyUpdate(doc: SceneDoc, { id, patch, parent }: EngineRpcMethods['scene.updateEntity']['params']): SceneDoc {
  const current = requireEntity(doc, id)
  if (parent !== undefined && parent !== null) requireEntity(doc, parent)
  const { layer, ...rest } = patch ?? {}
  if (layer) requireLayer(doc, layer)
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

const handlers: Handlers = {
  'scene.describe'() {
    const state = sceneStore.getState()
    const doc = requireDoc()
    return {
      path: state.path,
      name: doc.name,
      environment: doc.environment,
      entityCount: doc.entities.length,
      entities: doc.entities.map(summarize),
      selection: state.selection,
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
    if (params.select !== false) store.select(entity.id)
    return { entity: requireEntity(requireDoc(), entity.id) }
  },

  'scene.batch'({ create = [], update = [] }) {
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
      try { next = applyUpdate(next, params) } catch (error) { throw new Error(`updates[${i}] (${params.id}): ${error instanceof Error ? error.message : String(error)} (nothing was changed)`) }
    }
    const label = create.length && update.length ? `Agent: create ${create.length} and edit ${update.length} objects` : create.length ? (create.length === 1 ? `Agent: create ${created[0]!.name}` : `Agent: create ${create.length} objects`) : `Agent: edit ${update.length} objects`
    if (next !== doc) sceneStore.getState().commit(label, () => next)
    return { created, updated: update.map((u) => u.id) }
  },

  'scene.updateEntity'(params) {
    const doc = requireDoc()
    const current = requireEntity(doc, params.id)
    const next = applyUpdate(doc, params)
    if (next === doc) return { entity: current }
    sceneStore.getState().commit(`Agent: edit ${current.name}`, () => next)
    return { entity: requireEntity(requireDoc(), params.id) }
  },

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

  'scene.setEnvironment'({ environment }) {
    const base = requireDoc()
    // 2D moods ("2d-dusk"...) set the fill light, look, lit layers and a wash (shared/layers2d/moods.ts).
    const mood2d = mood2dById(environment.mood)
    const doc = mood2d ? applyMood2d(base, mood2d.id) : base
    if (mood2d) environment = { ...environment, mood: undefined }
    // Mood, sky / fog / look fields and the time of day in one undo step (shared/look/patch.ts).
    const next = patchEnvironment(doc, environment)
    if (next === base || JSON.stringify(next) === JSON.stringify(base)) return { environment: base.environment, timeOfDay: sceneTimeOfDay(base) }
    const label = mood2d ? `Agent: ${mood2d.label} mood` : environment.mood ? `Agent: ${environment.mood === 'none' ? 'plain look' : `${findMood(environment.mood)?.name ?? environment.mood} mood`}` : 'Agent: edit environment'
    sceneStore.getState().commit(label, () => next)
    return { environment: next.environment, timeOfDay: sceneTimeOfDay(next) }
  },

  'editor.select'({ ids, focus }) {
    requireDoc()
    const store = sceneStore.getState()
    store.select(ids)
    if (focus) getViewportHandle()?.focusSelection()
    return { selection: sceneStore.getState().selection }
  },

  async 'viewport.capture'({ maxSize, view }) {
    const viewport = getViewportHandle()
    if (!viewport) throw new Error('The viewport is not visible right now.')
    if (view) viewport.viewFrom?.(view.at, view.from, view.distance)
    return viewport.capture(maxSize ?? 1280)
  },

  'game.listBehaviors': () => listBehaviors(),
  'game.play': (params) => playGame(params),
  'game.stop': () => stopGame(),
  'game.state': (params) => gameState(params),
  'game.input': (params) => sendGameInput(params),
  'game.viewRect': () => gameViewRect(),
  'game.canvasCapture': (params) => gameCanvasCapture(params),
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
  ...worldHandlers,
  ...surfaceHandlers,
  ...editorHandlers,
  ...splatMakeHandlers,
  ...splatWorldHandlers,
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

async function dispatch(request: EngineRpcRequest): Promise<void> {
  if (!request || !Number.isSafeInteger(request.id) || request.id < 1) return
  try {
    const id = z.string().min(1)
    const ids = z.array(id).max(10_000)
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
      id, parent: id.nullable().optional(),
      patch: z.strictObject({ name: z.string().optional(), enabled: z.boolean().optional(), transform, components, layer: z.string().min(1).nullable().optional() }),
    })
    const schemas = {
      'scene.describe': z.strictObject({}),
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
        weather: z.record(z.string(), z.unknown()).nullable().optional(),
      }) }),
      'editor.select': z.strictObject({ ids, focus: z.boolean().optional() }),
      'viewport.capture': z.strictObject({ maxSize: z.number().int().min(1).max(4096).optional(), view: z.strictObject({ at: Vec3Schema, from: Vec3Schema.optional(), distance: z.number().positive().max(100_000).optional() }).optional() }),
      'game.listBehaviors': z.strictObject({}),
      'game.play': z.strictObject({
        scene: z.string().min(1).max(500).optional(),
        restart: z.boolean().optional(),
        waitMs: z.number().int().min(0).max(10_000).optional(),
      }),
      'game.stop': z.strictObject({}),
      'game.state': z.strictObject({
        consoleLimit: z.number().int().min(0).max(200).optional(),
        sinceConsoleId: z.number().int().min(0).optional(),
        entities: z.boolean().optional(),
      }),
      'game.input': z.strictObject({ steps: inputSteps, consoleLimit: z.number().int().min(0).max(200).optional() }),
      'game.viewRect': z.strictObject({}),
      'game.canvasCapture': z.strictObject({ maxSize: z.number().int().min(16).max(4096).optional() }),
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
      ...worldSchemas,
      ...surfaceSchemas,
      ...editorSchemas,
      ...splatMakeSchemas,
      ...splatWorldSchemas,
    } satisfies Record<RendererEngineRpcMethod, z.ZodType>
    if (!Object.hasOwn(schemas, request.method)) throw new Error(`Unknown engine method "${request.method}".`)
    const method = request.method as RendererEngineRpcMethod
    const handler = handlers[method] as ((params: unknown) => unknown) | undefined
    if (!handler) throw new Error(`Unknown engine method "${request.method}".`)
    const params = schemas[method].parse(request.params)
    // Never cut off a drag the user is making: wait for it to end (calls keep their order).
    // Edits made while the call runs are the AI's: they respect locks (store/scene.ts).
    // Play calls (long, and they edit nothing) are left out, so the user's edits meanwhile stay theirs.
    const play = method.startsWith('game.')
    if (!play) await waitForGestureEnd()
    const result = play ? await handler(params) : await runAsAi(() => handler(params))
    bridge.send('engine-rpc:response', { id: request.id, ok: true, result })
  } catch (err) {
    bridge.send('engine-rpc:response', {
      id: request.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/** Starts answering Engine RPC requests. Returns a function that stops it. */
export function startEngineRpc(): () => void {
  return bridge.on('engine-rpc:request', (request) => void dispatch(request))
}
