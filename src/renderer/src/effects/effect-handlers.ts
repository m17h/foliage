/** Engine RPC handlers for effects (see shared/effects/rpc): contact sheets for the AI. */
import { effectRpcSchemas, type EffectRpcMethods } from '@shared/effects/rpc'
import { EffectComponentSchema, isBuiltinEffect, type EffectDoc } from '@shared/effects/format'
import type { EngineCapture } from '@shared/engine-rpc'
import { BUILTIN_EFFECT_IDS } from '@shared/effects/library'
import { EffectAssets } from '@runtime/effects/assets'
import { EffectSim, PARTICLE, PARTICLE_STRIDE } from '@runtime/effects/sim'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { defaultTimes, renderContactSheet } from './stage'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { fieldWords } from '@shared/effects/edit'
import { aiChangeEffect, ownCopy } from './effect-files'
import { editorPictures } from './pictures'
import { effectReport } from './effect-report'

type Handlers = { [M in keyof EffectRpcMethods]: (params: EffectRpcMethods[M]['params']) => Promise<EffectRpcMethods[M]['result']> }

export const effectSchemas = effectRpcSchemas

/** Loads an effect fresh (the AI may have just written the file); throws the file's problems. */
export async function loadEffectFresh(ref: string, options: { freshPictures?: boolean } = {}): Promise<{ doc: EffectDoc; warnings: string[] }> {
  const warnings: string[] = []
  let error = ''
  const assets = new EffectAssets({ url: projectFileUrl, warn: (message) => (message.includes('not valid') || message.includes('not found') || message.includes('no built-in') ? (error = message) : warnings.push(message)), pictures: editorPictures })
  const doc = await assets.load(ref)
  if (!doc) throw new Error(error || `Effect "${ref}" could not be loaded.${isBuiltinEffect(ref) ? ` Built-ins: ${BUILTIN_EFFECT_IDS.join(', ')}.` : ''}`)
  // Its own pictures and palette, ready before anything draws it (contact sheets, thumbnails).
  if (options.freshPictures) for (const file of editorPictures.files(doc)) editorPictures.invalidate(file)
  await editorPictures.load(doc)
  for (const problem of editorPictures.problems(doc)) warnings.push(problem)
  return { doc, warnings }
}

const r1 = (v: number) => Math.round(v * 10) / 10

/** Facts at each moment from the simulation alone (alive, how high and wide). */
function facts(doc: EffectDoc, times: number[], options: { size?: number; seed?: number }): string[] {
  const sim = new EffectSim(doc, { size: options.size, seed: options.seed ?? 7 })
  const frame = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], windX: 0, windZ: 0, ground: () => 0 }
  if (doc.prewarm && doc.loop) sim.warm(Math.min(6, doc.duration * 2), frame, 1 / 45)
  const lines: string[] = []
  let at = 0
  for (const t of times) {
    sim.warm(t - at, frame, 1 / 45)
    at = t
    let minY = Infinity, maxY = -Infinity, maxR = 0
    const per: string[] = []
    for (const e of sim.emitters) {
      for (let i = 0; i < e.count; i++) {
        const o = i * PARTICLE_STRIDE
        const y = e.data[o + PARTICLE.Y]!
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
        maxR = Math.max(maxR, Math.hypot(e.data[o + PARTICLE.X]!, e.data[o + PARTICLE.Z]!))
      }
      if (e.count) per.push(`${e.name} ${e.count}`)
    }
    lines.push(`${t.toFixed(2)} s: ${sim.alive} particles${per.length ? ` (${per.join(', ')})` : ''}${sim.alive ? `, height ${r1(minY)}..${r1(maxY)} m, reach ${r1(maxR)} m` : ''}${sim.playing ? '' : ', stopped emitting'}`)
  }
  return lines
}

export const effectHandlers: Handlers = {
  async 'effect.view'(p) {
    let ref = p.effect
    let size = p.size
    let color = p.color
    if (p.entity) {
      const entity = sceneStore.getState().doc?.entities.find((e) => e.id === p.entity)
      if (!entity) throw new Error(`No object with id "${p.entity}".`)
      const component = entity.components.effect
      if (!component) throw new Error(`Object "${entity.name}" has no effect component.`)
      const settings = EffectComponentSchema.parse(component)
      ref ??= settings.effect
      size ??= settings.size
      color ??= settings.color
    }
    if (!ref) throw new Error('Say which effect: effect ("builtin:campfire" or "effects/my.effect.json") or entity (an object with an effect component).')
    const notes: string[] = []
    if (p.set) {
      // Change the file first, merged into what is there (effect-files.ts).
      if (isBuiltinEffect(ref)) {
        if (!p.entity) throw new Error('Built-in effects do not change. Pass entity (that object gets its own copy to change) or write a project .effect.json.')
        const copy = ownCopy([p.entity], ref)
        if (!copy) throw new Error(`Could not copy ${ref}.`)
        notes.push(`Made the object's own copy of ${ref}: ${copy}.`)
        ref = copy
      }
      const result = await aiChangeEffect(ref, p.set, p.force === true)
      notes.push(result.changed ? `Changed ${result.changed} field${result.changed > 1 ? 's' : ''} of ${ref}.` : 'Nothing changed.')
      if (result.kept.length) {
        const kept = result.kept.map((t) => `${fieldWords(t.target)} ${JSON.stringify(t.value)}`).join(', ')
        notes.push(`Kept what the user set by hand: ${kept}. Pass force: true only if they asked to change these.`)
      }
    }
    // The AI may have just drawn or changed a picture: its files are read again.
    const { doc, warnings } = await loadEffectFresh(ref, { freshPictures: true })
    const times = p.times ?? defaultTimes(doc)
    const canvas = renderContactSheet(doc, { times, pixel: p.pixel, color, size, cell: 220 })
    const base64 = canvas.toDataURL('image/png').split(',')[1] ?? ''
    const sheet: EngineCapture = { mimeType: 'image/png', base64, width: canvas.width, height: canvas.height }
    const head = `Effect "${doc.name}" (${ref}): ${doc.loop ? `loops every ${doc.duration} s` : `plays once over ${doc.duration} s`}, ${doc.emitters.length} emitter${doc.emitters.length > 1 ? 's' : ''} (${doc.emitters.map((e) => e.name).join(', ')}), about ${doc.extent} m across${doc.light ? `, light ${doc.light.color}` : ''}${p.pixel ? ', pixel art' : ''}. Top row neutral background, bottom row dark; ground at height 0.`
    // Numbers (budget, lingering, palette, sub-pixel) and the project's effect style; with check, findings with fixes.
    const report = await effectReport(ref, doc, { pixel: p.pixel, check: p.check })
    return { summary: [...notes, head, ...facts(doc, times, { size }), ...report, ...warnings.map((w) => `Note: ${w}`)].join('\n'), sheet }
  },
}

// Scripted checks (scripts/shot.mjs): window.__foliageEffects.
if (DEV_HOOKS) void import('./dev').then((m) => m.installEffectsDevHooks())
