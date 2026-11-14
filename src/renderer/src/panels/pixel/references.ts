/**
 * Reference images of a pixel document in the studio: loading them as
 * bitmaps for the canvas underlay and the side view, and adding new ones
 * (from Assets, a file dropped from the file manager, or a pasted image),
 * always through the document operations (`addReference`).
 */
import { useEffect, useState } from 'react'
import { resolveDocRelative } from '@shared/pixel/compose'
import type { PixelReference } from '@shared/pixel/format'
import { fitPlacement } from '@shared/pixel/reference'
import { bytesToBase64 } from '@shared/pixel/base64'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { loadProjectImage } from '@/store/pixel-images'
import { file as pixelFile } from '@/store/pixel'
import { projectStore } from '@/store/project'
import { userApply } from './actions'
import type { ReferenceDraw } from './PixelCanvas'

export interface LoadedReference {
  ref: PixelReference
  path: string
  draw: ReferenceDraw
  bitmap: ImageBitmap
  width: number
  height: number
}

/** The reference shown for `frame`: the last visible one for that frame or for every frame. */
export function activeReference(refs: readonly PixelReference[], frame: number): PixelReference | null {
  for (let i = refs.length - 1; i >= 0; i--) {
    const r = refs[i]!
    if (r.visible && (r.frame === null || r.frame === frame)) return r
  }
  return null
}

const bitmaps = new Map<string, Promise<{ bitmap: ImageBitmap; width: number; height: number }>>()

async function bitmapOf(path: string): Promise<{ bitmap: ImageBitmap; width: number; height: number }> {
  const image = await loadProjectImage(path)
  const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height))
  return { bitmap, width: image.width, height: image.height }
}

/** Loads a reference image (cached until the project file changes). */
export function useReferenceImage(docPath: string, ref: PixelReference | null): LoadedReference | null {
  const files = projectStore.getState().files
  const [loaded, setLoaded] = useState<LoadedReference | null>(null)
  const imagePath = ref ? resolveDocRelative(docPath, ref.image) : null
  useEffect(() => {
    if (!ref || !imagePath) {
      setLoaded(null)
      return
    }
    let live = true
    const key = imagePath
    let promise = bitmaps.get(key)
    if (!promise) {
      promise = bitmapOf(imagePath)
      bitmaps.set(key, promise)
      promise.catch(() => bitmaps.delete(key))
    }
    promise
      .then(({ bitmap, width, height }) => {
        if (!live) return
        const crop = ref.crop ?? { x: 0, y: 0, w: width, h: height }
        setLoaded({ ref, path: imagePath, bitmap, width, height, draw: { image: bitmap, sx: crop.x, sy: crop.y, sw: crop.w, sh: crop.h, x: ref.x, y: ref.y, w: ref.width, h: ref.height } })
      })
      .catch(() => live && setLoaded(null))
    return () => {
      live = false
    }
  }, [ref, imagePath, files])
  return loaded
}

/** Forgets cached reference bitmaps of a file (it changed on disk). */
export function forgetReferenceImage(path: string): void {
  bitmaps.delete(path)
}

/** Path of a project file relative to the document's folder (how references are stored). */
export function relativeToDoc(docPath: string, target: string): string {
  const from = docPath.split('/').slice(0, -1)
  const to = target.replaceAll('\\', '/').split('/')
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/')
}

/** Adds a project image as a reference, fitted to the canvas (bottom-aligned, like the AI's first pass). */
export async function addReferenceImage(docPath: string, imagePath: string): Promise<boolean> {
  const doc = pixelFile(docPath)?.doc
  if (!doc) return false
  let size: { width: number; height: number }
  try {
    size = await loadProjectImage(imagePath)
  } catch (err) {
    toast.error('That image can’t be used as a reference', { description: err instanceof Error ? err.message : String(err) })
    return false
  }
  const placement = fitPlacement(size, doc.width, doc.height)
  const result = userApply(docPath, [{ op: 'addReference', image: relativeToDoc(docPath, imagePath), x: placement.x, y: placement.y, width: placement.width, height: placement.height, crop: placement.crop, opacity: 0.5 }], 'Add reference')
  return !!result
}

/** Writes a pasted or dropped image into the project (next to the document, in "references/") and returns its path. */
export async function saveImageToProject(docPath: string, name: string, bytes: Uint8Array): Promise<string | null> {
  const folder = docPath.split('/').slice(0, -1).join('/')
  const safe = name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'reference.png'
  const base = `${folder ? `${folder}/` : ''}references/${safe}`
  const taken = new Set<string>()
  const walk = (nodes: readonly { path: string; children?: readonly unknown[] }[]) => {
    for (const n of nodes) {
      taken.add(n.path.replaceAll('\\', '/'))
      if (Array.isArray(n.children)) walk(n.children as { path: string }[])
    }
  }
  walk(projectStore.getState().files as unknown as { path: string }[])
  let path = base
  for (let n = 2; taken.has(path); n++) path = base.replace(/(\.[^.]+)?$/, ` ${n}$1`)
  const result = await bridge.invoke('project:writeBytes', path, bytesToBase64(bytes))
  if (!result.ok) return null
  void projectStore.getState().refreshFiles()
  return path
}
