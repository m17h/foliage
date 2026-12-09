/** Engine RPC handlers for effects (see shared/effects/rpc): contact sheets for the AI. */
import { effectRpcSchemas, type EffectRpcMethods } from '@shared/effects/rpc'
import { EffectComponentSchema, isBuiltinEffect, validateEffect, type EffectDoc } from '@shared/effects/format'
import type { EngineCapture } from '@shared/engine-rpc'
import { BUILTIN_EFFECT_IDS } from '@shared/effects/library'
import { EffectAssets } from '@runtime/effects/assets'
import { EffectSim, PARTICLE, PARTICLE_STRIDE } from '@runtime/effects/sim'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import type { Look } from '@shared/look/schema'
import { renderContactSheet, renderTakesSheet } from './stage'
import { sceneLook } from './workbench/scene-set'
import { motionMatrix, motionSpan, sheetTimes, STAGE_STEP, stageMotionKind, SWING_SPEED, type StageMotion } from './stage-time'
import { stageLift } from './stage-lift'
import { gameSize } from './game-size'
import { scenePixelsPerUnit } from '@/world/placed-art'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { fieldWords, type EffectRaw } from '@shared/effects/edit'
import { builtinEffectSource } from '@shared/effects/library'
import { patchTakes } from '@shared/effects/takes'
import { readProjectText } from '@/lib/project-files'
import { aiChangeEffect, copyEffectTo, flushEffectSaves, newEffectPathProblem, ownCopy, pointObjectsAt, pointSettingAt } from './effect-files'
import { showClaudeTakes } from './workbench/takes'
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

/**
 * How the stage draws an effect for the AI, as the workbench draws it for the person: pixel art in
 * a 2D scene that plays it (at the scene's pixels per meter), else smooth with the scene's bloom;
 * and its size on the player's screen.
 */
export function viewSetup(doc: EffectDoc, ref: string, entity: string | null, pixelAsked: boolean | undefined): { pixel: boolean; pixelsPerUnit: number; look: Look | null; game: { pxPerMeter: number; label: string }; plane2d: 'side' | 'top' } {
  const scene = sceneStore.getState().doc
  const plays = (e: { components: Record<string, unknown> }) => (e.components.effect as { effect?: unknown } | undefined)?.effect === ref
  const user = entity ?? scene?.entities.find(plays)?.id ?? null
  const inScene = !!scene && !!user
  const pixel = pixelAsked ?? (inScene && scene.mode === '2d')
  const pixelsPerUnit = doc.pixel.pixelsPerUnit ?? (inScene ? scenePixelsPerUnit(scene) : null) ?? 16
  const game = gameSize(inScene ? scene : null, { entityId: user, pixel, pixelsPerUnit })
  // A 2D scene without gravity is seen from above (particles that land use a fake height there).
  const plane2d = scene?.mode === '2d' && Math.hypot(...scene.gravity) < 1e-6 ? 'top' : 'side'
  return { pixel, pixelsPerUnit, look: sceneLook(inScene ? scene : null, pixel, false), game: { pxPerMeter: game.pxPerMeter, label: game.label }, plane2d }
}

