/**
 * `<name>.cameras.json` next to a splat trained from photos: where each photo
 * was taken, in the splat FILE's frame (apply the splat component's fix and
 * the object's transform to get world positions). A captured place is meant
 * to be seen from where its photos were taken: the editor's first view of it
 * and `view_splat` use these, and they tell the level tools where people stood.
 */
import { FORMAT_PREFIX } from '../naming'

export const SPLAT_CAMERAS_FORMAT = `${FORMAT_PREFIX}splat-cameras`

export interface SplatCameraPose {
  name: string
  position: [number, number, number]
  forward: [number, number, number]
  up: [number, number, number]
}

export interface SplatCamerasFile {
  format: typeof SPLAT_CAMERAS_FORMAT
  version: 1
  /** "file": positions are in the splat file's own frame. */
  frame: 'file'
  cameras: SplatCameraPose[]
}

export function splatCamerasPath(splatFile: string): string {
  return splatFile.replace(/\.[^./]+$/, '.cameras.json')
}

export function serializeSplatCameras(cameras: SplatCameraPose[]): string {
  const r = (v: number) => Math.round(v * 10000) / 10000
  const file: SplatCamerasFile = {
    format: SPLAT_CAMERAS_FORMAT,
    version: 1,
    frame: 'file',
    cameras: cameras.map((c) => ({ name: c.name, position: c.position.map(r) as SplatCameraPose['position'], forward: c.forward.map(r) as SplatCameraPose['forward'], up: c.up.map(r) as SplatCameraPose['up'] })),
  }
  return `${JSON.stringify(file, null, 1)}\n`
}

export function parseSplatCameras(text: string): SplatCameraPose[] | null {
  try {
    const json = JSON.parse(text) as Partial<SplatCamerasFile>
    if (json.format !== SPLAT_CAMERAS_FORMAT || !Array.isArray(json.cameras)) return null
    return json.cameras.filter((c) => Array.isArray(c?.position) && Array.isArray(c?.forward))
  } catch {
    return null
  }
}

/** `n` poses spread evenly through the list (photos are usually in walking order). */
export function spreadPoses(cameras: SplatCameraPose[], n: number): SplatCameraPose[] {
  if (cameras.length <= n) return cameras
  return Array.from({ length: n }, (_, i) => cameras[Math.floor(((i + 0.5) / n) * cameras.length)]!)
}

export interface CapturedPruneStats {
  before: number
  kept: number
  /** Far beyond where the photos looked (the sky shell, distant floaters). */
  far: number
  /** In front of a lens (closer than people stand to things). */
  nearLens: number
  /** Seen by fewer than three photos. */
  fewViews: number
  /** Long thin needles. */
  needles: number
  faint: number
  /** Share of needles and of splats seen by fewer than three photos, before pruning (capture quality). */
  needleShare: number
  fewViewShare: number
}

/**
 * Cleans a splat trained from photos with what is known about them: where
 * each photo was taken and which way it looked. A splat stays when it is
 * inside the region the photos looked at (not the sky shell beyond it), not
 * right in front of a lens, seen by at least three photos, visible, and not
 * a needle. Positions are in the splat file's frame (as the cameras are).
 */
export function pruneCaptured(cloud: import('./data').SplatCloud, cameras: SplatCameraPose[], options: { halfAngle?: number; minViews?: number } = {}): { keep: number[]; stats: CapturedPruneStats } {
  const n = cameras.length
  const cx = cameras.reduce((a, c) => a + c.position[0], 0) / n, cy = cameras.reduce((a, c) => a + c.position[1], 0) / n, cz = cameras.reduce((a, c) => a + c.position[2], 0) / n
  // How far apart the photos were taken: the scale of everything below.
  const spread = Math.max(1e-6, [...cameras].map((c) => Math.hypot(c.position[0] - cx, c.position[1] - cy, c.position[2] - cz)).sort((a, b) => a - b)[Math.floor(n * 0.9)] ?? 1)
  const farLimit = spread * 3.5
  const nearLimit = spread * 0.1
  const cosHalf = Math.cos(((options.halfAngle ?? 40) * Math.PI) / 180)
  const minViews = options.minViews ?? 3
  const stats: CapturedPruneStats = { before: cloud.count, kept: 0, far: 0, nearLens: 0, fewViews: 0, needles: 0, faint: 0, needleShare: 0, fewViewShare: 0 }
  const keep: number[] = []
  let needlesAll = 0, fewAll = 0
  for (let i = 0; i < cloud.count; i++) {
    const x = cloud.positions[i * 3]!, y = cloud.positions[i * 3 + 1]!, z = cloud.positions[i * 3 + 2]!
    const s = [cloud.scales[i * 3]!, cloud.scales[i * 3 + 1]!, cloud.scales[i * 3 + 2]!].sort((a, b) => b - a)
    const needle = s[0]! > 10 * Math.max(s[1]!, 1e-9) && s[0]! > spread * 0.02
    let views = 0, nearest = Infinity
    for (const c of cameras) {
      const dx = x - c.position[0], dy = y - c.position[1], dz = z - c.position[2]
      const d = Math.hypot(dx, dy, dz)
      if (d < nearest) nearest = d
      if (d > 1e-9 && (dx * c.forward[0] + dy * c.forward[1] + dz * c.forward[2]) / d >= cosHalf) views++
    }
    if (needle) needlesAll++
    if (views < minViews) fewAll++
    if (Math.hypot(x - cx, y - cy, z - cz) > farLimit) { stats.far++; continue }
    if (nearest < nearLimit) { stats.nearLens++; continue }
    if (views < minViews) { stats.fewViews++; continue }
    if (cloud.opacities[i]! < 0.03) { stats.faint++; continue }
    if (needle) { stats.needles++; continue }
    keep.push(i)
  }
  stats.kept = keep.length
  stats.needleShare = Math.round((needlesAll / Math.max(1, cloud.count)) * 1000) / 1000
  stats.fewViewShare = Math.round((fewAll / Math.max(1, cloud.count)) * 1000) / 1000
  return { keep, stats }
}

/** A capture is poor when many of its splats are needles or seen by too few photos. */
export function captureIsPoor(stats: CapturedPruneStats): boolean {
  return stats.needleShare > 0.15 || stats.fewViewShare > 0.4 || stats.kept < stats.before * 0.3
}
