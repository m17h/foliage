import { createSdkMcpServer, tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { EnvironmentSchema, Vec3Schema } from '../../shared/scene'
import { MOOD_IDS } from '../../shared/look/patch'
import { MOODS_2D } from '../../shared/layers2d/moods'
import { compareAdvice, QUALITY_METHOD } from '../../shared/performance-help'
import { QUALITY_LEVELS } from '../../shared/look/schema'
import { ENTITY_PRESETS } from '../../shared/scene-ops'
import { GAME_INPUT_LIMITS, WATCH_LIMITS, type EngineRpcMethod, type EngineRpcParams, type ViewPoint } from '../../shared/engine-rpc'
import { parsePictureSize } from '../../shared/player-view'
import type { PlayStatus } from '../../shared/play'
import { GameInputSteps, readableStep } from '../../shared/play-input'
import type { EngineInvoker } from './types'
import { boardTools } from './board-tools'
import { referenceTool } from './reference-tool'
import { playStarted, playTest } from './play-test'
import { compactTool, explainIssues, slimToolListing, withNote } from './compact-tools'
import { parseLenient, repairNote } from '../../shared/repair-input'
import { pixelTools } from './pixel-tools'
import { rigTools } from './rig-tools'
import { modelTools } from './model-tools'
import { bakeTools } from './bake-tools'
import { terrainTools } from './terrain-tools'
import { tilemapTools } from './tilemap-tools'
import { effectTools } from './effect-tools'
import { soundTools } from './sound-tools'
import { characterTools } from './character-tools'
import { worldTools } from './world-tools'
import { surfaceTools } from './surface-tools'
import { sliderTools } from './slider-tools'
import { exportTools } from './export-tools'
import { editorTools } from './editor-tools'
import { uiTools } from './ui-tools'
import { playTypeNote } from '../game/type-report'

const id = z.string().min(1).describe('Entity id, not its display name')
const pictureSize = z.string().max(20)
const ids = z.array(id).describe('Entity ids; empty means none')
const parent = id.nullable().optional().describe('Parent id; null moves to scene root; omitted keeps the current parent')
const transform = z.object({
  position: Vec3Schema.optional().describe('Local, meters; Y-up, -Z forward'),
  rotation: Vec3Schema.optional().describe('Local XYZ Euler degrees'),
  scale: Vec3Schema.optional().describe('Local XYZ scale factors'),
}).strict()
/** Loose on the wire; checked field by field in the editor (engine_reference("look")). */
const part = z.record(z.string(), z.unknown()).nullable().optional()
/** A point to look at or from: [x, y, z], [x, y] in 2D (z 0), or an object's id or name. */
const point = z.union([z.array(z.number()).min(2).max(3), z.string().min(1)])
type Point = number[] | string
const vec3 = (v: Point): ViewPoint => (typeof v === 'string' ? v : [v[0]!, v[1]!, v[2] ?? 0])
const toView = <T extends { at: Point; from?: Point }>(view: T): Omit<T, 'at' | 'from'> & { at: ViewPoint; from?: ViewPoint } =>
  ({ ...view, at: vec3(view.at), ...(view.from ? { from: vec3(view.from) } : {}) })
const components = z.record(z.string(), z.unknown()).optional().describe('Merged into what is there: behaviors per name and parameter, other components field by field; null removes a component, behavior, parameter or field. Unmentioned values stay.')
const replace = z.boolean().optional().describe('Replace each supplied component whole instead of merging')

/** play_game modes: start or restart, act on the running game, stop it (default: running when a game runs or is paused, else start). */
export const PLAY_MODES = ['start', 'running', 'stop'] as const

export const engineSchemas = {
  describe_scene: { ids: ids.optional().describe('These entities in full (transform, every component) instead of the scene summary; reports missing ids'),
    find: z.string().max(200).optional().describe('Filter by name, id, tag or behavior'),
    since: z.string().max(64).optional().describe('Prior revision for changed entities and removed ids. Expired returns full summary.') },
  create_entity: { preset: z.enum(ENTITY_PRESETS).optional(), id: z.string().min(1).max(100).optional().describe('A short readable id ("player"); default generated'), name: z.string().min(1).optional(), parent,
    transform: transform.optional(), components, select: z.boolean().optional().describe('Select it (default: the user\'s selection stays)'), layer: z.string().min(1).optional(),
    entities: z.array(z.record(z.string(), z.unknown())).min(1).max(500).optional().describe('Array of creates. Parent may refer to an earlier id.'),
    updates: z.array(z.record(z.string(), z.unknown())).min(1).max(1000).optional().describe('Then apply update_entity updates in the same undo step') },
  update_entity: { id: id.optional(), patch: z.object({ name: z.string().min(1).optional(), enabled: z.boolean().optional(), transform: transform.optional(), components, layer: z.string().min(1).nullable().optional() }).strict().optional(), parent, replace,
    fromGame: z.boolean().optional().describe('Paused game: transform = where it is in the game now (patch fields win)'),
    updates: z.array(z.record(z.string(), z.unknown())).min(1).max(1000).optional().describe('Many in ONE undo step instead: [{id, patch, parent?, replace?, fromGame?}, ...]') },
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
    indoor: part.describe('Rooms/caves: {} = on (covered places keep out sky light, lamps bounce); null = off'),
    pixels: part.describe('3D drawn as pixel art (2.5D): {} = on; height, outline, edges, shades; null = off'),
    weather: part,
    sound: part.describe('Scene sound merged: {} = on (ambience follows the mood); fields: engine_reference("sound"); null = silent'),
    palette: z.unknown().optional().describe('2D game colors: preset or {colors, saturation, tint}'),
    artDirection: z.unknown().optional().describe('Project style guide, alone. {} reads, {preview:true,...} previews. Topic art-direction.'),
  }).strict() },
  select_entities: { ids, focus: z.boolean().optional().describe('Frame selection in the viewport'), ui: z.string().max(300).optional().describe('Paused game: select a piece of its UI instead ("ui/shop.ui.json#buy", "hud", "card:title", "card:title#startText")') },
  capture_viewport: {
    maxSize: z.number().int().positive().max(4096).optional().describe('Longest side, px'),
    size: pictureSize.optional().describe('"1280x720" (default, as players see it), "390x844"..., "panel" (as the user sees it)'),
    view: z.object({ at: point, from: point.optional(), distance: z.number().positive().optional() }).strict().optional()
      .describe('Picture from here (user\'s view returns after): look at "at" (point or object) from "from", or keep the direction at "distance" m (2D: half the height shown)'),
    colliders: z.union([z.boolean(), z.literal('objects')]).optional().describe('Outline physics over the art: magenta solid, yellow triggers, cyan one-way; tile collision too ("objects": without it)'),
  },
  check_game_code: {
    behaviors: z.boolean().optional().describe('Also list the behaviors the code defines (name, description, parameters with types and defaults, source file) as the editor shows them'),
  },
  play_game: {
    replayFrame: z.string().optional().describe('Alone: shared replay photo id'),
    compareQuality: z.literal(true).optional().describe('Alone: compare lower quality in Play'),
    check: z.string().min(1).max(260).optional().describe('Alone: run tests/<name>.playcheck.json on the open scene with fresh progress'),
    mode: z.enum(PLAY_MODES).optional().describe('start: save, rebuild, play. running: use active game (default). stop: return to editor'),
    scene: z.string().min(1).max(500).optional().describe('start: scene path (default: open scene)'),
    restart: z.boolean().optional().describe('start: restart with latest code and scene (default true)'),
    waitMs: z.number().int().min(0).max(60_000).optional().describe('start: ms to run before reporting (default 1500)'),
    input: z.preprocess((steps) => (Array.isArray(steps) ? steps.map(readableStep) : steps && typeof steps === 'object' ? [readableStep(steps)] : steps), GameInputSteps.min(1)).optional(),
    watch: z.array(z.string().min(1).max(WATCH_LIMITS.length)).max(WATCH_LIMITS.count).optional().describe('Entity ids or names reported after each step (default: the player)'),
    capture: z.union([z.boolean(), z.literal('colliders'), z.literal('navmesh')]).optional().describe('Final picture. colliders: physics outlines. navmesh (3D): walkable area, walker routes orange'),
    frames: z.number().optional().describe('2-8 pictures over time after the input'),
    every: z.number().optional().describe('ms between frames (100)'),
    stop: z.boolean().optional().describe('Stop the game at the end'),
    consoleLimit: z.number().int().min(0).max(1000).optional().describe('Console lines returned, newest last (default 30)'),
    sinceConsoleId: z.number().int().min(0).optional().describe('running report: only console lines after this id'),
    entities: z.boolean().optional().describe('running report: include the entity snapshot (default true)'),
    maxSize: z.number().int().positive().max(4096).optional().describe('Longest side, px (default 1280)'),
    size: pictureSize.optional().describe('Picture shape, as in capture_viewport'),
    pause: z.boolean().optional().describe('true pauses (after input), false continues'),
    transition: z.union([z.literal(true), z.string()]).optional().describe('Plays a scene transition: true (the scene’s own), a kind, a picture’s path, your own by name'),
    pick: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict().optional(),
    view: z.object({ at: point, from: point.optional() }).strict().optional(),
  },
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

