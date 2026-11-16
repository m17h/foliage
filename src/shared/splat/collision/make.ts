/**
 * From a splat (already edited) and its saved settings to the two collision
 * files: runs the build in the object's frame (through the component's fix,
 * so up is found where the scene shows it), and records the fix used so a
 * later change of the fix only moves the result (`relativeFix`).
 *
 * Frames: the user's settings (painted-away places, blockers, surface
 * regions, "up") are stored in the splat FILE's frame and converted here;
 * the meshes, probes, floor and bounds are stored in the object's frame as it
 * was when built, with that fix in `built.fix`.
 */
import type { SplatCloud } from '../data'
import { buildCollision, type BuildOptions, type CollisionResult, type CollisionSettings } from './build'
import { encodeCollisionBin, transformChunk, SPLAT_COLLISION_FORMAT, type CollisionFile, type CollisionSettingsFile } from './format'
import { invertSimilarity } from '../edit-ops'

type M = ArrayLike<number>

export function applyPoint(m: M, p: readonly number[]): [number, number, number] {
  return [
    m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!,
    m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!,
    m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!,
  ]
}

export function applyDirection(m: M, d: readonly number[]): [number, number, number] {
  const x = m[0]! * d[0]! + m[4]! * d[1]! + m[8]! * d[2]!
  const y = m[1]! * d[0]! + m[5]! * d[1]! + m[9]! * d[2]!
  const z = m[2]! * d[0]! + m[6]! * d[1]! + m[10]! * d[2]!
  const l = Math.hypot(x, y, z) || 1
  return [x / l, y / l, z / l]
}

export function uniformScale(m: M): number {
  return Math.cbrt(Math.abs(
    m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!),
  )) || 1
}

export function multiply(a: M, b: M): number[] {
  const out = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0
    for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!
    out[c * 4 + r] = s
  }
  return out
}

/** Current fix x inverse(built fix): moves what was built into today's object frame. */
export function relativeFix(nowFix: M, builtFix: M | undefined): number[] {
  if (!builtFix) return Array.from({ length: 16 }, (_, i) => nowFix[i] ?? 0)
  return multiply(nowFix, invertSimilarity(builtFix))
}

export function sameMatrix(a: M | undefined, b: M | undefined, eps = 1e-6): boolean {
  if (!a || !b) return !a && !b
  for (let i = 0; i < 16; i++) if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > eps) return false
  return true
}

/** File-frame settings to the build's (object frame) settings. */
export function settingsForBuild(settings: CollisionSettingsFile, fix: M): CollisionSettings {
  const k = uniformScale(fix)
  return {
    detail: settings.detail,
    ignoreAbove: settings.ignoreAbove,
    solidity: settings.solidity,
    holes: settings.holes,
    removed: settings.removed.map((s) => ({ center: applyPoint(fix, s.center), radius: s.radius * k })),
    blockers: settings.blockers.map((b) => ({ center: applyPoint(fix, b.center), size: [b.size[0] * k, b.size[1] * k, b.size[2] * k], turn: b.turn })),
    ...(settings.up ? { up: applyDirection(fix, settings.up) } : {}),
  }
}

export interface MadeCollision {
  json: CollisionFile
  bin: Uint8Array
  result: CollisionResult
}

/** Builds the collision of an (edited) cloud and the files that keep it. */
export function makeCollisionFiles(
  cloud: SplatCloud,
  options: {
    fix: M
    settings: CollisionSettingsFile
    editsKey: string
    binName: string
    onProgress?: BuildOptions['onProgress']
    signal?: BuildOptions['signal']
    /** A collider that came with the splat (its own frame): the walking mesh instead of the one built here. */
    collider?: { positions: Float32Array; indices: Uint32Array } | null
  },
): MadeCollision {
  const fix = Array.from({ length: 16 }, (_, i) => options.fix[i] ?? 0)
  const result = buildCollision(cloud, { frame: fix, settings: settingsForBuild(options.settings, fix), onProgress: options.onProgress, signal: options.signal })
  const shipped = options.collider && options.settings.useCollider !== false ? options.collider : null
  if (shipped) {
    const chunk = transformChunk({ positions: shipped.positions, indices: shipped.indices, min: [0, 0, 0], max: [0, 0, 0] }, fix)
    result.player = [chunk]
    result.stats.triangles = chunk.indices.length / 3
  }
  const json: CollisionFile = {
    format: SPLAT_COLLISION_FORMAT,
    version: 1,
    settings: options.settings,
    floor: result.floor
      ? { up: result.floor.up, height: round(result.floor.height), tilt: round(result.floor.tilt), levels: result.floor.levels, top: round(result.floor.top), confidence: round(result.floor.confidence) }
      : null,
    built: { edits: options.editsKey, fix: fix.map(round6), at: new Date().toISOString(), from: shipped ? 'collider' : 'built' },
    stats: { ...result.stats },
    bounds: { min: result.bounds.min.map(round) as [number, number, number], max: result.bounds.max.map(round) as [number, number, number] },
    mesh: options.binName,
    probes: result.probes ? { origin: result.probes.origin, spacing: result.probes.spacing, counts: result.probes.counts } : null,
  }
  const bin = encodeCollisionBin({ player: result.player, camera: result.camera, probeSH: result.probes?.sh ?? null })
  return { json, bin, result }
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000
}

function round6(v: number): number {
  return Math.round(v * 1e6) / 1e6
}

export { SPLAT_COLLISION_FORMAT }
