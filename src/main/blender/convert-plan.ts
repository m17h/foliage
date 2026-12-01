/**
 * Planning FBX / OBJ / Collada conversions (pure apart from the injected file
 * access, so it is unit-tested without Blender):
 *
 * - which .glb a source becomes: `hero.fbx` -> `hero.glb` beside it, or
 *   `hero.fbx.glb` when `hero.glb` already exists and wasn't made from it
 *   (an existing file is never overwritten);
 * - whether that .glb is up to date: the source's size and modification time
 *   first (no reading), then its content hash; for an .obj also its .mtl
 *   files (colors and texture names live there);
 * - a .glb changed or replaced after it was made is kept (never overwritten
 *   by itself), until the user asks to convert again.
 *
 * The record lives in the project (`.foliage/model-conversions.json`, hidden
 * from Assets), so a copied or reopened project doesn't convert again.
 */
import { MODEL_CONVERSIONS_FILE, type ModelConversionFacts } from '../../shared/model-convert'

export interface ConversionRecord {
  glb: string
  /** The source when it was converted. */
  size: number
  mtimeMs: number
  hash: string
  /** Files the result also depends on (an .obj's .mtl): project path -> content hash ("" when missing). */
  deps: Record<string, string>
  /** The .glb as it was written (to notice later edits). */
  glbSize: number
  glbMtimeMs: number
  glbHash: string
  convertedAt: number
  notes: string[]
  facts: ModelConversionFacts | null
}

export interface ConversionManifest {
  version: 1
  files: Record<string, ConversionRecord>
}

export const CONVERSIONS_PATH = MODEL_CONVERSIONS_FILE

export function emptyConversions(): ConversionManifest {
  return { version: 1, files: {} }
}

/** Reads the record leniently: anything unreadable counts as "never converted". */
export function parseConversions(text: string | null): ConversionManifest {
  if (!text) return emptyConversions()
  try {
    const raw = JSON.parse(text) as Partial<ConversionManifest>
    const files: Record<string, ConversionRecord> = {}
    if (raw && typeof raw.files === 'object' && raw.files) {
      for (const [source, rec] of Object.entries(raw.files)) {
        if (rec && typeof rec.glb === 'string' && typeof rec.hash === 'string') {
          files[source] = {
            ...rec,
            deps: rec.deps && typeof rec.deps === 'object' ? rec.deps : {},
            notes: Array.isArray(rec.notes) ? rec.notes.filter((n) => typeof n === 'string') : [],
            facts: rec.facts ?? null,
          }
        }
      }
    }
    return { version: 1, files }
  } catch {
    return emptyConversions()
  }
}

export interface FileStat { size: number; mtimeMs: number }

/** File access the planner needs (project-relative POSIX paths). */
export interface PlanFs {
  stat(rel: string): Promise<FileStat | null>
  hash(rel: string): Promise<string | null>
  /** Other project files the result depends on (an .obj's .mtl files). */
  deps(rel: string): Promise<string[]>
}

export type ConversionPlan =
  | { action: 'missing'; source: string }
  | { action: 'up-to-date'; source: string; glb: string; record: ConversionRecord; refreshed: boolean }
  /** The .glb was changed or replaced after it was made: left alone. */
  | { action: 'kept'; source: string; glb: string; record: ConversionRecord }
  | { action: 'convert'; source: string; glb: string; reason: 'new' | 'changed' | 'missing-output' | 'forced'; stat: FileStat; hash: string; deps: Record<string, string> }

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '')
const fileOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const key = (p: string) => p.toLowerCase()

/** "assets/hero.fbx" -> "assets/hero.glb", then "assets/hero.fbx.glb", then "assets/hero.fbx 2.glb"... */
export function glbCandidates(source: string): string[] {
  const dir = dirOf(source)
  const name = fileOf(source)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const out = [`${dir}${stem}.glb`, `${dir}${name}.glb`]
  for (let n = 2; n <= 20; n++) out.push(`${dir}${name} ${n}.glb`)
  return out
}

/**
 * The .glb a never-converted source gets: the first candidate that doesn't
 * exist and isn't claimed by another source (recorded or in the same batch).
 */
export async function chooseGlb(source: string, manifest: ConversionManifest, fs: Pick<PlanFs, 'stat'>, claimed: ReadonlySet<string> = new Set()): Promise<string | null> {
  const taken = new Set([...claimed].map(key))
  for (const [other, rec] of Object.entries(manifest.files)) if (key(other) !== key(source)) taken.add(key(rec.glb))
  for (const candidate of glbCandidates(source)) {
    if (taken.has(key(candidate))) continue
    if (!(await fs.stat(candidate))) return candidate
  }
  return null
}

async function depHashes(source: string, fs: PlanFs): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const dep of await fs.deps(source)) out[dep] = (await fs.hash(dep)) ?? ''
  return out
}

const sameDeps = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a).sort()
  const kb = Object.keys(b).sort()
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k])
}

export async function planConversion(
  source: string,
  manifest: ConversionManifest,
  fs: PlanFs,
  options: { force?: boolean; claimed?: ReadonlySet<string> } = {},
): Promise<ConversionPlan> {
  const stat = await fs.stat(source)
  if (!stat) return { action: 'missing', source }
  const record = manifest.files[source]

  if (!record) {
    const glb = await chooseGlb(source, manifest, fs, options.claimed)
    if (!glb) return { action: 'missing', source }
    const hash = (await fs.hash(source)) ?? ''
    return { action: 'convert', source, glb, reason: options.force ? 'forced' : 'new', stat, hash, deps: await depHashes(source, fs) }
  }

  const glb = record.glb
  const out = await fs.stat(glb)
  const convert = async (reason: 'changed' | 'missing-output' | 'forced', hash?: string, deps?: Record<string, string>): Promise<ConversionPlan> => ({
    action: 'convert', source, glb, reason, stat,
    hash: hash ?? (await fs.hash(source)) ?? '',
    deps: deps ?? (await depHashes(source, fs)),
  })
  if (options.force) return convert('forced')
  if (!out) return convert('missing-output')
  if (out.size !== record.glbSize || out.mtimeMs !== record.glbMtimeMs) {
    const now = await fs.hash(glb)
    if (now !== record.glbHash) return { action: 'kept', source, glb, record }
  }
  const deps = await depHashes(source, fs)
  if (stat.size === record.size && stat.mtimeMs === record.mtimeMs && sameDeps(deps, record.deps)) {
    return { action: 'up-to-date', source, glb, record, refreshed: false }
  }
  const hash = (await fs.hash(source)) ?? ''
  if (hash === record.hash && sameDeps(deps, record.deps)) {
    // Touched but not changed (copied, saved again): remember the new time so it isn't hashed again.
    return { action: 'up-to-date', source, glb, record: { ...record, size: stat.size, mtimeMs: stat.mtimeMs }, refreshed: true }
  }
  return convert('changed', hash, deps)
}

/** `mtllib` lines of an .obj, as project-relative paths next to it (names with spaces kept whole). */
export function objMaterialLibraries(objRel: string, text: string): string[] {
  const dir = dirOf(objRel)
  const out: string[] = []
  for (const match of text.matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*$/gm)) {
    const name = match[1]!.replace(/\\/g, '/').replace(/^\.\//, '')
    if (!name || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').includes('..')) continue
    const rel = `${dir}${name}`
    if (!out.includes(rel)) out.push(rel)
  }
  return out
}
