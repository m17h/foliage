/**
 * Requests the character editor hands to the coding agent. They go into the
 * agent's composer for the user to read, adjust and send, so they are
 * written for both: plain words, naming the character file, the parts, the
 * animation and frames exactly (frames count from 0, as the agent's
 * character tools do).
 */
import type { MotionCheck } from '@shared/rig/checks'
import type { RigDoc } from '@shared/rig/format'

export interface CharacterRef {
  path: string
  doc: Pick<RigDoc, 'name' | 'parts' | 'animations'>
}

/** What the user has selected on the screen. */
export interface CharacterFocus {
  parts: readonly string[]
  /** Shown animation (null in the rest pose). */
  animation: string | null
  /** Selected frames (first, last), or the shown frame. */
  frames: readonly [number, number] | null
  /** Facing shown, for characters with facings. */
  facing?: string | null
}

export function characterName(ref: CharacterRef): string {
  const stem = ref.path.slice(ref.path.lastIndexOf('/') + 1).replace(/\.rig\.json$/i, '')
  return ref.doc.name?.trim() || stem
}

function who(ref: CharacterRef): string {
  return `the layered character "${characterName(ref)}" (${ref.path})`
}

const list = (names: readonly string[]) => names.map((n) => `"${n}"`).join(', ')

function frameText([a, b]: readonly [number, number]): string {
  return a === b ? `frame ${a}` : `frames ${a} to ${b}`
}

/** One line saying what is selected, or '' when nothing is. */
export function focusLine(focus: CharacterFocus): string {
  const bits: string[] = []
  if (focus.parts.length) bits.push(`${focus.parts.length === 1 ? 'part' : 'parts'} ${list(focus.parts)}`)
  if (focus.animation) bits.push(`animation "${focus.animation}"${focus.frames ? ` (${frameText(focus.frames)})` : ''}`)
  else bits.push('the rest pose')
  if (focus.facing) bits.push(`facing ${focus.facing}`)
  return bits.length ? `Selected: ${bits.join(', ')}.` : ''
}

const LOOK = 'Look at the result with view_character before you finish and fix anything that reads badly at game size.'

/** "Ask AI" with the selection: the request names exactly what is selected and leaves the wish to the user. */
export function selectionRequest(ref: CharacterRef, focus: CharacterFocus): string {
  return [`In ${who(ref)}:`, focusLine(focus), 'What I want: '].filter(Boolean).join('\n')
}

/** Animate a new action (attack, jump...) for the character. */
export function animateRequest(ref: CharacterRef, action = 'attack'): string {
  const names = ref.doc.parts.map((p) => p.name)
  const lines = [
    `Animate an "${action}" for ${who(ref)} with edit_character, using its parts (${names.slice(0, 24).join(', ')}${names.length > 24 ? ', ...' : ''}).`,
    action === 'attack'
      ? 'Make it read: a held wind-up (anticipation), a fast strike with a smear on the swinging part, a held impact and a recovery, with uneven timing (holds) and a "hit" event on the strike frame.'
      : 'Key the strongest poses first, hold them longer than the in-betweens, and add events for moments the game should react to.',
    LOOK,
  ]
  return lines.join('\n')
}

/** Make an existing animation feel heavier. */
export function heavierRequest(ref: CharacterRef, animation: string): string {
  return [
    `Make the "${animation}" animation of ${who(ref)} feel heavier:`,
    '- the body sinks lower on the contact and down frames, and those poses hold a little longer;',
    '- slower, smaller arm swings and a bit of squash when weight lands;',
    '- keep its length and looping, and keep planted feet from sliding.',
    LOOK,
  ].join('\n')
}

/** Fix what the motion checks found. */
export function fixChecksRequest(ref: CharacterRef, checks: readonly Pick<MotionCheck, 'animation' | 'text'>[]): string {
  if (!checks.length) return `Check the animations of ${who(ref)} with describe_character and view_character and fix anything that reads badly.`
  return [
    `Fix what the motion checks found in ${who(ref)}:`,
    ...checks.slice(0, 12).map((c) => `- ${c.text}`),
    'Change only what is needed for each, keeping the character of each animation.',
    LOOK,
  ].join('\n')
}

/** Add a variant (another look) to a part, or a hat part when there is none. */
export function variantRequest(ref: CharacterRef, part: string | null, what = 'hat'): string {
  const target = part ?? ref.doc.parts.find((p) => p.name.toLowerCase().includes(what))?.name ?? null
  if (target) {
    return [
      `Add a new ${what} variant to the "${target}" part of ${who(ref)}: draw it as a PNG next to its other part images, sized and pivoted so it sits where the current one does, and add it to the part's variants.`,
      'Show it with view_character (equip) so I can compare.',
      `What the ${what} looks like: `,
    ].join('\n')
  }
  const head = ref.doc.parts.find((p) => /head/i.test(p.name))?.name ?? ref.doc.parts[0]?.name ?? 'the body'
  return [
    `Add a "${what}" part to ${who(ref)}, hanging from "${head}", with its look as a variant (so the game can take it off or swap it), drawn as a PNG next to the other part images.`,
    'Show it with view_character so I can check it sits right in every animation.',
    `What the ${what} looks like: `,
  ].join('\n')
}

/** A second character that reuses this one's animations. */
export function reuseRequest(ref: CharacterRef): string {
  const names = Object.keys(ref.doc.animations).filter((n) => !n.startsWith('_'))
  return [
    `Make a second layered character that reuses the animations of ${who(ref)}${names.length ? ` (${names.slice(0, 12).join(', ')})` : ''}.`,
    'Give its parts the same names so the animations fit, draw its part images, create it with create_character, then link the animations with copy_animations (link: true, with offsetScale if its proportions differ).',
    'Check its walk and its attack with view_character.',
    'The new character: ',
  ].join('\n')
}

/** Redraw the areas an automatic split invented. */
export function redrawFilledRequest(ref: CharacterRef, parts: readonly { name: string; pixels: number }[]): string {
  return [
    `The automatic split of ${who(ref)} invented pixels for hidden areas in ${parts.map((p) => `"${p.name}" (${p.pixels} px)`).join(', ')}.`,
    'Redraw those areas so they match the rest of each part (same palette and shading), then remove the part\'s "filled" list.',
    'Turn the parts the way the animations do with view_character to check that no seams or holes show.',
  ].join('\n')
}

/** A character file that cannot be read. */
export function fixFileRequest(path: string, error: string): string {
  return `The layered character file ${path} cannot be read: ${error}\nFix the file so it is a valid layered character again, keeping its parts and animations.`
}
