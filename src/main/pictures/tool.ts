/**
 * `paint_pictures`: full-color pictures painted by a script with the Canvas 2D API. The script stays in
 * the project beside its pictures, which are ordinary image files: the person can click, tint, swap or
 * paint over them, and running the script again replaces only what it made and nobody changed since.
 */
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { readManifest, recordFor, replaceableOutputs, updateRecord, writeManifest } from '../blender/outputs'
import { readProgramFiles } from '../music/packages'
import { bundleProgram } from '../music/program-bundle'
import { placesOf } from '@shared/pictures/places'
import { DRAW_LIMITS, type Drawing } from './draw-policy'

export const paintSchema = {
  script_path: z.string().min(1).max(300).describe('e.g. "art/backdrops.draw.js"'),
  script: z.string().min(1).max(1_000_000).optional().describe('Saved there first; omit to run the file as it is. export default async function (paint) {...}: paint.canvas(w, h) (OffscreenCanvas), paint.save("sky.png", canvas) beside the script or by project path, await paint.image("art/ref.png"), await paint.font("x.ttf") → family, paint.random(). Imports project files and npm packages'),
  timeout_seconds: z.number().int().min(1).max(DRAW_LIMITS.mostSeconds).optional(),
}
export const PAINT_DESCRIPTION = 'Paint full-color pictures with code (Canvas 2D: paths, gradients, blend modes, filter blur, text): backdrops, textures, icons, cards, UI art, sheets, many per script. Shows them. Pixel art has its own tools.'

const clean = (path: string): string => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')

/** A project-relative path, or null when it leads outside or into folders that are not the project's own work. */
export function insidePath(root: string, path: string): string | null {
  if (isAbsolute(path) || /^[a-z]+:/i.test(path)) return null
  const rel = relative(root, resolve(root, path)).replaceAll('\\', '/')
  return !rel || rel.startsWith('..') || isAbsolute(rel) || /^(?:\.|node_modules(?:\/|$))/.test(rel) ? null : rel
}

