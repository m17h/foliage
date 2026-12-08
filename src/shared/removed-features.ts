/**
 * Gaussian splats were removed from Foliage on 2026-12-08. Projects made
 * before can still hold them: a `splat` component on objects in scenes and
 * reusable objects, and sliders that drove one. They open, show and play as
 * if the splat had never been there: this step leaves those parts out when a
 * file is read (validateScene, validateObject, validateSliders), says so once
 * on the console, and the next normal save writes the file without them.
 *
 * Splat files themselves (.ply, .spz, .splat, .ksplat, .sog...) and their
 * collision and edit files stay in the project untouched, as ordinary files.
 */

const REMOVED_COMPONENT = 'splat'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)

/** Messages already written, so a file read again and again says it once. */
const said = new Set<string>()
function sayOnce(message: string): void {
  if (said.has(message)) return
  said.add(message)
  console.warn(message)
}

function quoteList(names: string[]): string {
  const quoted = names.slice(0, 8).map((n) => `"${n}"`)
  const more = names.length - quoted.length
  if (more > 0) return `${quoted.join(', ')} and ${more} more`
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}` : quoted[0]!
}

/**
 * A scene or reusable object (`{ entities: [...] }`, as read from its file)
 * without the `splat` component on any of its objects. The same value when
 * there is none; otherwise a copy, and one console line naming the objects.
 */
export function withoutRemovedComponents<T>(doc: T): T {
  if (!isObject(doc) || !Array.isArray(doc.entities)) return doc
  const names: string[] = []
  const entities = doc.entities.map((entity: unknown) => {
    if (!isObject(entity) || !isObject(entity.components) || !Object.hasOwn(entity.components, REMOVED_COMPONENT)) return entity
    const components = { ...entity.components }
    delete components[REMOVED_COMPONENT]
    names.push(typeof entity.name === 'string' && entity.name ? entity.name : String(entity.id ?? 'an object'))
    return { ...entity, components }
  })
  if (!names.length) return doc
  sayOnce(`Gaussian splats were removed from Foliage; the ${names.length > 1 ? 'splats' : 'splat'} on ${quoteList(names)} ${names.length > 1 ? 'were' : 'was'} left out.`)
  return { ...doc, entities } as T
}

/** A slider target that drove a splat: `all:splat`, or a field under `splat.`. */
function drivesSplat(target: unknown): boolean {
  if (!isObject(target)) return false
  const field = typeof target.field === 'string' ? target.field : ''
  return target.on === `all:${REMOVED_COMPONENT}` || field === REMOVED_COMPONENT || field.startsWith(`${REMOVED_COMPONENT}.`)
}

/**
 * A sliders file (`{ sliders: [{ targets: [...] }] }`) without targets that
 * drove a splat (the slider itself stays, with its other targets). The same
 * value when there is none; otherwise a copy, and one console line.
 */
export function slidersWithoutRemovedTargets<T>(doc: T): T {
  if (!isObject(doc) || !Array.isArray(doc.sliders)) return doc
  const names: string[] = []
  const sliders = doc.sliders.map((slider: unknown) => {
    if (!isObject(slider) || !Array.isArray(slider.targets) || !slider.targets.some(drivesSplat)) return slider
    names.push(typeof slider.label === 'string' && slider.label ? slider.label : String(slider.id ?? 'a slider'))
    return { ...slider, targets: slider.targets.filter((t: unknown) => !drivesSplat(t)) }
  })
  if (!names.length) return doc
  sayOnce(`Gaussian splats were removed from Foliage; the ${names.length > 1 ? 'sliders' : 'slider'} ${quoteList(names)} no longer ${names.length > 1 ? 'drive' : 'drives'} a splat.`)
  return { ...doc, sliders } as T
}

/** For tests: forget which messages were written. */
export function resetRemovedFeatureNotices(): void {
  said.clear()
}
