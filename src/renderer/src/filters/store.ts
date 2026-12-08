/**
 * The open project's screen filters (`filters/*.filter.json`, see
 * shared/filters/format.ts) in the editor: read when the project opens,
 * followed as the files change (the AI writing one, a hand edit), changed
 * live by sliders (in memory at once, the file a few times a second), turned
 * on and off and reordered from the scene's Look.
 *
 * Every filter is compiled once per version on a small WebGL2 context of its
 * own, so its errors are known (and said in the Console, with the fragment's
 * line numbers) whether or not the viewport is drawing; a filter that does
 * not compile is drawn by nobody.
 */
import { create } from 'zustand'
import { FILTERS_DIR, filterIdOfPath, filterPath, isFilterPath, parseFilter, serializeFilter, type FilterDoc } from '@shared/filters/format'
import { checkFilterCompiles } from '@runtime/render/world/filters'

export interface FilterEntry {
  id: string
  path: string
  /** Null while the file cannot be used (`error` says why). */
  doc: FilterDoc | null
  /** The file is not a valid filter. */
  error: string | null
  /** The fragment does not compile (null: it does, or it was not checked yet). */
  compileError: string | null
}

export interface FiltersState {
  connected: boolean
  /** In drawing order. */
  filters: FilterEntry[]
}

export const useFiltersStore = create<FiltersState>(() => ({ connected: false, filters: [] }))
export const filtersStore = useFiltersStore

