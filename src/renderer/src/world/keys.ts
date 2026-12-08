/** Component keys world building keeps on entities that are not edited as sections (the inspector leaves them out). */
export const WORLD_COMPONENT_KEYS: ReadonlySet<string> = new Set(['copyOf', 'locked', 'backdrop', 'paintedGroup', 'paintedSources', 'objectAbout', '__placeholderPart'])

/**
 * Objects as the user counts them: a copy of a reusable object is one
 * object, not its root and every part (part ids are "<copy id>/<part path>").
 */
export function countObjects(entities: readonly { id: string }[]): number {
  let n = 0
  for (const e of entities) if (!e.id.includes('/')) n++
  return n
}
