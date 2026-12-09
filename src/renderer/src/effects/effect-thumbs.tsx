/**
 * Moving thumbnails of effects (the effect picker, the inspector, behavior
 * settings, help): a short strip of frames rendered by the runtime
 * (stage.ts) and played back by CSS, so a grid of them costs no GPU time
 * once made.
 *
 *   - Made only for thumbnails on screen (the picker's list is virtual),
 *     newest first, one per animation frame, so scrolling stays smooth; a
 *     thumbnail scrolled away before its turn is not made.
 *   - Kept on disk in the user's app data (main/thumbs.ts), keyed by the
 *     effect's content and how it is drawn (strip-cache.ts), so the next
 *     session shows them at once; and in memory for this session.
 *   - A project effect's strip is made again when its file changes (by hand
 *     or by Claude), the old one showing until the new one is ready.
 *
 * Other sources of effects (My effects, my-effects.ts) register how to read
 * theirs (`registerThumbSource`): the document, its own pictures, and the
 * content that decides its picture; `refreshThumb` draws one again.
 */
import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { isBuiltinEffect, type EffectDoc } from '@shared/effects/format'
import type { EffectPictures } from '@runtime/effects/pictures'
import { builtinEffect, builtinEffectSource } from '@shared/effects/library'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { editorPictures } from './pictures'
import { projectEffectVersion, readProjectEffect } from './project-effects'
import { renderThumbnailStrip } from './stage'
import { stripSeconds } from './stage-time'
import { stripCacheable, stripCacheKey } from './strip-cache'

export const THUMB_W = 132
export const THUMB_H = 92
const FRAMES = 14
/** Pixels per meter of pixel-art thumbnails. */
const THUMB_PPU = 16

export interface Strip {
  url: string
  seconds: number
}

/** An effect to draw: its document (pictures loaded) and the text that decides its picture (null: not kept on disk). */
export interface ThumbSourceEffect {
  doc: EffectDoc
  content: string | null
  /** Where its pictures come from (default: the open project's). */
  pictures?: EffectPictures
}

const sources = new Map<string, (ref: string) => Promise<ThumbSourceEffect | null>>()

/** How refs starting with `prefix` are read for their thumbnails (another source of effects). */
export function registerThumbSource(prefix: string, load: (ref: string) => Promise<ThumbSourceEffect | null>): void {
  sources.set(prefix, load)
}

const sourceVersions = new Map<string, number>()
const fromSource = (ref: string) => [...sources.keys()].some((prefix) => ref.startsWith(prefix))

/** A source's effect changed: its thumbnail is drawn again (the old one shows meanwhile). */
export function refreshThumb(ref: string): void {
  sourceVersions.set(ref, (sourceVersions.get(ref) ?? 0) + 1)
  notify()
}

async function loadForThumb(ref: string): Promise<ThumbSourceEffect | null> {
  if (isBuiltinEffect(ref)) {
    const id = ref.slice(8)
    const doc = builtinEffect(id)
    return doc ? { doc, content: JSON.stringify(builtinEffectSource(id)) } : null
  }
  for (const [prefix, load] of sources) if (ref.startsWith(prefix)) return load(ref)
  const read = await readProjectEffect(ref)
  if (!read.doc) return null
  await editorPictures.load(read.doc)
  return { doc: read.doc, content: read.text }
}

const strips = new Map<string, Strip>()
/** The newest strip of each effect and style, shown while a changed file's new one is made. */
const latest = new Map<string, Strip>()
/** Whether each effect plays once (known once its strip is made). */
const plays = new Map<string, { once: boolean }>()
const listeners = new Set<() => void>()
/** Thumbnails waiting, newest last; `wanted` counts the thumbnails on screen asking for it. */
const queue = new Map<string, { ref: string; pixel: boolean; wanted: number }>()
let pumping = false
let appVersion: Promise<string> | null = null

const notify = () => {
  for (const fn of listeners) fn()
}

const hasBridge = () => typeof window !== 'undefined' && !!(window as { bridge?: unknown }).bridge

function version(): Promise<string> {
  appVersion ??= hasBridge() ? bridge.invoke('app:getInfo').then((i) => i.version, () => 'dev') : Promise.resolve('dev')
  return appVersion
}

