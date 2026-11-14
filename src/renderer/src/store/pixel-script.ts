/**
 * Running paint scripts on a document through the pixel store. The script
 * runs in the isolated sandbox (main process, `pixel:runScript`); what it
 * returns (cels, new layers, colors, frames, timings, animations) is
 * validated and applied as ONE undoable step, and the script's source is
 * kept with the document so it can be edited and run again.
 */
import { applyPixelOps, setCels, type OpsResult, type PixelOp } from '@shared/pixel/ops'
import { newId, PIXEL_LIMITS, type PixelDoc, type PixelScript } from '@shared/pixel/format'
import type { PaintInput } from '@shared/pixel/script-runtime'
import { openPixelDoc, pixelIo, replacePixelDoc, normalizePath } from './pixel'

export interface RunScriptOptions {
  /** New source (or an edited version of a saved script). */
  source?: string
  /** A saved script to run (id or name); with `source`, its source is replaced. */
  script?: string
  name?: string
  seed?: number
  /** Default layer for `layer()` without a name. */
  layer?: string
  /** Shared paint modules (`*.paint.js`, project paths) loaded before the script. */
  uses?: string[]
  timeoutMs?: number
  /** Keep the script with the document (default true). */
  save?: boolean
  source_?: 'user' | 'ai'
}

export interface RunScriptResult {
  result: OpsResult
  summary: string[]
  logs: string[]
  ms: number
  script: PixelScript | null
}

/** Total cel bytes passed to the sandbox at most; larger documents pass only the default layer. */
const MAX_INPUT_BYTES = 16 * 1024 * 1024

