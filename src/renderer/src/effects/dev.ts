/**
 * Scripted checks (scripts/shot.mjs, `npm run dev`): `window.__foliageEffects`
 * renders contact sheets and thumbnail strips of any effect, and reaches the
 * viewport's effects (play all, counts). Left out of normal production
 * builds (DEV_HOOKS).
 */
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { BUILTIN_EFFECT_IDS, BUILTIN_EFFECTS, builtinEffect, CATEGORY_LABELS } from '@shared/effects/library'
import { renderContactSheet, renderThumbnailStrip, stageLook, stripPlan, type ContactSheetOptions } from './stage'
import { effectHandlers, loadEffectFresh } from './effect-handlers'
import { effectsPreview } from './preview'
import { addEffect, makeOwnEffect } from './actions'
import { openEffectPicker } from './EffectPicker'
import * as particles from './effect-files'
import { openEffectWorkbench, workbenchStore } from './workbench/store'
import { workbenchPath } from './workbench/edit'
import { takesStore } from './workbench/takes'
import { sheetTimes } from './stage-time'
import * as mine from './my-effects'
import { getViewportHandle } from '@/viewport/handle'
import { editorPictures } from './pictures'
import type { EffectDoc } from '@shared/effects/format'
import { renderGallery, type GalleryOptions } from './gallery'
import { drawThumbStrip, THUMB_FRAMES, THUMB_H, THUMB_W } from './effect-thumbs'

export function installEffectsDevHooks(): void {
  if (!DEV_HOOKS || typeof window === 'undefined') return
  ;(window as unknown as { __foliageEffects?: unknown }).__foliageEffects = {
    ids: () => [...BUILTIN_EFFECT_IDS],
    /** A contact sheet as a PNG data URL. */
    async sheet(ref: string, options: Omit<ContactSheetOptions, 'look'> & { look?: ContactSheetOptions['look'] | true } = {}) {
      const doc = ref.startsWith('builtin:') ? builtinEffect(ref.slice(8)) : (await loadEffectFresh(ref)).doc
      if (!doc) throw new Error(`No effect ${ref}`)
      await editorPictures.load(doc)
      // look: true draws with the default look (bloom as in a game).
      return renderContactSheet(doc, { ...options, look: options.look === true ? stageLook(null) : options.look }).toDataURL('image/png')
    },
    /** The built-ins by category, in picker order: [{ category, label, ids }] (scripts/effect-gallery.mjs). */
    categories() {
      const out: { category: string; label: string; ids: string[] }[] = []
      for (const e of BUILTIN_EFFECTS) {
        let group = out.find((g) => g.category === e.category)
        if (!group) out.push((group = { category: e.category, label: CATEGORY_LABELS[e.category], ids: [] }))
        group.ids.push(e.id)
      }
      return out
    },
    /** Several built-ins' contact sheets (3D with bloom, 2D pixel art) stacked in one PNG data URL. */
    async gallery(ids: string[], options: GalleryOptions = {}) {
      const entries = ids.map((id) => ({ id, doc: builtinEffect(id) })).filter((e): e is { id: string; doc: NonNullable<typeof e.doc> } => !!e.doc)
      return (await renderGallery(entries, options)).toDataURL('image/png')
    },
    /** A moving thumbnail's strip of frames (as the picker makes it; `pixel`: 2D pixel art at 16 px a meter). */
    async strip(id: string, width = 120, height = 90, frames = 12, pixel = false) {
      await editorPictures.load(builtinEffect(id)!)
      return renderThumbnailStrip(builtinEffect(id)!, width, height, frames, pixel ? { pixel, pixelsPerUnit: 16 } : {}).url
    },
    /**
     * The picker's moving thumbnails of several built-ins, every frame side by side (2D pixel art, then 3D),
     * exactly as the picker draws them, in one PNG data URL (scripts/effect-gallery.mjs --strips).
     */
    async stripSheet(ids: string[]) {
      const rows: { label: string; strip: { url: string; seconds: number } }[] = []
      for (const id of ids) {
        const doc = builtinEffect(id)
        if (!doc) continue
        await editorPictures.load(doc)
        for (const pixel of [true, false]) rows.push({ label: `${doc.name} · ${pixel ? '2D pixel art' : '3D'}`, strip: drawThumbStrip(doc, pixel) })
      }
      const w = THUMB_W
      const h = THUMB_H
      const label = 18
      const canvas = document.createElement('canvas')
      canvas.width = w * THUMB_FRAMES
      canvas.height = Math.max(1, rows.length * (h + label))
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#101216'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.font = '12px system-ui, sans-serif'
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r]!
        const image = new Image()
        image.src = row.strip.url
        await image.decode()
        const top = r * (h + label)
        ctx.fillStyle = '#c9ced8'
        ctx.fillText(`${row.label} · plays ${row.strip.seconds.toFixed(2)} s`, 6, top + 13)
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(image, 0, 0, image.width, image.height, 0, top + label, w * THUMB_FRAMES, h)
      }
      return canvas.toDataURL('image/png')
    },
    /** Which moments a moving thumbnail shows and how long it plays (stage.ts `stripPlan`). */
    async stripPlan(id: string, frames = 14, pixel = false) {
      await editorPictures.load(builtinEffect(id)!)
      return stripPlan(builtinEffect(id)!, frames, pixel ? { pixel, pixelsPerUnit: 16 } : {})
    },
    preview: effectsPreview,
    add: addEffect,
    makeOwn: makeOwnEffect,
    openPicker: () => openEffectPicker(),
    /** The Particles section's edits (effect-files.ts): changeEffect, ownCopy, copyForObjects, effectFile... */
    particles,
    /** The effect workbench: open an effect, read and set what the stage shows, and its Takes strip. */
    workbench: { open: openEffectWorkbench, store: workbenchStore, path: workbenchPath, takes: takesStore },
    sheetTimes,
    /** My effects (my-effects.ts): save, putMyEffectInProject, refreshMyEffects, the store... */
    mine,
    /** What an object's effect is doing in the viewport now: particles alive, and what keeps its pictures from showing. */
    playing(id: string) {
      const view = (getViewportHandle() as unknown as { sync?: { effects?: { view?(id: string): { sim: { alive: number }; doc: EffectDoc } | null } } } | null)?.sync?.effects?.view?.(id)
      return view ? { alive: view.sim.alive, problems: editorPictures.problems(view.doc) } : null
    },
    /** What Claude's view_effect answers: its words and its contact sheet (a PNG data URL). */
    async view(params: Parameters<(typeof effectHandlers)['effect.view']>[0]) {
      const result = await effectHandlers['effect.view'](params)
      return { summary: result.summary, url: `data:image/png;base64,${result.sheet.base64}` }
    },
  }
}
