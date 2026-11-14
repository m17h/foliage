/** What changed between two versions of a character, for highlighting someone else's edit. Pure. */
import type { RigDoc } from '@shared/rig/format'

export interface DocChanges {
  parts: string[]
  animations: string[]
  /** Size, outline, facings and other settings. */
  settings: boolean
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function diffDocs(before: RigDoc | null, after: RigDoc): DocChanges {
  if (!before) return { parts: after.parts.map((p) => p.name), animations: Object.keys(after.animations), settings: true }
  const oldParts = new Map(before.parts.map((p) => [p.name, p]))
  const parts = after.parts.filter((p) => !same(oldParts.get(p.name), p)).map((p) => p.name)
  const names = new Set([...Object.keys(before.animations), ...Object.keys(after.animations)])
  const animations = [...names].filter((n) => !same(before.animations[n], after.animations[n]) && after.animations[n])
  const keys = ['name', 'size', 'origin', 'pixelsPerUnit', 'style', 'outline', 'normals', 'use', 'views', 'defaultView'] as const
  return { parts, animations, settings: keys.some((k) => !same(before[k], after[k])) }
}

/** A short plain summary of changes ("walk and 3 parts"). */
export function changeSummary(c: DocChanges): string {
  const bits: string[] = []
  const base = [...new Set(c.animations.map((a) => a.split('@')[0]!))]
  if (base.length) bits.push(base.length <= 2 ? base.join(' and ') : `${base.length} animations`)
  if (c.parts.length) bits.push(c.parts.length <= 2 ? c.parts.join(' and ') : `${c.parts.length} parts`)
  if (c.settings) bits.push('settings')
  return bits.join(', ') || 'the character'
}
