/**
 * Validation of messages from the game page. Everything the game sends is
 * untrusted project output: messages are checked against the protocol in
 * `@shared/play`, strings are capped and arrays bounded before use.
 */
import { z } from 'zod'
import { lowerQuality } from '@shared/performance-help'
import { BehaviorInfoSchema, type BehaviorInfo } from '@shared/behavior'
import { TRACE_BATCH } from '@shared/event-trace'
import { MAX_LIVE_ID } from '@shared/live-numbers/format'
import {
  BACKDROP_WHY,
  CAPTURE_SUBJECT_LIMIT,
  EDIT_POSES_MAX,
  GAME_CHANNEL,
  PICK_MAX,
  SNAPSHOT_ENTITY_LIMIT,
  UI_BOXES_MAX,
  UI_NODE_BOXES_MAX,
  type ErrorOrigin,
  type GameMessage,
  type GameSnapshot,
  type GameStats,
  type HostMessage,
  type LogLevel,
} from '@shared/play'

export const MAX_TEXT = 4000
export const MAX_STACK = 8000
const MAX_BEHAVIORS = 500
const MAX_PARAMS = 100

/** A string capped at `max` characters (longer ones are cut, not rejected). */
const capped = (max: number) => z.string().transform((s) => (s.length > max ? `${s.slice(0, max)}…` : s))
const finite = z.number().refine(Number.isFinite)
const vec3 = z.tuple([finite, finite, finite])

const UiBoxesSchema = z.array(z.object({ x: finite.min(-100_000).max(100_000), y: finite.min(-100_000).max(100_000), width: finite.min(0).max(100_000), height: finite.min(0).max(100_000) })).max(UI_BOXES_MAX)
const ViewSizeSchema = z.object({ width: finite.min(0).max(100_000), height: finite.min(0).max(100_000) })

const OriginSchema = z.object({
  behavior: capped(80).optional(),
  hook: capped(40).optional(),
  entityId: capped(200).optional(),
  entityName: capped(200).optional(),
}).transform((o): ErrorOrigin => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)))

/** Named numbers (stage or pass timings): at most 32 of them, names capped. */
const timings = z.record(capped(40), finite.min(0)).refine((r) => Object.keys(r).length <= 32)

const BreakdownSchema = z.object({
  cpuMs: finite.min(0),
  gpuMs: finite.min(0).nullable(),
  stages: timings,
  gpuPasses: timings.nullable(),
  slowest: capped(80),
  drawCalls: finite.min(0),
  triangles: finite.min(0),
  p95Ms: finite.min(0),
  worstMs: finite.min(0),
  hitches: finite.min(0),
  stop: z.object({
    ms: finite.min(0),
    at: finite.min(0),
    count: finite.min(0),
    causes: z.array(z.object({ kind: capped(20), ms: finite.min(0), stage: capped(20).optional(), what: z.array(capped(200)).max(8) })).max(12),
  }).optional().catch(undefined),
  heapMb: finite.min(0).nullable(),
  quality: capped(20),
  pixels: z.tuple([finite.min(0), finite.min(0)]),
})

const StatsSchema = z.object({
  fps: finite.min(0),
  frameMs: finite.min(0),
  entities: finite.min(0),
  bodies: finite.min(0),
  frames: finite.min(0).optional(),
  // An older or broken game page may send something else: the readout then shows only the fps.
  breakdown: BreakdownSchema.optional().catch(undefined),
})

// --- pause and change: what the paused game reports (shared/play.ts) ---------------------------

const MAX_ID = 400
const quat = z.tuple([finite, finite, finite, finite])
const mat4 = z.array(finite).length(16)
const count = (max: number) => z.number().int().min(0).max(max)

const SpawnOriginSchema = z.object({
  by: z.object({ entityId: capped(MAX_ID), entityName: capped(200), behavior: capped(80), source: capped(500).optional() }).nullable(),
  template: capped(500).optional(),
  part: capped(MAX_ID).optional(),
  param: capped(80).optional(),
  clonedFrom: capped(MAX_ID).optional(),
  tilemap: capped(MAX_ID).optional(),
  stack: capped(MAX_STACK).optional(),
})

const PoseSchema = z.object({
  local: z.object({ position: vec3, rotation: vec3, scale: vec3 }),
  world: z.object({ position: vec3, quaternion: quat, scale: vec3 }),
  parent: capped(MAX_ID).nullable(),
  parentWorld: mat4,
  sceneParent: capped(MAX_ID).nullable().optional(),
  sceneParentWorld: mat4.optional(),
  bounds: z.object({ min: vec3, max: vec3 }).nullable(),
})

