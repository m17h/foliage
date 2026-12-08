/**
 * `game.look`: the game's screen filters (shared/filters/format.ts) for game
 * code, and the registry that feeds the renderer (render/world/filters.ts).
 *
 * Filters come from the project's `filters/*.filter.json` files (read at
 * boot; in the editor sent by the editor as they change) and from game code
 * (`game.look.addFilter`). Both draw in `order`; game code's replace a file's
 * of the same id for the run. Sliders change them live (filter:<id> targets).
 */
import { fitUniformValue, FILTER_ID_PATTERN, filterIdOfPath, parseFilter, validateFilter, type FilterDoc, type FilterUniform } from '@shared/filters/format'
import type { ScreenFilters } from './render/world/filters'

/** A uniform as game code gives it: a full declaration, or just its value (number, true/false, "#rrggbb"). */
export type FilterUniformInput = number | boolean | string | { type?: FilterUniform['type']; value: number | boolean | string; min?: number; max?: number; step?: number; label?: string }

export interface FilterOptions {
  /** GLSL defining `vec4 effect(vec2 uv)` (engine_reference "filters"). */
  fragment: string
  uniforms?: Record<string, FilterUniformInput>
  /** Drawing order (lower first; default 0). */
  order?: number
  enabled?: boolean
  label?: string
}

/** One screen filter, live. */
export interface ScreenFilter {
  readonly id: string
  enabled: boolean
  /** A uniform's value now. */
  get(name: string): number | boolean | string | undefined
  /** Changes a uniform (numbers are kept inside its min/max). */
  set(name: string, value: number | boolean | string): void
  /** Takes it away (a file's filter: for this run). */
  remove(): void
}

/** `game.look`. */
export interface LookControl {
  /**
   * Adds (or replaces) a screen filter drawn over the whole picture after the
   * built-in look: `game.look.addFilter('wobble', { fragment, uniforms: { amount: 0.5 } })`.
   * It goes when the calling behavior's entity is destroyed (from game.ts: for the run).
   */
  addFilter(id: string, options: FilterOptions): ScreenFilter
  /** A filter (the project's files and game code's), or null. */
  filter(id: string): ScreenFilter | null
  /** Every filter in drawing order. */
  filters(): { id: string; label: string; enabled: boolean; order: number; fromCode: boolean }[]
  removeFilter(id: string): void
}

export interface FilterRegistryHost {
  renderer(): ScreenFilters | null
  warn(message: string): void
  own(dispose: () => void): void
  /** Something changed on screen. */
  changed(): void
  url(path: string): string
}

function uniformsOf(input: Record<string, FilterUniformInput> | undefined): Record<string, FilterUniform> {
  const out: Record<string, FilterUniform> = {}
  for (const [name, raw] of Object.entries(input ?? {})) {
    if (raw && typeof raw === 'object') {
      const type = raw.type ?? (typeof raw.value === 'boolean' ? 'switch' : typeof raw.value === 'string' ? 'color' : 'number')
      out[name] = { ...raw, type }
    } else out[name] = { type: typeof raw === 'boolean' ? 'switch' : typeof raw === 'string' ? 'color' : 'number', value: raw }
  }
  return out
}

export class FilterRegistry implements LookControl {
  private files = new Map<string, FilterDoc>()
  private readonly code = new Map<string, FilterDoc>()
  /** Which addFilter call a code filter came from (a later call with the same id takes it over). */
  private readonly tokens = new Map<string, object>()

  constructor(private readonly host: FilterRegistryHost) {}

  /** The project's filter files (paths), read at boot. */
  async loadFiles(paths: readonly string[]): Promise<void> {
    const docs = await Promise.all(paths.map(async (path) => {
      const id = filterIdOfPath(path)
      if (!id) return null
      try {
        const response = await fetch(this.host.url(path))
        if (!response.ok) return null
        const parsed = parseFilter(await response.text())
        if (!parsed.ok) {
          this.host.warn(`${path} is not a valid screen filter, so it is not drawn:\n${parsed.error}`)
          return null
        }
        return { id, doc: parsed.doc }
      } catch {
        return null
      }
    }))
    this.files = new Map(docs.filter((d): d is { id: string; doc: FilterDoc } => !!d).map((d) => [d.id, d.doc]))
    this.push()
  }

