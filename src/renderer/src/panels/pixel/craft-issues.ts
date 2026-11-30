/**
 * The core's craft rules (`craftReport`: ids, severities, fixes) worded for
 * the Checks list: a short title per rule, the core's explanation without
 * tool names, the pixels to ring, and the fix as one click where it is safe
 * (the same operations the AI uses). Suggestions that change the look
 * (polishing the shading) open with a before/after instead of applying.
 */
import type { CraftFinding, CraftSeverity } from '@shared/pixel/craft'
import type { PixelDoc } from '@shared/pixel/format'
import type { PixelOp } from '@shared/pixel/ops'
import { wherePhrase } from './issues'

export interface CraftIssue {
  key: string
  id: string
  severity: CraftSeverity
  title: string
  detail: string
  at: [number, number][]
  /** One-click fix; `preview` fixes open the before/after first. */
  fix: { label: string; kind: 'cleanup' | 'deflicker' | 'ops' | 'polish'; ops?: PixelOp[]; allLayers?: boolean } | null
  /** Plain line for the AI hand-off. */
  line: string
  /** The frame it is about, when it is about one ("Show me" goes there). */
  frame?: number
}

const TITLES: Record<string, string> = {
  P2: 'Many colors',
  P4: 'A ramp needs hue shifts',
  P5: 'Ramp steps uneven',
  P6: 'Ramp saturation',
  P7: 'Glaring colors',
  P8: 'Flat shading',
  P9: 'Hard to see on the ground',
  L1: 'Orphan pixels',
  L2: 'Specks inside',
  L3: 'Doubled corners on lines',
  L4: 'Uneven steps on curves',
  L5: 'Banding',
  L6: 'Pillow shading',
  L7: 'Soft outer edge',
  L8: 'Outline',
  L9: 'Dithering',
  L10: 'See-through pixels',
  R3: 'Too busy',
  R4: 'Thin details',
  T5: 'Lit from the wrong side',
  A1: 'Loop',
  A2: 'Flickering pixels',
  A3: 'The body changes size',
  A4: 'A part changes size',
  A5: 'Feet leave the ground',
  A6: 'Even timing',
  A9: 'Crawling dither',
  A10: 'A missing in-between',
  A11: 'A part jumps',
  A12: 'A twitch',
  A13: 'No follow-through',
  A14: 'Nothing is held',
}

/** The core's message without tool names, op hints or coordinate lists (the canvas rings the pixels). */
export function cleanCraftMessage(message: string): string {
  let m = message
  m = m.replace(/\s*Fix: [^.]*\.(?=\s|$)/g, '')
  m = m.replace(/\s*\((?:[^()]*pixel_[^()]*|[^()]*\bop\b[^()]*)\)/g, '')
  m = m.replace(/:\s*pixel_[^.]*\./g, '.')
  m = m.replace(/,? or cleanup\b/g, '')
  m = m.replace(/\s+(?:at|e\.g\.)\s+(?:\(\d+,\d+\)\s*)+/g, ' ')
  m = m.replace(/\(e\.g\.\s*\)/g, '')
  m = m.split(/(?<=\.)\s+/).filter((s) => !/pixel_|\bop\b/.test(s)).join(' ')
  return m.replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ').trim()
}

const count = (m: string) => /^(\d+)/.exec(m)?.[1]

export function craftIssue(f: CraftFinding, doc: PixelDoc, frame: number): CraftIssue {
  const detail = cleanCraftMessage(f.message)
  const where = wherePhrase(doc, f.frame ?? frame, f.pixels?.[0])
  const n = count(f.message)
  let title = TITLES[f.id] ?? f.id
  if (f.id === 'L8') title = /thick/.test(f.message) ? 'Outline too thick' : 'Gaps in the outline'
  if (f.id === 'A1') title = /repeats the first/.test(f.message) ? 'The loop stutters' : 'The loop jumps'
  if (n && ['L1', 'L3', 'L4', 'L10', 'L7'].includes(f.id)) title = `${title} (${n})`
  title += where
  const ramp = /Ramp "([^"]+)"/.exec(f.message)?.[1]
  let fix: CraftIssue['fix'] = null
  if (f.fix === 'auto') {
    if (f.id === 'A2') fix = { label: 'Remove the flicker', kind: 'deflicker' }
    else if (f.id === 'A1') {
      const last = /last frame \((\d+)\)/.exec(f.message)?.[1]
      fix = last !== undefined ? { label: 'Drop the repeated frame', kind: 'ops', ops: [{ op: 'removeFrames', frames: Number(last) }] } : null
    } else if (f.id === 'L8') fix = { label: 'Thin the outline', kind: 'ops', ops: [{ op: 'fixJaggies' }], allLayers: true }
    else fix = { label: 'Fix automatically', kind: 'cleanup', allLayers: true }
  } else if (f.fix === 'suggest') {
    if (ramp && ['P4', 'P5', 'P6'].includes(f.id)) fix = { label: `Tune “${ramp}”`, kind: 'ops', ops: [{ op: 'tuneRamp', name: ramp }] }
    else if (['L2', 'L5', 'L6', 'P8'].includes(f.id)) fix = { label: 'Polish shading…', kind: 'polish' }
    else if (f.id === 'L7') fix = { label: 'Crisp edges', kind: 'ops', ops: [{ op: 'removeAntiAliasing' }], allLayers: true }
    else if (f.id === 'P9') fix = { label: 'Add an outline', kind: 'ops', ops: [{ op: 'outline', color: 'auto' }], allLayers: false }
  }
  return { key: `${f.id}:${f.message}`, id: f.id, severity: f.severity, title, detail, at: f.pixels ?? [], fix, line: `${title}: ${detail}`, ...(f.frame !== undefined ? { frame: f.frame } : {}) }
}

/** Errors first, then warnings, then tips. */
export function sortCraft(issues: readonly CraftIssue[]): CraftIssue[] {
  const rank: Record<CraftSeverity, number> = { error: 0, warn: 1, info: 2 }
  return [...issues].sort((a, b) => rank[a.severity] - rank[b.severity])
}
