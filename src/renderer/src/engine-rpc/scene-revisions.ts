import type { Entity } from '@shared/scene'

/** Scene edits are immutable. Retain only identity stamps and short ids from
 * complete listings. Never hold old scene documents or return a partial delta. */
export function sceneRevisions() {
  const stamps = new WeakMap<Entity, number>()
  let next = 0
  let scope: object | null = null
  let scene: string | null = null
  const saved = new Map<string, Map<string, number>>()
  return (project: object | null, path: string | null, entities: Entity[], limit: number, since?: string) => {
    if (scope !== project || scene !== path) {
      saved.clear()
      scope = project
      scene = path
    }
    if (!project || !path || entities.length > limit || entities.some(e => e.id.length > 200)) {
      return { rows: entities.slice(0, limit), info: since ? { refreshed: true } : {} }
    }
    const previous = since ? saved.get(since) : undefined
    const current = new Map<string, number>()
    const rows = entities.filter(entity => {
      let stamp = stamps.get(entity)
      if (!stamp) { stamp = ++next; stamps.set(entity, stamp) }
      current.set(entity.id, stamp)
      return stamp !== previous?.get(entity.id)
    })
    const revision = crypto.randomUUID()
    saved.set(revision, current)
    if (saved.size > 12) saved.delete(saved.keys().next().value!)
    if (!previous) return { rows, info: { revision, ...(since && { refreshed: true }) } }
    return { rows, info: { revision, since, removed: [...previous.keys()].filter(key => !current.has(key)) } }
  }
}