const PickHitSchema = z.object({
  id: capped(MAX_ID),
  name: capped(200),
  chain: z.array(capped(MAX_ID)).max(64),
  behaviors: z.array(capped(80)).max(64),
  kind: capped(40),
  inScene: z.boolean(),
  point: vec3,
  normal: vec3.nullable(),
  pose: PoseSchema,
  madeBy: SpawnOriginSchema.optional(),
  /** Particles were hit: the effect they belong to. */
  effect: capped(500).optional().catch(undefined),
  backdrop: z.boolean().optional(),
  backdropWhy: z.enum(BACKDROP_WHY).optional().catch(undefined),
})

const UiRefSchema = z.object({
  part: capped(40).optional(),
  screen: capped(40).optional(),
  choice: count(10_000).optional(),
  param: capped(80).optional(),
  source: capped(MAX_ID).optional(),
  doc: capped(500).optional(),
  node: capped(200).optional(),
  owner: capped(MAX_ID).optional(),
  behavior: capped(80).optional(),
  index: count(100_000).optional(),
})

const UiRectSchema = z.object({ x: finite, y: finite, width: finite.min(0), height: finite.min(0) })

const UiHitSchema = UiRefSchema.extend({
  kind: z.enum(['part', 'node', 'code']),
  label: capped(200),
  rect: UiRectSchema,
  text: capped(200).optional(),
  outer: z.object({ node: capped(200).optional(), part: capped(40).optional(), label: capped(200), rect: UiRectSchema }).optional(),
  said: z.array(capped(700)).max(8).optional(),
  classes: z.array(z.array(capped(80)).max(12)).max(6).optional(),
  spot: UiRectSchema.optional(),
  veil: z.boolean().optional(),
})

const EditCameraSchema = z.object({
  projection: z.enum(['perspective', 'orthographic']),
  position: vec3,
  quaternion: quat,
  fov: finite.min(0).max(180),
  zoom: finite.min(0),
  near: finite.min(0),
  far: finite.min(0),
  orthoHeight: finite.min(0),
})

const PointSchema = z.object({ x: finite, y: finite })

const SnapshotEntitySchema = z.object({
  id: capped(200),
  name: capped(200),
  enabled: z.boolean(),
  position: vec3,
  rotation: vec3,
  velocity: vec3.optional(),
  behaviors: z.array(capped(80)).max(64),
  animator: z.object({ state: capped(40), action: capped(80), clips: z.array(capped(200)).max(8) }).optional(),
  sprite: z.object({ animation: capped(80), direction: capped(40).optional(), flipX: z.boolean().optional() }).optional(),
  madeBy: SpawnOriginSchema.optional(),
})

const SnapshotSchema = z.object({
  subjects: z.array(z.object({
    kind: z.enum(['player', 'enemy', 'hazard']),
    x: finite.min(0).max(1),
    y: finite.min(0).max(1),
    height: finite.positive().max(1),
  })).max(CAPTURE_SUBJECT_LIMIT).optional(),
  scene: capped(500),
  time: finite,
  frame: finite,
  paused: z.boolean(),
  gamePaused: z.boolean().optional(),
  reading: finite.optional(),
  entities: z.array(SnapshotEntitySchema).max(SNAPSHOT_ENTITY_LIMIT),
  truncated: z.boolean(),
})

const LEVELS = ['debug', 'log', 'info', 'warn', 'error'] as const satisfies readonly LogLevel[]

const TraceRefSchema = z.object({ id: capped(200), name: capped(200), kind: capped(80).optional() })
const TraceEntrySchema = z.object({
  seq: z.number().int().nonnegative(),
  t: finite,
  kind: z.enum(['event', 'link', 'emit', 'scene', 'counter', 'error', 'contact']),
  count: z.number().int().min(1),
  source: TraceRefSchema.optional(),
  event: capped(500).optional(),
  info: capped(200).optional(),
  listeners: z.number().int().nonnegative().optional(),
  links: z.number().int().nonnegative().optional(),
  action: capped(80).optional(),
  target: TraceRefSchema.nullable().optional(),
  wanted: capped(200).optional(),
  value: capped(200).optional(),
  ok: z.boolean().optional(),
  reason: capped(400).optional(),
  index: z.number().int().nonnegative().optional(),
})

const QualitySampleSchema = z.object({
  quality: z.enum(['low', 'medium', 'high']),
  pixels: z.tuple([z.number().int().positive().max(32768), z.number().int().positive().max(32768)]),
  ms: finite.min(0).max(10_000),
  min: finite.min(0).max(10_000),
  max: finite.min(0).max(10_000),
  image: z.string().min(1).max(1_200_000).regex(/^[A-Za-z0-9+/=]+$/),
}).refine((s) => s.min <= s.ms && s.ms <= s.max)

const MessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), mode: z.enum(['play', 'inspect']), behaviors: z.array(z.unknown()).max(MAX_BEHAVIORS) }),
  z.object({ type: z.literal('need-atlas'), key: z.string().min(1).max(64) }),
  z.object({ type: z.literal('started'), scene: capped(500) }),
  z.object({ type: z.literal('log'), level: z.enum(LEVELS), text: capped(MAX_TEXT), stack: capped(MAX_STACK).optional() }),
  z.object({
    type: z.literal('error'),
    message: capped(MAX_TEXT),
    stack: capped(MAX_STACK).optional(),
    origin: OriginSchema.optional(),
    fatal: z.boolean().optional(),
  }),
  z.object({ type: z.literal('stats'), stats: StatsSchema }),
  z.object({
    type: z.literal('quality-comparison'),
    requestId: z.number().int().nonnegative(),
    result: z.object({
      scene: z.string().min(1).max(500),
      overridden: z.boolean(),
      before: QualitySampleSchema,
      after: QualitySampleSchema,
    }).refine((pair) => lowerQuality(pair.before.quality) === pair.after.quality).nullable(),
  }),
  z.object({ type: z.literal('replay-advanced'), requestId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('snapshot'), requestId: z.number().int().nonnegative(), snapshot: SnapshotSchema }),
  z.object({ type: z.literal('pointer-lock'), locked: z.boolean() }),
  z.object({
    type: z.literal('capture'),
    requestId: z.number().int().nonnegative(),
    image: z.object({ mimeType: z.literal('image/jpeg'), base64: z.string().max(24_000_000).regex(/^[A-Za-z0-9+/=]*$/), width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) }).nullable(),
  }),
  z.object({ type: z.literal('picture'), requestId: z.number().int().nonnegative(), size: ViewSizeSchema, boxes: UiBoxesSchema }),
  z.object({ type: z.literal('hands'), requestId: z.number().int().nonnegative(), ok: z.boolean(), said: capped(40_000) }),
  z.object({ type: z.literal('placement'), requestId: z.number().int().nonnegative(), lines: z.array(capped(MAX_TEXT)).max(40) }),
  z.object({ type: z.literal('reach'), requestId: z.number().int().nonnegative(), facts: z.object({
    things: z.array(z.object({ origin: SpawnOriginSchema, count: count(100_000), parts: count(1_000_000), names: z.array(capped(80)).max(3), on: z.object({ id: capped(MAX_ID), name: capped(200), camera: z.boolean() }).nullable() })).max(12),
    ui: z.array(z.object({ kind: z.enum(['canvas', 'page']), by: capped(80).nullable(), file: capped(500).nullable(), pieces: count(1000), texts: z.array(capped(60)).max(4) })).max(6),
    places: z.array(z.object({ file: capped(500), at: vec3 })).max(300),
  }) }),
  // Saved progress (runtime/save.ts) as JSON text; too big is refused, never cut.
  z.object({ type: z.literal('save'), data: z.string().max(1_100_000).nullable() }),
  // The player's settings (runtime/settings.ts) as JSON text.
  z.object({ type: z.literal('settings'), data: z.string().max(210_000).nullable() }),
  // New event trace entries (shared/event-trace.ts).
  z.object({ type: z.literal('trace'), entries: z.array(TraceEntrySchema).max(TRACE_BATCH + 64), lost: z.number().int().nonnegative() }),
  // Pause and change: answers and reports of the paused game.
  z.object({ type: z.literal('pick'), requestId: z.number().int().nonnegative(), ui: UiHitSchema.nullable(), hits: z.array(PickHitSchema).max(PICK_MAX) }),
  z.object({
    type: z.literal('edit-hovered'),
    at: PointSchema.nullable(),
    hit: z.object({ id: capped(MAX_ID), name: capped(200), kind: capped(40), inScene: z.boolean(), backdrop: z.boolean().optional(), backdropWhy: z.enum(BACKDROP_WHY).optional().catch(undefined) }).nullable(),
    ui: UiHitSchema.nullable(),
  }),
  z.object({ type: z.literal('edit-view'), camera: EditCameraSchema, size: z.object({ width: finite.min(0).max(100_000), height: finite.min(0).max(100_000) }), flat: z.boolean(), free: z.boolean() }),
  z.object({ type: z.literal('poses'), requestId: z.number().int().nonnegative().nullable(), poses: z.array(z.object({ id: capped(MAX_ID), pose: PoseSchema.nullable() })).max(EDIT_POSES_MAX) }),
  z.object({ type: z.literal('game-paused'), paused: z.boolean() }),
  z.object({ type: z.literal('edit-applied'), entityId: capped(MAX_ID), later: z.array(capped(40)).max(64) }),
  z.object({ type: z.literal('snapped-back'), entityId: capped(MAX_ID), entityName: capped(200), behavior: capped(200), source: capped(400).optional(), restarted: z.boolean() }),
  z.object({ type: z.literal('edit-ui-rect'), ui: UiRefSchema, rect: UiRectSchema.nullable() }),
  z.object({ type: z.literal('ui-node-boxes'), requestId: z.number().int().nonnegative(), boxes: z.array(z.object({ node: capped(MAX_ID), rect: UiRectSchema.nullable() })).max(UI_NODE_BOXES_MAX) }),
  // The Tuning panel: game code moved a slider; something keeps changing what a slider sets.
  z.object({ type: z.literal('slider-set'), id: capped(40), value: z.union([z.number(), z.boolean(), capped(60)]) }),
  z.object({ type: z.literal('slider-fought'), id: capped(40), target: capped(800), note: capped(MAX_TEXT) }),
  z.object({ type: z.literal('slider-pressed'), id: capped(40), handlers: z.number().int().min(0), failed: z.array(capped(300)).max(3) }),
  // Where the game's own UI draws (the Tuning panel keeps clear of it).
  z.object({
    type: z.literal('ui-boxes'),
    boxes: UiBoxesSchema,
    size: ViewSizeSchema,
  }),
  // Live numbers: how the game reads a value it was given; behaviors started again.
  z.object({ type: z.literal('live-value-applied'), id: z.string().max(MAX_LIVE_ID), reads: z.enum(['binding', 'live', 'start', 'unread']), behaviors: z.array(capped(80)).max(40) }),
  z.object({ type: z.literal('behaviors-restarted'), names: z.array(capped(80)).max(40), restarted: z.number().int().min(0), failed: z.number().int().min(0) }),
])