const FILE = /\.(?:png|jpe?g|webp|gif|avif|bmp|ttf|otf|woff2?)$/i
const GIVEN = /(['"`])((?:(?!\1)[^\\\n]){1,300}\.(?:png|jpe?g|webp|gif|avif|bmp|ttf|otf|woff2?))\1/gi

/** The project's images and fonts a script names (those it only saves do no harm). */
export const namedFiles = (code: Iterable<string>): string[] => [...new Set([...code].flatMap((text) => [...text.matchAll(GIVEN)].map((m) => clean(m[2]!))))]

export type Draw = (file: string, bundled: Awaited<ReturnType<typeof bundleProgram>>, files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, timeoutMs: number, signal?: AbortSignal) => Promise<Drawing>

export interface PaintRun { text: string; sheet: Uint8Array | null }

/** Runs a draw script of the project and puts its pictures in place. Throws with words for the agent. */
export async function paintPictures(root: string, input: { script_path: string; script?: string; timeout_seconds?: number }, draw: Draw, signal?: AbortSignal): Promise<PaintRun> {
  const file = insidePath(root, clean(input.script_path))
  if (!file || !/\.(?:js|mjs|ts)$/i.test(file)) throw new Error(`script_path is a .js or .ts file in the project, e.g. "art/backdrops.draw.js" (got "${input.script_path}").`)
  const absolute = join(root, file)
  if (input.script !== undefined) {
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, input.script)
  } else if (!(await stat(absolute).catch(() => null))) throw new Error(`There is no ${file} yet. Give it as script.`)

  const code = await readProgramFiles(root, file)
  const bundled = await bundleProgram(file, code)
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  let size = 0
  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  /** Hands the script a file it names; false when there is none. */
  const hand = async (name: string): Promise<string | null> => {
    for (const place of placesOf(name, folder)) {
      const path = insidePath(root, place)
      if (!path || !FILE.test(path)) continue
      if (files.has(path)) return path
      const bytes = await readFile(join(root, path)).catch(() => null)
      if (!bytes) continue
      size += bytes.length
      if (size > DRAW_LIMITS.handedBytes) throw new Error(`The pictures ${file} reads are over ${DRAW_LIMITS.handedBytes / 2 ** 20} MB together.`)
      files.set(path, new Uint8Array(bytes))
      return path
    }
    return null
  }
  for (const name of namedFiles(Object.values(code))) await hand(name)
  const seconds = Math.min(DRAW_LIMITS.mostSeconds, Math.max(1, input.timeout_seconds ?? DRAW_LIMITS.seconds))
  let drawing = await draw(file, bundled, files, seconds * 1000, signal)
  // A name the script puts together ("art/" + name + ".png") is known once it asks: it gets the file, with the others of its folder, and starts again.
  for (let round = 0; !drawing.ok && drawing.missing && round < 24; round++) {
    const before = files.size
    const found = await hand(drawing.missing)
    if (!found || files.size === before) break
    const beside = dirname(found).replaceAll('\\', '/')
    for (const other of await readdir(join(root, beside)).catch(() => [])) if (FILE.test(other)) await hand(beside === '.' ? `/${other}` : `/${beside}/${other}`).catch(() => null)
    drawing = await draw(file, bundled, files, seconds * 1000, signal)
  }
  if (!drawing.ok) throw new Error(drawing.error)

  const manifest = await readManifest(root)
  const before = recordFor(manifest, file)
  const mine = new Set((await replaceableOutputs(root, manifest, file)).map((p) => p.toLowerCase()))
  const made: string[] = []
  const lines: string[] = []
  const kept: string[] = []
  for (const picture of drawing.pictures) {
    const name = clean(picture.path)
    // A bare name goes beside the script, "../ui/x.png" is counted from it, anything else from the project's folder.
    const path = insidePath(root, (name.includes('/') || !folder ? placesOf(picture.path, folder)[0] : `${folder}/${name}`) ?? '')
    if (!path) throw new Error(`"${picture.path}" is not a place in the project.`)
    const target = join(root, path)
    if ((await stat(target).catch(() => null)) && !mine.has(path.toLowerCase())) {
      const known = before && Object.keys(before.outputs).some((p) => p.toLowerCase() === path.toLowerCase())
      kept.push(`${path} (${known ? 'changed since this script made it' : 'not made by this script'})`)
      continue
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, picture.bytes)
    made.push(path)
    lines.push(`${path} ${picture.width} × ${picture.height}, ${Math.max(1, Math.round(picture.bytes.length / 1024))} KB`)
  }
  // Pictures of an earlier run stay known, so they can be painted again.
  await writeManifest(root, await updateRecord(root, manifest, file, made, [...mine]))
  return {
    text: [
      made.length ? `Painted by ${file}:\n${lines.join('\n')}` : `${file} ran, but no picture was written.`,
      ...(kept.length ? [`Left as they are, so nobody's work is lost: ${kept.join(', ')}. Save under another name.`] : []),
      ...(drawing.logs.length ? [`It printed:\n${drawing.logs.join('\n')}`] : []),
    ].join('\n'),
    sheet: drawing.sheet,
  }
}

/** The sandbox, loaded when the first picture is painted. */
const inSandbox: Draw = async (...args) => (await import('./draw-sandbox')).drawPictures(...args)

/** `root`: the open project's folder. */
export function paintTool(root: string, signal?: AbortSignal, draw: Draw = inSandbox) {
  return tool('paint_pictures', PAINT_DESCRIPTION, paintSchema, async (p, extra) => {
    const call = (extra as { signal?: AbortSignal } | undefined)?.signal
    const both = signal && call ? AbortSignal.any([signal, call]) : signal ?? call
    try {
      const { text, sheet } = await paintPictures(root, p, draw, both)
      return { content: [{ type: 'text' as const, text }, ...(sheet ? [{ type: 'image' as const, data: Buffer.from(sheet).toString('base64'), mimeType: 'image/png' }] : [])] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
    }
  })
}

