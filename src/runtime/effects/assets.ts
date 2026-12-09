/**
 * Effect documents by name: `builtin:<id>` (ready at once) or a project
 * `*.effect.json` (fetched, validated, cached, reloaded when the file
 * changes). A file with a mistake reports what is wrong and where once, and
 * the effect shows nothing until it is fixed.
 */
import { isBuiltinEffect, parseEffect, BUILTIN_EFFECT_PREFIX, type EffectDoc } from '@shared/effects/format'
import { builtinEffect, BUILTIN_EFFECT_IDS } from '@shared/effects/library'
import { EffectPictures } from './pictures'

export interface EffectAssetsOptions {
  url(path: string): string
  /** Reads a file's text (tests, the editor's own file access); default fetch(url). */
  read?(path: string): Promise<string | null>
  warn?(message: string): void
  onChange?(path: string): void
  /** Shares a picture store (the editor's thumbnails and viewport); default one of its own. */
  pictures?: EffectPictures
}

type Listener = (doc: EffectDoc | null) => void

export class EffectAssets {
  private readonly docs = new Map<string, EffectDoc | null>()
  private readonly loading = new Map<string, Promise<EffectDoc | null>>()
  private readonly listeners = new Map<string, Set<Listener>>()
  /** The text each file was read from (or put with): a reload of the same text changes nothing. */
  private readonly texts = new Map<string, string>()
  /** Texts `put` while a slider moved, whose saves may still land. */
  private readonly expected = new Map<string, string[]>()

  /** The project's own particle pictures and palettes the effects use (`render.picture`, `pixel.palette`). */
  readonly pictures: EffectPictures

  constructor(private readonly options: EffectAssetsOptions) {
    this.pictures = options.pictures ?? new EffectPictures({ url: options.url, warn: options.warn })
    if (!options.pictures) this.pictures.subscribe(() => options.onChange?.(''))
  }

  /** Already available (built-ins always), or undefined while loading / not asked for. */
  get(ref: string): EffectDoc | null | undefined {
    if (isBuiltinEffect(ref)) return builtinEffect(ref.slice(BUILTIN_EFFECT_PREFIX.length))
    return this.docs.get(ref)
  }

  load(ref: string): Promise<EffectDoc | null> {
    if (isBuiltinEffect(ref)) {
      const doc = builtinEffect(ref.slice(BUILTIN_EFFECT_PREFIX.length))
      if (!doc) this.options.warn?.(`There is no built-in effect "${ref}". Built-ins: ${BUILTIN_EFFECT_IDS.map((id) => `builtin:${id}`).join(', ')}.`)
      return Promise.resolve(doc)
    }
    if (this.docs.has(ref)) return Promise.resolve(this.docs.get(ref) ?? null)
    let promise = this.loading.get(ref)
    if (!promise) {
      promise = this.fetch(ref).then((doc) => {
        this.docs.set(ref, doc)
        this.loading.delete(ref)
        return doc
      })
      this.loading.set(ref, promise)
    }
    return promise
  }

  whenSettled(refs: Iterable<string>): Promise<void> {
    return Promise.all([...refs].map((r) => this.load(r))).then(() => undefined)
  }

  private async text(path: string): Promise<string | null> {
    if (this.options.read) return this.options.read(path)
    try {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      return response.ok ? await response.text() : null
    } catch {
      return null
    }
  }

  private async fetch(path: string): Promise<EffectDoc | null> {
    const text = await this.text(path)
    if (text !== null) this.texts.set(path, text)
    else this.texts.delete(path)
    if (text === null) {
      this.options.warn?.(`Effect "${path}" was not found. Use a project path like "effects/fire.effect.json" or a built-in like "builtin:campfire".`)
      return null
    }
    const parsed = parseEffect(text)
    if (!parsed.ok) {
      this.options.warn?.(`Effect "${path}" is not valid:\n${parsed.error}`)
      return null
    }
    for (const warning of parsed.warnings) this.options.warn?.(`Effect "${path}": ${warning}`)
    return parsed.doc
  }

  subscribe(ref: string, fn: Listener): () => void {
    let set = this.listeners.get(ref)
    if (!set) this.listeners.set(ref, (set = new Set()))
    set.add(fn)
    return () => set!.delete(fn)
  }

  /**
   * Uses `doc` for a project file at once and tells its users (the editor's
   * Particles settings while a slider moves, before the file is saved).
   * `text`: what will be saved, so the reloads when the saves land change nothing.
   */
  put(path: string, doc: EffectDoc, text?: string): void {
    if (isBuiltinEffect(path)) return
    this.docs.set(path, doc)
    this.loading.delete(path)
    if (text !== undefined) {
      this.texts.set(path, text)
      const list = this.expected.get(path) ?? []
      list.push(text)
      this.expected.set(path, list.slice(-8))
    }
    for (const fn of this.listeners.get(path) ?? []) fn(doc)
    this.options.onChange?.(path)
  }

  /**
   * A project file changed: reload it and tell its users. Not when the text is
   * what is already in use or one the editor put while a slider moved (the
   * echoes of its own saves): the effects keep the document they use.
   */
  invalidate(path: string): void {
    this.pictures.invalidate(path)
    if (!this.docs.has(path) && !this.loading.has(path)) return
    const current = this.texts.get(path)
    const kept = this.docs.get(path)
    this.docs.delete(path)
    this.loading.delete(path)
    void this.load(path).then((doc) => {
      const text = this.texts.get(path)
      const expected = this.expected.get(path) ?? []
      if (kept && doc && current !== undefined && text !== undefined && (text === current || expected.includes(text))) {
        if (text === current) this.expected.delete(path)
        this.docs.set(path, kept)
        this.texts.set(path, current)
        return
      }
      this.expected.delete(path)
      for (const fn of this.listeners.get(path) ?? []) fn(doc)
      this.options.onChange?.(path)
    })
  }
}