const createItem = z.object({ preset: z.enum(ENTITY_PRESETS).default('empty'), id: z.string().min(1).max(100).optional(), name: z.string().min(1).optional(), parent, transform: transform.optional(), components, layer: z.string().min(1).optional() }).strict()
const updateItem = z.object({ id, patch: engineSchemas.update_entity.patch, parent, replace, fromGame: engineSchemas.update_entity.fromGame }).strict()
  .refine((u) => u.patch || u.fromGame, { message: 'Give patch, or fromGame: true', path: ['patch'] })
  .transform((u) => ({ ...u, patch: u.patch ?? {} }))

/** Many creations or edits in one undo step: each item checked first, so a mistake changes nothing. */
async function batchCall(invoke: EngineInvoker, create: Record<string, unknown>[], update: Record<string, unknown>[]) {
  const bad: string[] = []
  const notes: string[] = []
  const parse = <T extends z.ZodType>(list: Record<string, unknown>[], key: string, schema: T) => list.flatMap((item, i) => {
    const result = parseLenient(schema, item)
    notes.push(...result.notes.map((n) => `${key}[${i}]: ${n}`))
    if (result.success) return [result.data as z.output<T>]
    if (bad.length < 5) bad.push(explainIssues(result.error, schema, result.data, undefined).replace('Invalid input, nothing was changed:', key + '[' + i + ']:'))
    return []
  })
  const creates = parse(create, 'entities', createItem)
  const updates = parse(update, 'updates', updateItem)
  if (bad.length) return { isError: true, content: [{ type: 'text' as const, text: 'Invalid input, nothing was changed:\n' + bad.join('\n') }] }
  return withNote(await engineToolCall(invoke, 'scene.batch', {
    ...(creates.length && { create: creates as EngineRpcParams<'scene.createEntity'>[] }),
    ...(updates.length && { update: updates as EngineRpcParams<'scene.updateEntity'>[] }),
  }), repairNote(notes))
}

