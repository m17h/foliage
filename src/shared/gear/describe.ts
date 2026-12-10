/**
 * Gear in words, for Claude (view_character facts and pictures): where each
 * of the project's slots shows on a character, and what a dressing did.
 */
import type { RigDoc } from '../rig/format'
import { mountFor, type Dressed } from './wear'

export interface SlotInfo {
  id: string
  name: string
  /** The inventory slot's `shows` ('' : not shown on characters). */
  hint: string
}

function placeText(m: { on: string[]; at?: [number, number]; behind?: boolean; of?: string; hides?: string[]; views?: object; fits?: object }): string {
  return [
    `rides on ${m.on.join(' + ') || 'nothing'}`,
    m.at ? `grip at [${m.at.join(', ')}]` : '',
    m.behind ? `behind ${m.of ?? 'it'}` : m.of ? `in front of ${m.of}` : '',
    m.hides?.length ? `hides ${m.hides.join(', ')}` : '',
    m.views && Object.keys(m.views).length ? `own place in ${Object.keys(m.views).join(', ')}` : '',
    m.fits && Object.keys(m.fits).length ? `fits for ${Object.keys(m.fits).join(', ')}` : '',
  ].filter(Boolean).join(', ')
}

/** Lines about where the project's slots (and the character's own) show on this character; [] when there are none. */
export function describeGear(rig: Pick<RigDoc, 'parts' | 'gear'>, slots: readonly SlotInfo[]): string[] {
  const ids = new Set([...slots.map((s) => s.id), ...Object.keys(rig.gear ?? {})])
  if (!ids.size) return []
  const lines: string[] = []
  for (const id of ids) {
    const slot = slots.find((s) => s.id === id)
    const label = slot && slot.name !== id ? `${id} ("${slot.name}")` : id
    if (slot && !slot.hint) {
      lines.push(`- ${label}: not shown on characters (the inventory slot has no "shows")`)
      continue
    }
    const own = rig.gear?.[id]
    if (own?.show === false) {
      lines.push(`- ${label}: not shown on this character (gear.${id}.show false)`)
      continue
    }
    const found = mountFor(rig, id, slot?.hint ?? id)
    if (!found) lines.push(`- ${label}: shows on "${slot?.hint ?? id}", but no part fits: set gear.${id}.on`)
    else lines.push(`- ${label}: ${found.guessed ? `guessed from "${slot?.hint}": ` : ''}${placeText(found.mount)}`)
  }
  return ['Gear slots (engine_reference "gear"):', ...lines]
}

/** What a dressing did, for a picture's caption: each slot's item, where it went and what is wrong. */
export function describeDressing(dressed: Dressed, worn: Record<string, string>): string[] {
  return Object.entries(worn).map(([slot, item]) => {
    const r = dressed.report[slot]
    if (!r) return `${slot}=${item}`
    const problems = [r.problem, r.missing.length ? `no drawing for ${r.missing.join(', ')} (its first drawing is used)` : ''].filter(Boolean)
    return `${slot}=${item}${r.parts.length ? ` on ${r.mount?.on.join(' + ')}${r.guessed ? ' (guessed)' : ''}` : ''}${problems.length ? `: ${problems.join('; ')}` : ''}`
  })
}