/**
 * Cheap look at an envelope before validating it, so floods of console output
 * can be rate limited without parsing every message. Null when it is not one.
 */
export function peekGameMessage(data: unknown): { type: string; fatal: boolean } | null {
  if (!data || typeof data !== 'object' || (data as { channel?: unknown }).channel !== GAME_CHANNEL) return null
  const message = (data as { message?: unknown }).message
  if (!message || typeof message !== 'object') return null
  const type = (message as { type?: unknown }).type
  if (typeof type !== 'string') return null
  return { type, fatal: type === 'error' && (message as { fatal?: unknown }).fatal === true }
}

/** Console output (rate limited on its own budget); everything else is control traffic. */
export function isConsoleMessage(type: string): boolean {
  return type === 'log' || type === 'error'
}

/** A validated `ready` message: behaviors that failed validation are listed separately. */
export type ParsedGameMessage =
  | { type: 'ready'; mode: 'play' | 'inspect'; behaviors: BehaviorInfo[]; invalid: string[] }
  | Exclude<GameMessage, { type: 'ready' }>

/** Unwraps and validates an envelope; null for anything that is not a well-formed game message. */
export function parseGameEnvelope(data: unknown): ParsedGameMessage | null {
  if (!data || typeof data !== 'object' || (data as { channel?: unknown }).channel !== GAME_CHANNEL) return null
  const parsed = MessageSchema.safeParse((data as { message?: unknown }).message)
  if (!parsed.success) return null
  const message = parsed.data
  if (message.type !== 'ready') return message as ParsedGameMessage
  const behaviors: BehaviorInfo[] = []
  const invalid: string[] = []
  const names = new Set<string>()
  for (const raw of message.behaviors) {
    const name = raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string'
      ? String((raw as { name: string }).name).slice(0, 80)
      : '(unnamed)'
    const params = raw && typeof raw === 'object' ? (raw as { params?: unknown }).params : undefined
    if (params && typeof params === 'object' && Object.keys(params).length > MAX_PARAMS) {
      invalid.push(`${name}: more than ${MAX_PARAMS} parameters`)
      continue
    }
    const result = BehaviorInfoSchema.safeParse(raw)
    if (!result.success) {
      const issue = result.error.issues[0]
      invalid.push(`${name}: ${issue ? `${issue.path.join('.') || 'definition'} ${issue.message}` : 'invalid definition'}`)
    } else if (names.has(result.data.name)) {
      invalid.push(`${result.data.name}: defined more than once`)
    } else {
      names.add(result.data.name)
      behaviors.push(result.data)
    }
  }
  return { type: 'ready', mode: message.mode, behaviors, invalid }
}

export type { GameSnapshot, GameStats }

export function envelope(message: HostMessage): { channel: typeof GAME_CHANNEL; message: HostMessage } {
  return { channel: GAME_CHANNEL, message }
}

/**
 * Token bucket: `rate` events per second with bursts up to `burst`.
 * `take()` returns false when the event should be dropped.
 */
export class RateLimiter {
  private tokens: number
  private last: number

  constructor(private readonly rate: number, private readonly burst: number, now = 0) {
    this.tokens = burst
    this.last = now
  }

  take(now: number): boolean {
    const elapsed = Math.max(0, now - this.last) / 1000
    this.last = now
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.rate)
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}