const badSize = (size: string) => `size is WIDTHxHEIGHT like "1280x720" or "390x844", or "panel" (got ${JSON.stringify(size)}).`
/** A picture's `size` for the engine: nothing when none was asked for. */
const sized = (size: string | undefined) => {
  const parsed = size === undefined ? null : parsePictureSize(size)
  return parsed ? { size: parsed } : {}
}

type PlayInput = z.infer<z.ZodObject<typeof engineSchemas.play_game>>
const fail = (text: string) => Promise.resolve({ isError: true, content: [{ type: 'text' as const, text }] })

/** Adds a line to a tool result (a note about fields that were ignored). */
async function noted<T extends { content: unknown[] }>(result: Promise<T>, note: string): Promise<T> {
  if (!note) return result
  const r = await result
  return { ...r, content: [...r.content, { type: 'text' as const, text: note }] }
}

/**
 * play_game, every way of running and testing the game in one tool:
 * start (and test in the same call), act on the running game (input, a
 * picture, a full report) or stop it. Report-shaping fields that do not
 * apply (sinceConsoleId, entities) are ignored with a note saying so; fields
 * that change what happens (starting a game, watching without input) are
 * refused, naming only the fields actually given.
 */
export function playGame(invoke: EngineInvoker, p: PlayInput) {
  if (p.size !== undefined && !parsePictureSize(p.size)) return fail(badSize(p.size))
  if (p.replayFrame !== undefined) {
    if (Object.entries(p).some(([key, value]) => key !== 'replayFrame' && value !== undefined)) return fail('Use replayFrame alone.')
    return invoke('game.state', { replayFrame: p.replayFrame, entities: false, consoleLimit: 0 }).then(({ sharedMoment }) => (
      sharedMoment ? { content: [
        { type: 'text' as const, text: sharedMoment.description },
        { type: 'image' as const, mimeType: 'image/jpeg', data: sharedMoment.photo },
      ] } : { isError: true, content: [{ type: 'text' as const, text: 'This replay picture is no longer shared. Use the context in the message.' }] }
    )).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)))
  }
  if (p.compareQuality) {
    if (Object.entries(p).some(([key, value]) => key !== 'compareQuality' && value !== undefined)) return fail('Use compareQuality alone during Play.')
    return invoke('game.state', { compareQuality: true, entities: false, consoleLimit: 0 }).then(({ qualityComparison: pair, performance, stats }) => {
      if (!pair) return { isError: true, content: [{ type: 'text' as const, text: stats?.breakdown?.quality === 'low'
        ? 'Already using the lowest quality.' : 'No comparison available. Try again in a running game with a steady camera.' }] }
      const { image: original, ...before } = pair.before
      const { image: preview, ...after } = pair.after
      return { content: [
        { type: 'text' as const, text: JSON.stringify({
          scene: pair.scene, before, after, performance, method: QUALITY_METHOD, reading: compareAdvice(pair),
          note: pair.overridden ? 'Game code controls quality. Original restored.' : 'Original restored. Use set_environment quality only if the creator wants the trade-off.',
        }) },
        { type: 'image' as const, mimeType: 'image/jpeg', data: original },
        { type: 'image' as const, mimeType: 'image/jpeg', data: preview },
      ] }
    }).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)))
  }
  if (p.check !== undefined) {
    if (Object.entries(p).some(([key, value]) => key !== 'check' && value !== undefined)) return fail('Use check on its own. It starts and stops the game for you.')
    return invoke('game.runCheck', { path: p.check }).then((result) => ({
      isError: !result.ok,
      content: [{ type: 'text' as const, text: `${result.ok ? 'PASSED' : 'FAILED'}${result.step >= 0 ? ' at step ' + (result.step + 1) : ''}: ${result.message}` }],
    })).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)))
  }
  const { pause, pick, view, transition, ...rest } = p
  if (transition !== undefined) return transitionThen(invoke, transition, { pause, pick, view, ...rest })
  if (pause !== undefined || pick || view) return pausedGame(invoke, p)
  return playGameAs(invoke, rest)
}