/** Facts at each moment from the simulation alone (alive, how high and wide), stepped as the stage steps (moving with `motion`). */
function facts(doc: EffectDoc, times: number[], options: { size?: number; seed?: number; motion?: StageMotion | null; pixel?: boolean; lift?: number }): string[] {
  const sim = new EffectSim(doc, { size: options.size, seed: options.seed ?? 7 })
  const frame = { matrix: motionMatrix(options.motion ?? null, 0, !options.pixel, options.lift), windX: 0, windZ: 0, ground: () => 0 }
  if (doc.prewarm && doc.loop) sim.warm(Math.min(6, doc.duration * 2), frame, 1 / 30)
  const lines: string[] = []
  let steps = 0
  for (const t of times) {
    for (const target = Math.round(t / STAGE_STEP); steps < target; ) {
      steps++
      frame.matrix = motionMatrix(options.motion ?? null, steps * STAGE_STEP, !options.pixel, options.lift)
      sim.step(STAGE_STEP, frame)
    }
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

/** The effect's JSON as it is now: a built-in's own, or the project file on disk (the editor's waiting saves first). */
async function currentRaw(ref: string): Promise<EffectRaw> {
  if (isBuiltinEffect(ref)) {
    const source = builtinEffectSource(ref.slice(8))
    if (!source) throw new Error(`There is no built-in effect "${ref}". Built-ins: ${BUILTIN_EFFECT_IDS.join(', ')}.`)
    return source
  }
  await flushEffectSaves(ref)
  const text = await readProjectText(ref)
  const raw: unknown = text === null ? null : JSON.parse(text)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Effect "${ref}" could not be read.`)
  return raw as EffectRaw
}

/** Spread-out moments for takes side by side (at most four). */
function takeTimes(times: readonly number[]): number[] {
  if (times.length <= 4) return [...times]
  return [0, 1, 2, 3].map((i) => times[Math.round((i * (times.length - 1)) / 3)]!)
}

/**
 * `variants`: Claude's takes, drawn side by side (a row each, "Now" first) without writing
 * anything, and handed to the workbench's Takes strip, where the person keeps one.
 */
async function viewTakes(
  ref: string,
  doc: EffectDoc,
  variants: Record<string, unknown>[],
  o: { force: boolean; entity: string | null; times: number[]; view: ReturnType<typeof viewSetup>; motion: StageMotion | null; color?: string; size?: number; notes: string[] },
): Promise<{ summary: string; sheet: EngineCapture }> {
  const raw = await currentRaw(ref)
  const takes = patchTakes(raw, variants, { force: o.force })
  const rows: { label: string; doc: EffectDoc }[] = [{ label: 'Now', doc }]
  const lines: string[] = []
  for (const take of takes) {
    const name = `Take ${take.index + 1}`
    if (!take.ok) {
      lines.push(`${name}: not shown, it is not a valid effect: ${take.error}`)
      continue
    }
    const checked = validateEffect(take.raw)
    if (!checked.ok) {
      lines.push(`${name}: not shown: ${checked.error}`)
      continue
    }
    await editorPictures.load(checked.doc)
    rows.push({ label: name, doc: checked.doc })
    const kept = take.kept.length ? `; kept what the user set by hand: ${take.kept.map((t) => fieldWords(t.target)).join(', ')}` : ''
    lines.push(`${name}: ${take.changed ? `changes ${take.changed} field${take.changed > 1 ? 's' : ''}` : 'changes nothing'}${kept}.`)
  }
  const shown = rows.length - 1
  if (shown) showClaudeTakes({ ref, name: doc.name, patches: variants, force: o.force, ids: o.entity ? [o.entity] : [] })
  const canvas = renderTakesSheet(rows, { times: takeTimes(o.times), pixel: o.view.pixel, pixelsPerUnit: o.view.pixelsPerUnit, color: o.color, size: o.size, look: o.view.look, motion: o.motion, plane2d: o.view.plane2d })
  const base64 = canvas.toDataURL('image/png').split(',')[1] ?? ''
  const head = `Takes of "${doc.name}" (${ref}), nothing written: one row each, "Now" first, the same moments in each, ${o.view.pixel ? `pixel art at ${o.view.pixelsPerUnit} px a meter` : 'bloom as in the game'}.`
  const after = shown
    ? `The user sees ${shown === 1 ? 'it' : 'them'} in the effect workbench as Claude's takes and can keep one. To keep one yourself (only when they ask), call view_effect with set: that take's patch.`
    : 'None of them could be shown.'
  return { summary: [...o.notes, head, ...lines, after].join('\n'), sheet: { mimeType: 'image/png', base64, width: canvas.width, height: canvas.height } }
}

export const effectHandlers: Handlers = {
  async 'effect.view'(p) {
    let ref = p.effect
    let size = p.size
    let color = p.color
    const entity = p.entity ? sceneStore.getState().doc?.entities.find((e) => e.id === p.entity) : undefined
    if (p.entity && !entity) throw new Error(`No object with id "${p.entity}".`)
    // What the object's effect component plays (its size and color apply when that is what is shown).
    const settings = entity?.components.effect ? EffectComponentSchema.parse(entity.components.effect) : null
    if (entity && !settings && !ref) throw new Error(`Object "${entity.name}" has no effect component: pass effect too.`)
    ref ??= settings?.effect
    if (settings && settings.effect === ref) {
      size ??= settings.size
      color ??= settings.color
    }
    if (!ref) throw new Error('Say which effect: effect ("builtin:campfire" or "effects/my.effect.json") or entity (an object with an effect component).')
    const notes: string[] = []
    if (p.use && !(p.copyTo && entity)) throw new Error('use needs copyTo and entity: the object whose behavior setting is pointed at the copy.')
    if (p.copyTo) {
      // Everything is checked before anything is written.
      const problem = newEffectPathProblem(p.copyTo)
      if (problem) throw new Error(problem)
      const [behavior, setting] = p.use ? (p.use.split('.') as [string, string]) : [null, null]
      if (entity && behavior && !entity.components.behaviors?.[behavior]) throw new Error(`Object "${entity.name}" has no ${behavior} behavior (it has ${Object.keys(entity.components.behaviors ?? {}).join(', ') || 'none'}).`)
      if (entity && !behavior && settings?.effect !== ref) throw new Error(`Object "${entity.name}" does not play ${ref}${settings ? ` (its effect component plays ${settings.effect})` : ''}: pass use ("Behavior.setting") to point one of its behavior settings at the copy, or leave entity out to only copy.`)
      const copy = copyEffectTo(await currentRaw(ref), p.copyTo, { builtin: isBuiltinEffect(ref) })
      notes.push(`Copied ${ref} to ${copy}; it is the project's own now.`)
      if (entity && behavior && setting) {
        pointSettingAt(entity.id, behavior, setting, copy, `Use ${copy} for ${behavior} ${setting}`)
        notes.push(`${behavior}.${setting} of "${entity.name}" plays ${copy} now.`)
      } else if (entity) {
        pointObjectsAt([entity.id], copy, `Play ${copy}`)
        notes.push(`"${entity.name}" plays ${copy} now.`)
      }
      ref = copy
      await flushEffectSaves(copy)
    }
    if (p.set) {
      // Change the file first, merged into what is there (effect-files.ts).
      if (isBuiltinEffect(ref)) {
        // Only the object's own built-in is copied for it: never repoint an object that plays something else.
        if (!entity || settings?.effect !== ref) {
          throw new Error(`Built-in effects do not change: pass copyTo ("effects/<name>.effect.json") to make the project's own copy first${entity ? ` (with use: "Behavior.setting" to point a behavior of "${entity.name}" at it; its effect component plays ${settings?.effect ?? 'nothing'})` : ', with entity to point an object at it'}.`)
        }
        const copy = ownCopy([entity.id], ref)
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
    // Drawn as the person sees it in the workbench: the scene's pixels per meter, bloom in 3D, its size in the game.
    const view = viewSetup(doc, ref, p.entity ?? null, p.pixel)
    // What shows only while it moves (a trail of its own path, per-meter parts) is shown moving along a line
    // without motion; a blade (a trail to an edge) swings.
    const moves = p.motion ? null : stageMotionKind(doc)
    const lift = stageLift(doc) * (size ?? 1)
    const asked = p.motion ?? (moves === 'swing' ? { path: 'swing' as const, speed: SWING_SPEED } : moves ? { path: 'line' as const, speed: 6 } : null)
    const motion: StageMotion | null = asked ? { path: asked.path, speed: asked.speed, span: motionSpan(doc.extent * (size ?? 1)) } : null
    if (moves === 'swing') notes.push(`It draws a blade's trail, so it is shown swinging (a 200° sweep at ${SWING_SPEED} rad/s, then back; pass motion to choose).`)
    else if (moves) notes.push('It shows only while it moves (a trail of its path, or parts that emit per meter), so it is shown moving along a line at 6 m/s (pass motion to choose).')
    if (lift > 0) notes.push(`It plays in mid-air, so it is shown ${r1(lift)} m above the ground.`)
    const times = p.times ?? sheetTimes(doc)
    if (p.variants) return viewTakes(ref, doc, p.variants, { force: p.force === true, entity: p.entity ?? null, times, view, motion, color, size, notes: [...notes, ...warnings.map((w) => `Note: ${w}`)] })
    const canvas = renderContactSheet(doc, { times, pixel: view.pixel, pixelsPerUnit: view.pixelsPerUnit, color, size, cell: 220, look: view.look, motion, gameSize: view.game, plane2d: view.plane2d })
    const base64 = canvas.toDataURL('image/png').split(',')[1] ?? ''
    const sheet: EngineCapture = { mimeType: 'image/png', base64, width: canvas.width, height: canvas.height }
    const how = [view.pixel ? `pixel art at ${view.pixelsPerUnit} px a meter` : 'bloom as in the game', motion ? `moving along a ${motion.path} at ${motion.speed} m/s (${r1(motion.span)} m across)` : '']
    const head = `Effect "${doc.name}" (${ref}): ${doc.loop ? `loops every ${doc.duration} s` : `plays once over ${doc.duration} s`}, ${doc.emitters.length} emitter${doc.emitters.length > 1 ? 's' : ''} (${doc.emitters.map((e) => e.name).join(', ')}), about ${doc.extent} m across${doc.light ? `, light ${doc.light.color}` : ''}; drawn with ${how.filter(Boolean).join(', ')}. Top row neutral background, bottom row dark; ground at height 0. The last column is its size on the player's screen (${view.game.label}): about ${Math.round(doc.extent * (size ?? 1) * view.game.pxPerMeter)} px across.`
    // Numbers (budget, lingering, palette, sub-pixel) and the project's effect style; with check, findings with fixes.
    const report = await effectReport(ref, doc, { pixel: view.pixel, check: p.check })
    // Its JSON as written (a built-in's own, with its sound): to read before changing or copying it.
    const source = p.source ? [`Its JSON (${ref}):`, JSON.stringify(await currentRaw(ref))] : []
    return { summary: [...notes, head, ...facts(doc, times, { size, motion, pixel: view.pixel, lift }), ...report, ...warnings.map((w) => `Note: ${w}`), ...source].join('\n'), sheet }
  },
}

// Scripted checks (scripts/shot.mjs): window.__foliageEffects.
if (DEV_HOOKS) void import('./dev').then((m) => m.installEffectsDevHooks())