export interface FiltersIo {
  list(): Promise<string[]>
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  remove(path: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** A filter's compile errors, said once per version (the Console). */
  report(message: string): void
}

let io: FiltersIo | null = null
let session = 0
/** Texts we wrote: their watcher echo is ours. */
const ownWrites = new Map<string, string>()
const writeTimers = new Map<string, ReturnType<typeof setTimeout>>()
const WRITE_EVERY_MS = 150

// --- compiling --------------------------------------------------------------------------------

let checkContext: WebGL2RenderingContext | null | undefined
const compiled = new Map<string, string | null>()

function checkGl(): WebGL2RenderingContext | null {
  if (checkContext === undefined) {
    try {
      checkContext = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('webgl2')
    } catch {
      checkContext = null
    }
  }
  return checkContext && !checkContext.isContextLost() ? checkContext : null
}

/** The fragment's compile errors (null: it compiles, or there is no GPU to ask). Cached per version. */
export function compileErrorOf(id: string, doc: Pick<FilterDoc, 'fragment' | 'uniforms'>): string | null {
  const key = `${id}\u0000${doc.fragment}\u0000${Object.entries(doc.uniforms).map(([n, u]) => `${n}:${u.type}`).join(',')}`
  if (compiled.has(key)) return compiled.get(key)!
  const gl = checkGl()
  const error = gl ? checkFilterCompiles(gl, id, doc) : null
  compiled.set(key, error)
  if (compiled.size > 200) compiled.delete(compiled.keys().next().value!)
  return error
}

function entryFor(id: string, path: string, text: string | null): FilterEntry | null {
  if (text === null) return null
  const parsed = parseFilter(text)
  if (!parsed.ok) return { id, path, doc: null, error: parsed.error, compileError: null }
  return { id, path, doc: parsed.doc, error: null, compileError: compileErrorOf(id, parsed.doc) }
}

function setEntries(filters: FilterEntry[], announce = true): void {
  const before = new Map(useFiltersStore.getState().filters.map((f) => [f.id, f]))
  const sorted = [...filters].sort((a, b) => (a.doc?.order ?? Infinity) - (b.doc?.order ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  useFiltersStore.setState({ filters: sorted })
  if (!announce) return
  for (const f of sorted) {
    const was = before.get(f.id)
    if (f.error && f.error !== was?.error) io?.report(`${f.path} is not a valid screen filter, so it is not drawn:\n${f.error}`)
    if (f.compileError && f.compileError !== was?.compileError) io?.report(f.compileError)
  }
}

// --- reading ---------------------------------------------------------------------------------

export function connectFilters(nextIo: FiltersIo): () => void {
  const id = ++session
  io = nextIo
  ownWrites.clear()
  for (const t of writeTimers.values()) clearTimeout(t)
  writeTimers.clear()
  useFiltersStore.setState({ connected: true, filters: [] })
  void (async () => {
    const paths = (await nextIo.list()).filter((p) => filterIdOfPath(p))
    const entries = await Promise.all(paths.map(async (path) => entryFor(filterIdOfPath(path)!, path, await nextIo.read(path))))
    if (id !== session) return
    setEntries(entries.filter((e): e is FilterEntry => !!e))
  })()
  return () => {
    if (id !== session) return
    session++
    io = null
    for (const t of writeTimers.values()) clearTimeout(t)
    writeTimers.clear()
    useFiltersStore.setState({ connected: false, filters: [] })
  }
}

/**
 * Set by the Tuning panel: a filter file rewritten as a whole (from outside, or by the AI's
 * `sliders` tool) keeps the values its controls drive, so the controls keep following it.
 */
let followControls: ((id: string, doc: FilterDoc) => FilterDoc) | null = null

export function setFilterFollow(fn: ((id: string, doc: FilterDoc) => FilterDoc) | null): void {
  followControls = fn
}

/** A file under filters/ was added, changed or removed. */
export async function filterFileChanged(path: string): Promise<void> {
  const id = filterIdOfPath(path)
  if (!id || !io) return
  const s = session
  const text = await io.read(path)
  if (s !== session) return
  if (text !== null && ownWrites.get(path) === text) return
  const others = useFiltersStore.getState().filters.filter((f) => f.id !== id)
  let entry = entryFor(id, path, text)
  // Values its controls drive stay the controls' (the file is written back with them).
  const followed = entry?.doc && followControls ? followControls(id, entry.doc) : null
  if (entry && followed && followed !== entry.doc) {
    entry = { ...entry, doc: followed }
    void writeNow(id, followed)
  }
  setEntries(entry ? [...others, entry] : others)
}

export function isFilterFile(path: string): boolean {
  return isFilterPath(path)
}

// --- for sliders, the Look and the AI ----------------------------------------------------------

export function filterDoc(id: string): FilterDoc | null {
  return useFiltersStore.getState().filters.find((f) => f.id === id)?.doc ?? null
}

export function filterIds(): string[] {
  return useFiltersStore.getState().filters.map((f) => f.id)
}

/** Filters that draw: valid, compiling, in order (enabled or not: the renderer skips disabled ones). */
export function drawableFilters(filters: readonly FilterEntry[] = useFiltersStore.getState().filters): { id: string; doc: FilterDoc }[] {
  return filters.filter((f) => f.doc && !f.compileError).map((f) => ({ id: f.id, doc: f.doc! }))
}

async function writeNow(id: string, doc: FilterDoc): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!io) return { ok: false, error: 'No project is open.' }
  const path = filterPath(id)
  let text: string
  try {
    text = serializeFilter(doc)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  ownWrites.set(path, text)
  return io.write(path, text)
}

/**
 * Changes a filter now (the viewport and a running game follow at once) and
 * its file soon after (a slider being dragged writes a few times a second).
 */
export function setFilterDocQuietly(id: string, doc: FilterDoc): void {
  const filters = useFiltersStore.getState().filters
  const entry = filters.find((f) => f.id === id)
  if (!entry || !entry.doc) return
  setEntries(filters.map((f) => (f.id === id ? { ...f, doc } : f)), false)
  const timer = writeTimers.get(id)
  if (timer) clearTimeout(timer)
  writeTimers.set(id, setTimeout(() => {
    writeTimers.delete(id)
    void writeNow(id, filterDoc(id) ?? doc)
  }, WRITE_EVERY_MS))
}

/** Writes a filter (a new one, or replaced): checked and compiled first. The compile error is returned (the file is written anyway). */
export async function saveFilter(id: string, doc: FilterDoc): Promise<{ ok: true; compileError: string | null } | { ok: false; error: string }> {
  const result = await writeNow(id, doc)
  if (!result.ok) return result
  const others = useFiltersStore.getState().filters.filter((f) => f.id !== id)
  const entry: FilterEntry = { id, path: filterPath(id), doc, error: null, compileError: compileErrorOf(id, doc) }
  setEntries([...others, entry])
  return { ok: true, compileError: entry.compileError }
}

/** Removes a filter's file (to the system trash). */
export async function deleteFilter(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!io) return { ok: false, error: 'No project is open.' }
  const result = await io.remove(filterPath(id))
  if (result.ok) setEntries(useFiltersStore.getState().filters.filter((f) => f.id !== id), false)
  return result
}

/** On or off (the Look's switch, a person's choice: written at once). */
export function setFilterEnabled(id: string, enabled: boolean): void {
  const doc = filterDoc(id)
  if (!doc || doc.enabled === enabled) return
  setFilterDocQuietly(id, { ...doc, enabled })
}

/** Moves a filter one place earlier (-1) or later (1) in the drawing order; orders are renumbered 0, 10, 20... */
export function moveFilter(id: string, direction: -1 | 1): void {
  const list = useFiltersStore.getState().filters.filter((f) => f.doc)
  const i = list.findIndex((f) => f.id === id)
  const j = i + direction
  if (i < 0 || j < 0 || j >= list.length) return
  const order = list.slice()
  ;[order[i], order[j]] = [order[j]!, order[i]!]
  order.forEach((f, n) => {
    if (f.doc!.order !== n * 10) setFilterDocQuietly(f.id, { ...f.doc!, order: n * 10 })
  })
}

export { FILTERS_DIR }