/** A scene transition on the running game (true: the scene's own; or a kind), then the rest (frames to see it). */
async function transitionThen(invoke: EngineInvoker, transition: unknown, rest: Omit<PlayInput, 'transition'>): Promise<Result> {
  if (typeof transition !== 'boolean' && typeof transition !== 'string') return fail('transition is true (the scene’s own), a kind (fade, dissolve, iris, wipe, pixelate, shutter), a picture’s path, or the name of one your code draws.')
  const mode = rest.mode ?? 'running'
  if (mode !== 'running') return fail('transition plays on the running game: start it first (play_game), then give transition with mode "running" (or leave mode out).')
  if (rest.input) return fail('transition plays on the scene as it is: give input in another call.')
  const played = await engineToolCall(invoke, 'game.transition', { transition })
  if (played.isError) return played as Result
  const more = { ...rest, mode: 'running' as const }
  if (!(more.capture || more.frames || more.stop || more.pause !== undefined)) return played as Result
  const r = (await (more.pause !== undefined || more.pick || more.view ? pausedGame(invoke, more) : playGameAs(invoke, more))) as Result
  return { ...(r.isError ? { isError: true } : {}), content: [...(played.content as Content[]), ...r.content] }
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
type Result = { isError?: boolean; content: Content[] }

/**
 * Pausing, picking and looking from elsewhere, around whatever else the call asks. Read the way it is meant:
 * what is played (a start, input) comes first, then the pause, pick and picture. A `view` or `pick` of a game
 * that runs on its own holds it for the picture and lets it go on, so looking anywhere never takes two calls.
 */
async function pausedGame(invoke: EngineInvoker, p: PlayInput): Promise<Result> {
  const { pause, pick, view, stop, ...rest } = p
  if (rest.mode === 'stop') return fail('mode "stop" stops the game: to look first and then stop, leave mode out and give stop: true.')
  const out: Content[] = []
  let failed = false
  const step = async (result: Promise<unknown>) => {
    const r = (await result) as Result
    out.push(...r.content)
    if (r.isError) failed = true
    return !r.isError
  }
  const done = () => ({ ...(failed ? { isError: true } : {}), content: out })
  let status = await playStatus(invoke)
  const starts = rest.mode === 'start' || rest.scene !== undefined || rest.restart !== undefined || rest.waitMs !== undefined || (status === 'stopped' && rest.mode !== 'running' && pause !== false)
  const colliders = rest.capture === 'colliders' ? { colliders: true as const } : rest.capture === 'navmesh' ? { navmesh: true } : {}
  // Asked for along with a view, `capture: true` is that view's picture, not a second one.
  const plays = { ...rest, capture: view ? undefined : rest.capture }
  const played = starts || plays.input || plays.frames
  if (played) {
    if (status === 'paused' && !starts && (pause === false || plays.input) && !(await step(engineToolCall(invoke, 'game.pause', { pause: false })))) return done()
    await step(playGameAs(invoke, { ...plays, ...(starts ? { mode: 'start' as const } : { mode: 'running' as const }) }))
    status = await playStatus(invoke)
    if (status === 'stopped') return done()
  }
  const held = Boolean(pick || view) && status !== 'paused' && pause !== true
  if (pause === true || held) {
    const paused = await engineToolCall(invoke, 'game.pause', { pause: true })
    if (pause || paused.isError) out.push(...(paused.content as Content[]))
    if (paused.isError) return { isError: true, content: out }
  }
  if (pick) await step(engineToolCall(invoke, 'game.pick', { ...pick, ...sized(rest.size) }))
  if (view) await step(viewCapture(invoke, toView(view), { maxSize: rest.maxSize, ...sized(rest.size), ...colliders }))
  if (held || (pause === false && status === 'paused')) {
    const on = await engineToolCall(invoke, 'game.pause', { pause: false })
    if (pause === false || on.isError) await step(Promise.resolve(on))
    else out.push({ type: 'text', text: 'The game was held for this and goes on.' })
  }
  if (!played && (plays.watch || plays.capture || stop)) await step(playGameAs(invoke, { ...plays, mode: 'running', stop }))
  else if (stop) await step(engineToolCall(invoke, 'game.stop', {}))
  return done()
}

/** A picture of the paused game from `view` (Look around); the user's view is put back unless they were looking around. */
async function viewCapture(invoke: EngineInvoker, view: { at: ViewPoint; from?: ViewPoint }, params: EngineRpcParams<'game.capture'>): Promise<Result> {
  let before: { wasLookingAround: boolean }
  try {
    before = await invoke('game.view', view)
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
  }
  try {
    const shot = await engineToolCall(invoke, 'game.capture', params)
    const note = before.wasLookingAround ? 'The user was looking around: their view now shows this one.' : "Taken from that view; the user's view is back as it was."
    return { ...shot, content: [...(shot.content as Content[]), { type: 'text', text: note }] }
  } finally {
    if (!before.wasLookingAround) await invoke('game.view', { off: true }).catch(() => undefined)
  }
}

/** The game's status, or 'stopped' when the editor does not answer. */
async function playStatus(invoke: EngineInvoker): Promise<PlayStatus> {
  return (await playStatusBy(invoke)).status
}

async function playStatusBy(invoke: EngineInvoker): Promise<{ status: PlayStatus; mine: boolean }> {
  try {
    const state = (await invoke('game.state', { consoleLimit: 0, entities: false })) as { status?: PlayStatus; pausedByAgent?: boolean }
    return { status: state.status ?? 'stopped', mine: state.pausedByAgent === true }
  } catch {
    return { status: 'stopped', mine: false }
  }
}

/**
 * Without a mode, a game that already runs (or that the user paused) is acted on as it is: a picture or
 * input never restarts it. It starts only when stopped, or when start fields (scene, restart, waitMs) are
 * given. A start that restarts a paused game says so plainly.
 */
async function playGameAs(invoke: EngineInvoker, p: Omit<PlayInput, 'pause' | 'pick' | 'view'>): Promise<Result> {
  if (p.mode === 'stop' || p.mode === 'running') return playGameIn(invoke, p, p.mode)
  const { status, mine } = await playStatusBy(invoke)
  const startAsked = p.mode === 'start' || p.scene !== undefined || p.restart !== undefined || p.waitMs !== undefined
  if (!startAsked && status !== 'stopped') {
    const note = `The game was already ${status === 'paused' ? 'paused' : 'running'}, so this acted on it as it is (not restarted). After changing code or the scene, mode "start" restarts it.`
    return noted(playGameIn(invoke, p, 'running'), note)
  }
  if (status === 'paused' && !mine && p.restart !== false) return noted(playGameIn(invoke, p, 'start'), 'The user had paused the game: it was restarted from the beginning, so what they paused is gone.')
  return playGameIn(invoke, p, 'start')
}

function playGameIn(invoke: EngineInvoker, p: Omit<PlayInput, 'pause' | 'pick' | 'view'>, mode: (typeof PLAY_MODES)[number]): Promise<Result> {
  const { scene, restart, waitMs, input, watch, capture, stop, consoleLimit, sinceConsoleId, entities, maxSize, size: _size } = p
  const size = sized(_size)
  const frames = p.frames ? { count: p.frames, every: p.every ?? 100 } : undefined
  const colliders = capture === 'colliders' ? { colliders: true as const } : capture === 'navmesh' ? { navmesh: true } : {}
  const given = (fields: Record<string, unknown>) => Object.entries(fields).filter(([, v]) => v !== undefined).map(([k]) => k)
  if (mode === 'stop') {
    if (input || watch || capture || frames) return noted(playGameIn(invoke, { ...p, stop: true }, 'running'), 'Read as: do this on the running game, then stop it.')
    return noted(engineToolCall(invoke, 'game.stop', {}), ignoredNote(given({ consoleLimit, sinceConsoleId, entities, maxSize }), 'mode "stop" gives no report'))
  }
  if (mode === 'start') {
    const note = ignoredNote(given({ sinceConsoleId, entities }), 'they shape the report of play_game({mode: "running"}) without input')
    // Type errors in the game code, checked while the game starts: one line when there are any.
    const types = playTypeNote()
    if (!(input || watch || capture || stop || frames)) return withTypeNote(noted(playStarted(invoke, { scene, restart, waitMs }), note), types)
    return withTypeNote(noted(playTest(invoke, { scene, restart, waitMs }, { steps: input, watch, capture, frames, stop, consoleLimit, maxSize, ...size }), note), types)
  }
  const extra = given({ scene, restart, waitMs })
  if (scene !== undefined || restart) return fail(`${extra.join(', ')}: these start a game; leave them out with mode "running" (or use mode "start").`)
  if (extra.length) return noted(playGameIn(invoke, { ...p, restart: undefined, waitMs: undefined, ...(waitMs && !input ? { input: [{ ms: waitMs }] } : {}) }, 'running'), waitMs && !input ? `waitMs belongs to a start; the running game played on for ${waitMs} ms instead.` : `Ignored ${extra.join(', ')}: for mode "start".`)
  if (input) {
    const note = ignoredNote(given({ sinceConsoleId, entities }), 'they shape the report without input; with input, watch picks what is reported')
    return noted(playTest(invoke, null, { steps: input, watch, capture, frames, stop, consoleLimit, maxSize, ...size }), note)
  }
  if (watch) return playTest(invoke, null, { steps: [{ ms: 0 }], watch, capture, frames, stop, consoleLimit, maxSize, ...size })
  if (capture || stop || frames) {
    const note = ignoredNote(given({ sinceConsoleId, entities, consoleLimit }), 'they shape the report, which capture and stop do not give')
    if (frames) return noted(playTest(invoke, null, { capture, frames, stop, maxSize, ...size }), note)
    if (capture && !stop) return noted(engineToolCall(invoke, 'game.capture', { maxSize, ...size, ...colliders }), note)
    if (stop && !capture) return noted(engineToolCall(invoke, 'game.stop', {}), note)
    return noted(playTest(invoke, null, { capture, stop, maxSize, ...size }), note)
  }
  return engineToolCall(invoke, 'game.state', { consoleLimit, sinceConsoleId, entities })
}

/** Adds the type check's line (if any) to a play_game result. */
async function withTypeNote<T extends { content: unknown[] }>(result: Promise<T>, note: Promise<string | null>): Promise<T> {
  const [r, line] = await Promise.all([result, note.catch(() => null)])
  return line ? { ...r, content: [...r.content, { type: 'text' as const, text: line }] } : r
}

/** "Ignored entities: ..." for the given fields that do not apply ('' when none). */
function ignoredNote(fields: string[], why: string): string {
  return fields.length ? `Ignored ${fields.join(' and ')}: ${why}.` : ''
}

/** `extra`: tools from connections (bringing PixelLab results into the project), when connected. */
export function createEngineServer(invoke: EngineInvoker, extra: SdkMcpToolDefinition<any>[] = []) {
  // alwaysLoad: Claude Code defers MCP tools behind ToolSearch by default; the engine's are in the
  // prompt from the first turn, so the model never concludes one is missing (session-options.ts).
  return slimToolListing(createSdkMcpServer({ name: 'engine', version: '1.0.0', alwaysLoad: true, tools: [...engineTools(invoke), ...extra] }))
}

/** The same handlers and validation shapes back Claude MCP and Codex dynamic calls. */
export function engineTools(invoke: EngineInvoker): SdkMcpToolDefinition<any>[] {
  return [
    tool('describe_scene', 'Live scene, environment, layers, selection and up to 150 objects with behaviors. Use find if more. Read before targeted edits.', engineSchemas.describe_scene, (p) => (p.ids ? engineToolCall(invoke, 'scene.getEntities', { ids: p.ids }) : engineToolCall(invoke, 'scene.describe', p.find ? { find: p.find } : p.since ? { since: p.since } : {}))),
    tool('create_entity', `Create live entities (undoable): one, or many in one step with entities. Presets: ${ENTITY_PRESETS.join(', ')} (default empty). Transforms are local, meters, Y-up, -Z forward, XYZ Euler degrees. Null parent is root; components merge over the preset. layer: 2D layer id. Many sprites or props: place_objects.`, engineSchemas.create_entity, (p) => {
      const { entities, updates, ...given } = p
      const one = given.preset || !given.components ? given : { ...given, preset: 'empty' as const }
      if (entities || (one.preset && updates)) return batchCall(invoke, [...(one.preset ? [one] : []), ...(entities ?? [])], updates ?? [])
      if (!one.preset) return Promise.resolve({ isError: true, content: [{ type: 'text' as const, text: 'Give preset (one entity) or entities (several).' }] })
      return engineToolCall(invoke, 'scene.createEntity', one as EngineRpcParams<'scene.createEntity'>)
    }),
    tool('update_entity', 'Update live entities: one, or many in one undo step with updates. Only supplied fields change; locked objects refuse. Transform merges by vector field; components merge field by field, settings like sprite.sway too (behaviors per parameter), null deletes; replace: true swaps whole components. Parent omitted keeps; null reparents to root. layer null: inherit.', engineSchemas.update_entity, (p) => {
      const { updates, ...one } = p
      if (updates) return batchCall(invoke, [], one.id ? [one, ...updates] : updates)
      if (!one.id || !(one.patch || one.fromGame)) return Promise.resolve({ isError: true, content: [{ type: 'text' as const, text: 'Give id and patch or fromGame (one entity), or updates (several).' }] })
      return engineToolCall(invoke, 'scene.updateEntity', { ...one, patch: one.patch ?? {} } as EngineRpcParams<'scene.updateEntity'>)
    }),
    tool('delete_entities', 'Delete entities AND all descendants from the live scene. Undoable; locked objects refuse.', engineSchemas.delete_entities, (p) => engineToolCall(invoke, 'scene.deleteEntities', p)),
    tool('set_environment', 'Scene mood then sky/fog/look fields (null removes, topic look), timeOfDay and sound. Colors hex. Omitted fields unchanged.', engineSchemas.set_environment, (p) => engineToolCall(invoke, 'scene.setEnvironment', p as never)),
    tool('select_entities', 'Set editor selection by id; [] clears it. Optionally focus the viewport on it.', engineSchemas.select_entities, (p) => engineToolCall(invoke, 'editor.select', p)),
    tool('capture_viewport', 'Picture of the scene from the user\'s camera, to check visual changes.', engineSchemas.capture_viewport, ({ view, size, ...p }) => size !== undefined && !parsePictureSize(size) ? fail(badSize(size)) : engineToolCall(invoke, 'viewport.capture', { ...p, ...sized(size), ...(view ? { view: toView(view) } : {}) })),
    tool('check_game_code', "Build the project's game code (behaviors/ and game.ts) now and report syntax and import errors with file, line and column, and type errors against the engine's API (types: wrong names or arguments; they don't stop Play but are usually bugs). behaviors: true also lists the behaviors it defines with their parameters (attached in scene files under components.behaviors.<Name>). Call after editing code, before play_game.", engineSchemas.check_game_code, async (p) => {
      const check = await engineToolCall(invoke, 'game.check', {})
      if (!p.behaviors || check.isError) return check
      const list = await engineToolCall(invoke, 'game.listBehaviors', {})
      return { ...(list.isError ? { isError: true } : {}), content: [...check.content, ...list.content] }
    }),
    compactTool('play_game', 'Run checks or combine input, watch, capture, frames and stop. Reports errors, placement, events, pose and console. Mode running alone: console ids, file:line, performance advice and entities. Pictures show what a player sees, HUD included.', engineSchemas.play_game, { loose: { input: `Steps like a player, in order: {actions? (controls.json, PREFERRED): true, [x, y] (x right, y forward/up) or -1..1; keys?: ["KeyW"]; look?: {dx, dy} px or {at: AIM}; mouse?: {at: AIM, to? (drag), button?: "left"|"right"|"middle" (held for ms), wheel?}; run?: JS run in the game ({game, entity, THREE, engine, input}; return shows a value); until?: JS, ends the step when true; picture?: true (while held); ms}. AIM: object id/name, UI text or "#node", [x,y,z] or picture [0..1,0..1]. E.g. [{"actions":{"move":[0,1]},"ms":900},{"mouse":{"at":"Start","button":"left"}},{"look":{"at":"boss"},"ms":400},{"run":"return entity('boss').position"}]`, pick: 'What is here (0..1 of the last picture): UI, objects', view: 'Picture of the game from anywhere (a running game is held for it)' } }, (p) => playGame(invoke, p)),
    referenceTool(),
    ...boardTools(invoke),
    ...pixelTools(invoke),
    ...rigTools(invoke),
    ...modelTools(invoke),
    ...bakeTools(invoke),
    ...terrainTools(invoke),
    ...tilemapTools(invoke),
    ...effectTools(invoke),
    ...soundTools(invoke),
    ...characterTools(invoke),
    ...worldTools(invoke),
    ...surfaceTools(invoke),
    ...sliderTools(invoke),
    ...uiTools(invoke),
    ...exportTools(invoke),
    ...editorTools(invoke),
  ]
}