export async function runPixelScript(path: string, options: RunScriptOptions): Promise<RunScriptResult> {
  const p = normalizePath(path)
  const doc = await openPixelDoc(p)
  const saved = options.script ? doc.scripts.find((s) => s.id === options.script || s.name === options.script) : undefined
  if (options.script && !saved && !options.source) throw new Error(`There is no saved script "${options.script}". Scripts: ${doc.scripts.map((s) => `${s.id} "${s.name}"`).join(', ') || 'none'}.`)
  const source = options.source ?? saved?.source
  if (!source?.trim()) throw new Error('Give the script source (or the id of a saved script).')
  if (source.length > PIXEL_LIMITS.maxScriptLength) throw new Error(`Scripts are at most ${PIXEL_LIMITS.maxScriptLength} characters.`)
  const uses = options.uses ?? saved?.uses ?? []
  const io = pixelIo()
  const modules: { path: string; source: string }[] = []
  for (const use of uses) {
    const text = await io.read(normalizePath(use))
    if (text === null) throw new Error(`The paint module ${use} does not exist (shared modules are project files ending in .paint.js).`)
    modules.push({ path: use, source: text })
  }
  const seed = options.seed ?? saved?.seed ?? 1
  const defaultLayer = options.layer ? doc.layers.find((l) => l.id === options.layer || l.name === options.layer)?.name ?? options.layer : undefined
  // Existing pixels the script may read.
  const cels: PaintInput['cels'] = []
  let total = 0
  for (const layer of doc.layers) for (let f = 0; f < doc.frames.length; f++) {
    const cel = doc.cels[layer.id]?.[f]
    if (cel) {
      total += cel.length
      cels.push({ layer: layer.id, frame: f, data: cel })
    }
  }
  const input: PaintInput = {
    width: doc.width,
    height: doc.height,
    frameCount: doc.frames.length,
    durations: doc.frames.map((f) => f.duration),
    palette: doc.palette.map((c) => ({ name: c.name, color: c.color, key: c.key })),
    ramps: doc.ramps,
    light: doc.light,
    layers: doc.layers.map((l) => ({ id: l.id, name: l.name, tags: l.tags })),
    cels: total <= MAX_INPUT_BYTES ? cels : cels.filter((c) => defaultLayer && doc.layers.find((l) => l.id === c.layer)?.name === defaultLayer),
    seed,
    defaultLayer,
    maxFrames: PIXEL_LIMITS.maxFrames,
    maxLayers: PIXEL_LIMITS.maxLayers,
    maxColors: PIXEL_LIMITS.maxColors,
  }
  const run = await io.runScript({ source, modules, input, timeoutMs: options.timeoutMs })
  if (!run.ok) throw new Error(`The script failed (${run.ms} ms): ${run.error}`)
  const out = run.output
  // Re-open: the document may have changed while the script ran.
  let next = await openPixelDoc(p)
  const summary: string[] = []
  const ops: PixelOp[] = []
  for (const c of out.addedColors) if (!next.palette.some((x) => x.name === c.name)) ops.push({ op: 'addColor', name: c.name, color: c.color })
  if (ops.length) next = applyPixelOps(next, ops).doc
  if (out.addedColors.length) summary.push(`Added colors: ${out.addedColors.map((c) => `${c.name} ${c.color}`).join(', ')}.`)
  const later: PixelOp[] = []
  for (const r of out.addedRamps) later.push({ op: 'setRamp', name: r.name, colors: r.colors.filter((v) => v <= next.palette.length) })
  for (const l of out.newLayers) if (!next.layers.some((x) => x.name === l.name)) later.push({ op: 'addLayer', name: l.name, tags: l.tags })
  const want = Math.max(out.frameCount ?? 0, ...out.cels.map((c) => c.frame + 1))
  if (want > next.frames.length) later.push({ op: 'addFrames', count: want - next.frames.length })
  if (later.length) {
    const r = applyPixelOps(next, later)
    next = r.doc
    summary.push(...r.summary)
  }
  const timing: PixelOp[] = []
  for (const d of out.durations) if (d.frame < next.frames.length) timing.push({ op: 'setDuration', frames: d.frame, duration: d.ms })
  for (const a of out.animations) if (a.to < next.frames.length) timing.push({ op: 'setAnimation', name: a.name, from: a.from, to: a.to, loop: a.loop, direction: a.direction })
  if (timing.length) {
    const r = applyPixelOps(next, timing)
    next = r.doc
    for (const a of out.animations) summary.push(`Animation "${a.name}" ${a.from}-${a.to}.`)
  }
  const idByName = new Map(next.layers.map((l) => [l.name, l.id]))
  for (const l of next.layers) idByName.set(l.id, l.id)
  const updates = out.cels.map((c) => {
    const id = idByName.get(c.layer)
    if (!id) throw new Error(`The script drew on an unknown layer "${c.layer}".`)
    if (c.data.length !== next.width * next.height) throw new Error('The script returned a cel of the wrong size.')
    return { layer: id, frame: c.frame, data: c.data }
  })
  const celResult = setCels(next, updates)
  next = celResult.doc
  const touched = [...new Set(updates.map((u) => u.layer))]
  summary.push(`Drew ${updates.length} cel${updates.length === 1 ? '' : 's'} on ${touched.map((id) => `${id} "${next.layers.find((l) => l.id === id)?.name}"`).join(', ') || 'no layer'}.`)
  let script: PixelScript | null = null
  if (options.save !== false) {
    const id = saved?.id ?? newId('s', next.scripts.map((s) => s.id))
    script = { id, name: options.name ?? saved?.name ?? `script ${id}`, source, seed, layers: [...new Set([...(saved?.layers ?? []).filter((l) => next.layers.some((x) => x.id === l)), ...touched])], uses }
    next = { ...next, scripts: saved ? next.scripts.map((s) => (s.id === saved.id ? script! : s)) : [...next.scripts, script].slice(-PIXEL_LIMITS.maxScripts) }
    summary.push(`Script saved as ${id} "${script.name}" (run it again with script: "${id}").`)
  }
  const before: PixelDoc = await openPixelDoc(p)
  replacePixelDoc(p, next, `${options.source_ === 'ai' ? 'AI: ' : ''}Script ${script?.name ?? ''}`.trim(), options.source_ ?? 'user')
  return { result: { ...celResult, doc: next, structure: celResult.structure || before.frames.length !== next.frames.length || before.layers.length !== next.layers.length }, summary, logs: out.logs, ms: run.ms, script }
}
