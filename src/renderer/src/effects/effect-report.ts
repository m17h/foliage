/**
 * What view_effect adds in words besides its pictures (effect-handlers.ts):
 * the project's effect style, the effect's numbers, the scene's particles
 * against the budget, and with `check` the findings with their fixes
 * (effect-check.ts). Kept apart from the handler so both grow on their own.
 */
import { isBuiltinEffect, type EffectDoc } from '@shared/effects/format'
import { isPaletteFile, paletteColors } from '@shared/effects/picture'
import { EFFECT_STYLE_PATH, effectStyleWords, isPlainStyle } from '@shared/effects/style'
import type { EffectRaw } from '@shared/effects/edit'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { scenePixelsPerUnit } from '@/world/placed-art'
import { effectFindings, formatFindings, measureEffect, numbersLine, type CheckContext } from './effect-check'
import { effectStyleNow, reloadEffectStyle } from './effect-style'
import { editorPictures } from './pictures'
import { placedEffects, sceneParticles } from './scene-budget'

async function rawOf(ref: string): Promise<EffectRaw | null> {
  if (isBuiltinEffect(ref)) return null
  const text = await readProjectText(ref)
  if (text === null) return null
  try {
    const raw = JSON.parse(text)
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as EffectRaw) : null
  } catch {
    return null
  }
}

/** The lines view_effect reports about the numbers (and with `check`, the findings). */
export async function effectReport(ref: string, doc: EffectDoc, options: { pixel?: boolean; check?: boolean }): Promise<string[]> {
  // The style as the file says now (Claude may just have written it).
  await reloadEffectStyle()
  const style = effectStyleNow()
  const scene = sceneStore.getState().doc
  const ppu = options.pixel || scene?.mode === '2d' ? (scenePixelsPerUnit(scene) ?? 16) : null
  let palette: CheckContext['palette'] = null
  if (doc.pixel.palette) {
    const spec = doc.pixel.palette
    const colors = paletteColors(spec) ?? (typeof spec === 'string' && isPaletteFile(spec) ? await editorPictures.paletteColors(spec) : null)
    if (colors?.length) palette = { spec: typeof spec === 'string' ? spec : [...spec], colors, from: 'effect' }
  } else if (style.style.palette !== undefined && style.colors?.length) {
    palette = { spec: style.style.palette, colors: style.colors, from: 'style' }
  }
  const builtin = isBuiltinEffect(ref)
  const ctx: CheckContext = { palette, budget: style.style.budget, pixelsPerUnit: ppu, style: style.exists ? style.style : null, builtin, raw: await rawOf(ref) }
  const measure = measureEffect(doc)
  const findings = effectFindings(doc, measure, ctx)
  const lines: string[] = []
  if (style.error) lines.push(`Effect style: ${style.error} The default style is used until it is fixed.`)
  else if (style.exists && !isPlainStyle(style.style)) lines.push(`Project effect style (${EFFECT_STYLE_PATH}): ${effectStyleWords(style.style)}. New effects of this game use it.`)
  else lines.push(`Project effect style: none set (${EFFECT_STYLE_PATH}; budget ${style.style.budget} particles a scene).`)
  lines.push(options.check ? formatFindings(findings) : numbersLine(doc, measure, ctx, findings))
  // The scene's placed effects together, against the budget.
  if (scene && placedEffects(scene).length) {
    const total = await sceneParticles(scene)
    if (total > 0) lines.push(`This scene's placed effects can reach about ${total} particles together (budget ${style.style.budget})${total > style.style.budget ? ': OVER the budget, the editor warns the user' : ''}.`)
  }
  return lines
}
