/** Limits of a draw script, and the checks on what it gives back (it was made by code we do not trust). Without Electron, so it can be tested. */
import type { BundledProgram } from '../music/program-bundle'

export const DRAW_LIMITS = {
  /** Pictures of one script. */
  pictures: 64,
  /** Pixels a side: the most graphics cards take. */
  side: 8192,
  seconds: 30,
  mostSeconds: 180,
  memoryMb: 2048,
  /** Bytes of project files handed to a script. */
  handedBytes: 256 * 2 ** 20,
} as const

export interface Picture { path: string; width: number; height: number; bytes: Uint8Array }
export type Drawing = { ok: true; pictures: Picture[]; sheet: Uint8Array | null; logs: string[] } | { ok: false; error: string; /** A file it asked for and was not given. */ missing?: string }

const FIRST_LINE = 2

/** Whether the bytes are the kind of picture the name says. */
export function isPicture(path: string, bytes: Uint8Array): boolean {
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b)
  if (/\.png$/i.test(path)) return starts(0x89, 0x50, 0x4e, 0x47)
  if (/\.jpe?g$/i.test(path)) return starts(0xff, 0xd8)
  return /\.webp$/i.test(path) && starts(0x52, 0x49, 0x46, 0x46)
}

export function readDrawing(raw: unknown, file: string, { where }: BundledProgram, timeoutMs: number): Drawing {
  const answer = (raw ?? {}) as Record<string, unknown>
  if (answer.ok !== true) {
    if (answer.error === 'timeout') return { ok: false, error: `${file} did not finish within ${timeoutMs / 1000} s and was stopped. Look for an endless loop, or give it more time (timeout_seconds).` }
    const missing = typeof answer.missing === 'string' ? { missing: answer.missing } : {}
    const message = String(answer.error ?? 'It gave no picture.').replace(/^Uncaught /, '').slice(0, 2000)
    for (const place of Array.isArray(answer.at) ? answer.at.slice(0, 30) : []) {
      const { line, column } = (place ?? {}) as { line?: number; column?: number }
      const found = where(Number(line) - FIRST_LINE + 1, Number(column))
      if (found) return { ok: false, error: `${found.file}:${found.line}: ${message}`, ...missing }
    }
    return { ok: false, error: `${file}: ${message}`, ...missing }
  }
  const pictures: Picture[] = []
  for (const p of (Array.isArray(answer.pictures) ? answer.pictures : []).slice(0, DRAW_LIMITS.pictures) as Partial<Picture>[]) {
    if (typeof p?.path !== 'string' || !(p.bytes instanceof Uint8Array) || !isPicture(p.path, p.bytes)) return { ok: false, error: `${file} gave something that is not a picture.` }
    pictures.push({ path: p.path, width: Number(p.width) | 0, height: Number(p.height) | 0, bytes: p.bytes })
  }
  const sheet = answer.sheet instanceof Uint8Array && isPicture('sheet.png', answer.sheet) ? answer.sheet : null
  return { ok: true, pictures, sheet, logs: Array.isArray(answer.logs) ? answer.logs.slice(0, 200).map((l) => String(l).slice(0, 1000)) : [] }
}
