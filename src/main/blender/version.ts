/** Blender version text: parsing, comparing and choosing between installations. Pure. */
import { BLENDER_MIN_VERSION } from '../../shared/blender'

export interface ParsedVersion {
  /** "4.5.3 LTS", "5.0.0 Alpha". */
  label: string
  parts: [number, number, number]
  /** Alpha, beta and release-candidate builds lose to releases. */
  stable: boolean
}

/**
 * Reads the first line Blender prints for `--version`: "Blender 4.5.3 LTS",
 * "Blender 4.2.0", "Blender 5.0.0 Alpha", "Blender 3.6.5" (older builds may
 * print "Blender 2.93.1 (sub 0)"). Null when it is not Blender's output.
 */
export function parseBlenderVersion(output: string): ParsedVersion | null {
  const match = /^\s*Blender\s+(\d+)\.(\d+)(?:\.(\d+))?([^\r\n]*)/m.exec(output)
  if (!match) return null
  const parts: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)]
  const rest = (match[4] ?? '').replace(/\(sub \d+\)/i, '').replace(/\(hash [^)]*\)/i, '').trim()
  const tag = /\b(LTS|Alpha|Beta|RC\d*|Release Candidate)\b/i.exec(rest)?.[1] ?? ''
  const label = `${parts.join('.')}${tag ? ` ${tag}` : ''}`
  return { label, parts, stable: !/alpha|beta|rc|candidate/i.test(tag) }
}

export function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

export function isSupportedVersion(parts: readonly number[]): boolean {
  return compareVersions(parts, BLENDER_MIN_VERSION) >= 0
}

/**
 * The installation to use: the newest supported release; an alpha or beta
 * only when no release is installed. Ties keep the earlier (better-sourced) one.
 */
export function pickBest<T extends { parts: [number, number, number]; stable: boolean }>(found: readonly T[]): T | null {
  let best: T | null = null
  for (const item of found) {
    if (!isSupportedVersion(item.parts)) continue
    if (!best) { best = item; continue }
    if (item.stable !== best.stable) { if (item.stable) best = item; continue }
    if (compareVersions(item.parts, best.parts) > 0) best = item
  }
  return best
}