async function make(ref: string, pixel: boolean): Promise<Strip | null> {
  const effect = await loadForThumb(ref)
  if (!effect) return null
  const { doc } = effect
  plays.set(ref, { once: !doc.loop })
  const width = THUMB_W * 2
  const height = THUMB_H * 2
  const key = effect.content !== null && stripCacheable(doc) && hasBridge() ? stripCacheKey(effect.content, { pixel, pixelsPerUnit: THUMB_PPU, width, height, frames: FRAMES, app: await version() }) : null
  if (key) {
    const kept = await bridge.invoke('thumbs:read', 'effects', key).catch(() => null)
    if (kept) return { url: `data:image/png;base64,${kept}`, seconds: stripSeconds(doc) }
  }
  const strip = renderThumbnailStrip(doc, width, height, FRAMES, { pixel, pixelsPerUnit: THUMB_PPU, ...(effect.pictures ? { pictures: effect.pictures } : {}) })
  if (key) void bridge.invoke('thumbs:write', 'effects', key, strip.url.slice(strip.url.indexOf(',') + 1)).catch(() => undefined)
  return strip
}

function pump(): void {
  if (pumping) return
  pumping = true
  const next = async () => {
    // Newest first: what was just scrolled into view. Thumbnails no longer on screen wait.
    const entries = [...queue.entries()].filter(([, job]) => job.wanted > 0)
    const found = entries[entries.length - 1]
    if (!found) {
      pumping = false
      return
    }
    const [key, job] = found
    queue.delete(key)
    if (!strips.has(key)) {
      try {
        const strip = await make(job.ref, job.pixel)
        if (strip) {
          strips.set(key, strip)
          latest.set(baseKey(job.ref, job.pixel), strip)
        }
      } catch {
        // A broken file shows its name without a picture.
      }
      notify()
    }
    requestAnimationFrame(() => void next())
  }
  requestAnimationFrame(() => void next())
}

const baseKey = (ref: string, pixel: boolean) => `${ref}|${pixel ? 'p' : 's'}`

/** Re-renders when a strip is made or an effect file changes. */
function useStripBump(): void {
  const [, bump] = useState(0)
  useEffect(() => {
    const fn = () => bump((n) => n + 1)
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, [])
}

/** A moving thumbnail of an effect (made when shown; a project effect's again when its file changes). */
export function useStrip(ref: string, pixel: boolean): Strip | null {
  useStripBump()
  const builtin = isBuiltinEffect(ref)
  const source = !builtin && fromSource(ref)
  const key = `${baseKey(ref, pixel)}|${builtin ? 0 : source ? `s${sourceVersions.get(ref) ?? 0}` : projectEffectVersion(ref)}`
  useEffect(() => {
    if (!builtin && !source) void readProjectEffect(ref).then(() => undefined, () => undefined)
    if (strips.has(key)) return
    const job = queue.get(key) ?? { ref, pixel, wanted: 0 }
    job.wanted++
    // Asked again: to the end of the line (newest first).
    queue.delete(key)
    queue.set(key, job)
    pump()
    return () => {
      job.wanted--
    }
  }, [key, ref, pixel, builtin, source])
  return strips.get(key) ?? latest.get(baseKey(ref, pixel)) ?? null
}

/** Whether an effect plays once, known once its picture is made (null until then). */
export function useOnce(ref: string): boolean | null {
  useStripBump()
  return plays.get(ref)?.once ?? null
}

const STYLE_ID = 'foliage-effect-strip'
function ensureStripStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `@keyframes foliage-effect-strip { from { background-position: 0% 0; } to { background-position: 100% 0; } }
@media (prefers-reduced-motion: reduce) { [data-effect-strip] { animation-play-state: paused !important; } }`
  document.head.appendChild(style)
}

export function EffectThumbnail({ effect, pixel, className }: { effect: string; pixel: boolean; className?: string }) {
  const strip = useStrip(effect, pixel)
  useEffect(ensureStripStyle, [])
  return (
    <span
      aria-hidden
      data-effect-strip=""
      data-ready={strip ? '' : undefined}
      className={cn('block bg-[#22262e]', pixel && '[image-rendering:pixelated]', className)}
      style={
        strip
          ? {
              backgroundImage: `url(${strip.url})`,
              backgroundSize: `${FRAMES * 100}% 100%`,
              animation: `foliage-effect-strip ${strip.seconds}s steps(${FRAMES - 1}, jump-none) infinite`,
            }
          : undefined
      }
    >
      {strip ? null : <Sparkles className="m-auto mt-[30%] size-4 text-fg-subtle" strokeWidth={1.75} />}
    </span>
  )
}
