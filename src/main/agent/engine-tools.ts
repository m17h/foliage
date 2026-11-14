import { createSdkMcpServer, tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { EnvironmentSchema, Vec3Schema } from '../../shared/scene'
import { MOOD_IDS } from '../../shared/look/patch'
import { MOODS_2D } from '../../shared/layers2d/moods'
import { QUALITY_LEVELS } from '../../shared/look/schema'
import { ENTITY_PRESETS } from '../../shared/scene-ops'
import { ACTION_ID_PATTERN, GAME_INPUT_LIMITS, KEY_CODE_PATTERN, type EngineRpcMethod, type EngineRpcParams } from '../../shared/engine-rpc'
import type { EngineInvoker } from './types'
import { boardTools } from './board-tools'
import { referenceTool } from './reference-tool'
import { slimToolListing } from './compact-tools'
import { pixelTools } from './pixel-tools'
import { rigTools } from './rig-tools'
import { modelTools } from './model-tools'
import { bakeTools } from './bake-tools'
import { terrainTools } from './terrain-tools'
import { effectTools } from './effect-tools'
import { soundTools } from './sound-tools'
import { characterTools } from './character-tools'
import { worldTools } from './world-tools'
import { surfaceTools } from './surface-tools'
import { sliderTools } from './slider-tools'
import { editorTools } from './editor-tools'

const id = z.string().min(1).describe('Stable entity id, not its display name')
const ids = z.array(id).describe('Entity ids; an empty list means no entities')
const parent = id.nullable().optional().describe('Parent id; null moves to scene root; omitted preserves the current parent')
const transform = z.object({
  position: Vec3Schema.optional().describe('Local XYZ position in meters; Y-up, -Z forward'),
  rotation: Vec3Schema.optional().describe('Local XYZ Euler rotation in degrees'),
  scale: Vec3Schema.optional().describe('Local XYZ scale factors'),
}).strict()
const axis = z.number().min(-1).max(1)
const inputStep = z.object({
  actions: z.record(z.string().regex(ACTION_ID_PATTERN), z.union([z.boolean(), axis, z.tuple([axis, axis])]))
    .refine((actions) => Object.keys(actions).length <= GAME_INPUT_LIMITS.maxActions, `At most ${GAME_INPUT_LIMITS.maxActions} actions per step.`)
    .optional()
    .describe("PREFERRED. Input actions from controls.json (defaults: move, look, jump, sprint, interact, primary, secondary, crouch, dodge, pause) held for the step, whatever they are bound to: true for a button, [x, y] for a direction (x right, y forward/up, -1..1; look turns like a stick), -1..1 for an amount."),
  keys: z.array(z.string().regex(KEY_CODE_PATTERN)).max(GAME_INPUT_LIMITS.maxKeys).optional()
    .describe('Raw keys held for the step, as KeyboardEvent.code ("KeyW", "Space", "ShiftLeft") or Mouse0/1/2 (left/middle/right). Only to test a specific key; prefer actions.'),
  look: z.object({
    dx: z.number().min(-GAME_INPUT_LIMITS.maxLook).max(GAME_INPUT_LIMITS.maxLook).describe('Mouse movement right (+) / left (-) in pixels'),
    dy: z.number().min(-GAME_INPUT_LIMITS.maxLook).max(GAME_INPUT_LIMITS.maxLook).describe('Mouse movement down (+) / up (-) in pixels'),
  }).strict().optional().describe('Relative mouse movement spread evenly over the step (camera look in most games)'),
  ms: z.number().min(0).max(GAME_INPUT_LIMITS.maxStepMs).describe('Duration of the step in milliseconds. A step with no actions, keys or look just waits. Actions and keys are held at least 50 ms.'),
}).strict()
/** Loose on the wire; checked field by field in the editor (engine_reference("look")). */
const part = z.record(z.string(), z.unknown()).nullable().optional()
const components = z.record(z.string(), z.unknown()).optional().describe('Merge component keys. Each supplied value REPLACES the entire component (no deep merge); null removes the key. Unspecified keys remain unchanged.')

export const engineSchemas = {
  describe_scene: {},
  get_entities: { ids },
  create_entity: { preset: z.enum(ENTITY_PRESETS), name: z.string().min(1).optional(), parent,
    transform: transform.optional(), components, select: z.boolean().optional(), layer: z.string().min(1).optional() },
  update_entity: { id, patch: z.object({ name: z.string().min(1).optional(), enabled: z.boolean().optional(), transform: transform.optional(), components, layer: z.string().min(1).nullable().optional() }).strict(), parent },
  delete_entities: { ids },
  // Zod 4 partial() still applies inner defaults. Strip those defaults so a
  // background-only patch never resets the scene's ambient lighting.
  set_environment: { environment: z.object({
    background: EnvironmentSchema.shape.background.removeDefault().optional(),
    ambientColor: EnvironmentSchema.shape.ambientColor.removeDefault().optional(),
    ambientIntensity: EnvironmentSchema.shape.ambientIntensity.removeDefault().optional(),
    mood: z.enum(MOOD_IDS.concat('none', ...MOODS_2D.map((m) => m.id)) as [string, ...string[]]).optional().describe('Sets sky, sun, fog, light and grade together; "none" = plain look; 2d-*: 2D scenes'),
    timeOfDay: z.number().min(0).max(24).optional().describe('Hour; turns the sun'),
    sky: part, fog: part, look: part,
    quality: z.enum(QUALITY_LEVELS).nullable().optional(),
    weather: part,
  }).strict() },
  select_entities: { ids, focus: z.boolean().optional().describe('Frame selection in the viewport') },
  capture_viewport: {
    maxSize: z.number().int().positive().max(4096).optional().describe('Maximum screenshot dimension in pixels'),
    view: z.object({ at: Vec3Schema, from: Vec3Schema.optional(), distance: z.number().positive().optional() }).strict().optional()
      .describe('Move the editor camera first (it stays): look at "at" from "from", or keep the direction at "distance" m (2D: half the height shown)'),
  },
  check_game_code: {},
  list_behaviors: {},
  play_game: {
    scene: z.string().min(1).max(500).optional().describe('Project-relative scene file to play, e.g. "scenes/main.scene.json". Omitted plays the scene open in the editor (it is opened first when different).'),
    restart: z.boolean().optional().describe('When the game is already running: true (default) restarts it so the latest code and saved scene are used; false leaves it running.'),
    waitMs: z.number().int().min(0).max(10_000).optional().describe('How long to let the game run after it started before reporting, to collect its first logs and errors. Default 1500.'),
  },
  stop_game: {},
  get_game_state: {
    consoleLimit: z.number().int().min(0).max(200).optional().describe('Maximum console lines to return, newest last. Default 30.'),
    sinceConsoleId: z.number().int().min(0).optional().describe('Only return console lines with an id greater than this (the last id you saw).'),
    entities: z.boolean().optional().describe('Include the live snapshot of entities (positions, velocities, behaviors). Default true.'),
  },
  send_game_input: {
    steps: z.array(inputStep).min(1).max(GAME_INPUT_LIMITS.maxSteps).describe(`Steps played in order, at most ${GAME_INPUT_LIMITS.maxTotalMs} ms in total. Example: [{"actions":{"move":[0,1]},"ms":1000},{"actions":{"jump":true},"ms":100},{"ms":500}]`),
    consoleLimit: z.number().int().min(0).max(200).optional().describe('Maximum console lines logged during the input to return. Default 30.'),
  },
  capture_game: { maxSize: z.number().int().positive().max(4096).optional().describe('Maximum screenshot dimension in pixels. Default 1280.') },
}

/** RPC failures become MCP tool errors, never escape a tool handler. */
export async function engineToolCall<M extends EngineRpcMethod>(invoke: EngineInvoker, method: M, params: EngineRpcParams<M>) {
  try {
    const result = await invoke(method, params)
    if (method === 'viewport.capture' || method === 'game.capture' || method === 'editor.capture') {
      const screenshot = result as { base64: string; mimeType: string; note?: string }
      return { content: [{ type: 'image' as const, data: screenshot.base64, mimeType: screenshot.mimeType }, ...(screenshot.note ? [{ type: 'text' as const, text: screenshot.note }] : [])] }
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}

/** `extra`: tools from connections (bringing PixelLab results into the project), when connected. */
export function createEngineServer(invoke: EngineInvoker, extra: SdkMcpToolDefinition<any>[] = []) {
  return slimToolListing(createSdkMcpServer({ name: 'engine', version: '1.0.0', tools: [
    tool('describe_scene', 'Describe the live open scene: path, environment, compact entities and selection. Call before targeted edits.', engineSchemas.describe_scene, (p) => engineToolCall(invoke, 'scene.describe', p)),
    tool('get_entities', 'Get full entities by stable id including transform and all components; reports missing ids.', engineSchemas.get_entities, (p) => engineToolCall(invoke, 'scene.getEntities', p)),
    tool('create_entity', `Create a live entity with undo support. Presets: ${ENTITY_PRESETS.join(', ')}. Transforms are local, meters, Y-up, right-handed, -Z forward, XYZ Euler degrees. Null parent is root; component overrides replace keys over the preset. layer: 2D layer id.`, engineSchemas.create_entity, (p) => engineToolCall(invoke, 'scene.createEntity', p)),
    tool('update_entity', 'Update a live entity. Only supplied fields change. Transform merges by vector field; components merge by key, replacing entire supplied components, null deletes a key. Parent omitted preserves hierarchy; null reparents to root. layer null: inherit.', engineSchemas.update_entity, (p) => engineToolCall(invoke, 'scene.updateEntity', p)),
    tool('delete_entities', 'Delete entities AND all descendants from the live scene. Undoable.', engineSchemas.delete_entities, (p) => engineToolCall(invoke, 'scene.deleteEntities', p)),
    tool('set_environment', 'Change the 3D look in one undoable step: mood first, then sky/fog/look fields merged over it (null removes; fields: engine_reference("look")), then timeOfDay. Colors hex. Omitted fields unchanged.', engineSchemas.set_environment, (p) => engineToolCall(invoke, 'scene.setEnvironment', p)),
    tool('select_entities', 'Set editor selection by id; [] clears selection. Optionally focus the viewport on it.', engineSchemas.select_entities, (p) => engineToolCall(invoke, 'editor.select', p)),
    tool('capture_viewport', 'Capture the current live viewport as an image. Use after visual changes to check the result.', engineSchemas.capture_viewport, (p) => engineToolCall(invoke, 'viewport.capture', p)),
    tool('check_game_code', "Build the project's game code (behaviors/ and game.ts) right now and report syntax and import errors with file, line and column. Types are not checked. Call after editing code, before play_game.", engineSchemas.check_game_code, (p) => engineToolCall(invoke, 'game.check', p)),
    tool('list_behaviors', "List the behaviors the project's code defines (name, description, parameters with types and defaults, source file) as the editor shows them, plus the build status. Behaviors are attached in scene files under components.behaviors.<Name>.", engineSchemas.list_behaviors, (p) => engineToolCall(invoke, 'game.listBehaviors', p)),
    tool('play_game', 'Start the game in the editor (or restart it when running) from the saved scene. Unsaved editor changes are saved first and the code is rebuilt when it changed. Resolves when the game is running or failed to start; returns ok, error, build errors, the first console lines, stats and an entity snapshot.', engineSchemas.play_game, (p) => engineToolCall(invoke, 'game.play', p)),
    tool('stop_game', 'Stop the running game and return to editing.', engineSchemas.stop_game, (p) => engineToolCall(invoke, 'game.stop', p)),
    tool('get_game_state', 'Report the running game: status, error and warning counts, fps and frame time, recent console lines (newest last, each with an id and the project file:line it came from), and a snapshot of entities with world position, rotation (degrees), velocity and behaviors. Use it to verify what happened without a screenshot.', engineSchemas.get_game_state, (p) => engineToolCall(invoke, 'game.state', p)),
    tool('send_game_input', 'Play-test the running game: each step holds input actions (preferred: "move", "jump" ... from controls.json, independent of key bindings), raw keys and/or moves the mouse for ms milliseconds. Everything is released at the end. Returns the game state afterwards (snapshot and the console lines logged meanwhile, including warnings about unknown actions). The game must be running and not paused.', engineSchemas.send_game_input, (p) => engineToolCall(invoke, 'game.input', p)),
    tool('capture_game', 'Screenshot of the running game exactly as the user sees it, including HUD and other HTML the game draws. The game must be running (use play_game first).', engineSchemas.capture_game, (p) => engineToolCall(invoke, 'game.capture', p)),
    referenceTool(),
    ...boardTools(invoke),
    ...pixelTools(invoke),
    ...rigTools(invoke),
    ...modelTools(invoke),
    ...bakeTools(invoke),
    ...terrainTools(invoke),
    ...effectTools(invoke),
    ...soundTools(invoke),
    ...characterTools(invoke),
    ...worldTools(invoke),
    ...surfaceTools(invoke),
    ...sliderTools(invoke),
    ...editorTools(invoke),
    ...extra,
  ] }))
}