  /** The editor's filter files (Play in the editor: sent at start and whenever one changes). */
  fromHost(value: unknown): void {
    if (!Array.isArray(value)) return
    const next = new Map<string, FilterDoc>()
    for (const item of value.slice(0, 64)) {
      const id = (item as { id?: unknown })?.id
      if (typeof id !== 'string' || !FILTER_ID_PATTERN.test(id)) continue
      const checked = validateFilter((item as { doc?: unknown }).doc)
      if (checked.ok) next.set(id, checked.doc)
    }
    this.files = next
    this.push()
  }

  private merged(): { id: string; doc: FilterDoc }[] {
    const all = new Map(this.files)
    for (const [id, doc] of this.code) all.set(id, doc)
    return [...all].map(([id, doc]) => ({ id, doc }))
  }

  private push(): void {
    this.host.renderer()?.set(this.merged())
    this.host.changed()
  }

  /** A filter's settings now (sliders read them). */
  doc(id: string): FilterDoc | null {
    return this.code.get(id) ?? this.files.get(id) ?? null
  }

  private update(id: string, change: (doc: FilterDoc) => FilterDoc): FilterDoc | null {
    const fromCode = this.code.has(id)
    const doc = this.doc(id)
    if (!doc) return null
    const next = change(doc)
    if (fromCode) this.code.set(id, next)
    else this.files.set(id, next)
    return next
  }

  setEnabled(id: string, enabled: boolean): boolean {
    if (!this.update(id, (d) => (d.enabled === enabled ? d : { ...d, enabled }))) return false
    this.host.renderer()?.setEnabled(id, enabled)
    this.host.changed()
    return true
  }

  setUniform(id: string, name: string, value: unknown): boolean {
    const u = this.doc(id)?.uniforms[name]
    if (!u) return false
    const fitted = fitUniformValue(u, value)
    if (fitted === null) return false
    this.update(id, (d) => ({ ...d, uniforms: { ...d.uniforms, [name]: { ...u, value: fitted } } }))
    this.host.renderer()?.setUniform(id, name, fitted)
    this.host.changed()
    return true
  }

  // --- game.look ----------------------------------------------------------------------------

  addFilter(id: string, options: FilterOptions): ScreenFilter {
    if (typeof id !== 'string' || !FILTER_ID_PATTERN.test(id)) throw new TypeError(`game.look.addFilter(id, ...): the id is lowercase letters, digits and dashes, starting with a letter (got ${JSON.stringify(id)}).`)
    if (!options || typeof options.fragment !== 'string') throw new TypeError('game.look.addFilter(id, { fragment }): fragment is GLSL defining vec4 effect(vec2 uv) (see engine_reference "filters").')
    const checked = validateFilter({ fragment: options.fragment, uniforms: uniformsOf(options.uniforms), order: options.order ?? 0, enabled: options.enabled ?? true, ...(options.label ? { label: options.label } : {}) })
    if (!checked.ok) throw new TypeError(`game.look.addFilter("${id}"): ${checked.error}`)
    this.code.set(id, checked.doc)
    const token = {}
    this.tokens.set(id, token)
    this.push()
    this.host.own(() => {
      if (this.tokens.get(id) !== token) return
      this.tokens.delete(id)
      if (this.code.delete(id)) this.push()
    })
    return this.handle(id)
  }

  filter(id: string): ScreenFilter | null {
    return this.doc(id) ? this.handle(id) : null
  }

  filters(): { id: string; label: string; enabled: boolean; order: number; fromCode: boolean }[] {
    return this.merged()
      .sort((a, b) => a.doc.order - b.doc.order || (a.id < b.id ? -1 : 1))
      .map(({ id, doc }) => ({ id, label: doc.label ?? id, enabled: doc.enabled, order: doc.order, fromCode: this.code.has(id) }))
  }

  removeFilter(id: string): void {
    const had = this.code.delete(id) || this.files.delete(id)
    if (had) this.push()
  }

  private handle(id: string): ScreenFilter {
    const registry = this
    return {
      id,
      get enabled() {
        return registry.doc(id)?.enabled ?? false
      },
      set enabled(on: boolean) {
        registry.setEnabled(id, !!on)
      },
      get(name) {
        return registry.doc(id)?.uniforms[name]?.value
      },
      set(name, value) {
        const u = registry.doc(id)?.uniforms[name]
        if (!u) throw new Error(`Filter "${id}" has no uniform "${name}". Uniforms: ${Object.keys(registry.doc(id)?.uniforms ?? {}).join(', ') || 'none'}.`)
        if (!registry.setUniform(id, name, value)) throw new TypeError(`Filter "${id}": ${JSON.stringify(value)} is not a value for the ${u.type} uniform "${name}".`)
      },
      remove() {
        registry.removeFilter(id)
      },
    }
  }
}
