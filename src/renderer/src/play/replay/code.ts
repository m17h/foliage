/** Excerpts for an editable question, only on Ask AI. Paths come from the
 * compiler's input list. A runtime-provided name can rank but never add one. */
import { projectFileUrl } from '@/lib/project-files'
import type { Moment, Run } from './timeline'

const MAX_BYTES = 128 * 1024
const sourceFile = /^(?:behaviors\/(?:[^./\\][^/\\]*\/)*[^./\\][^/\\]*|game)\.[cm]?[jt]sx?$/i

export function relevantSources(run: Run, point: Moment): [string, string][] {
  const kinds = [...point.events.flatMap((e) => e.kinds), ...point.objects.flatMap((o) => o.behaviors)]
    .map((name) => name.toLowerCase())
  const rank = (path: string) => {
    const name = path.split('/').at(-1)!.split('.')[0]!.toLowerCase()
    const i = kinds.indexOf(name)
    return i >= 0 ? i : path.startsWith('game.') ? kinds.length : Infinity
  }
  return (run.build.sources ?? []).filter(([path]) => sourceFile.test(path) && Number.isFinite(rank(path)))
    .sort(([a], [b]) => rank(a) - rank(b)).slice(0, 2)
}

export function excerpt(text: string, point: Moment): { line: number; code: string } {
  const lines = text.split(/\r?\n/)
  const names = point.events.filter((e) => !e.contact && e.event).map((e) => e.event)
  let hit = lines.findIndex((line) => names.some((name) => line.includes("'" + name + "'") || line.includes('"' + name + '"')))
  if (hit < 0 && point.events.some((e) => e.contact)) hit = lines.findIndex((line) => /on(?:Trigger|Collision)(?:Enter|Exit)/.test(line))
  if (hit < 0) hit = lines.findIndex((line) => /\b(?:update|setup)\s*\(/.test(line))
  const start = Math.max(0, hit - 3)
  return { line: start + 1, code: lines.slice(start, start + 11).map((line) => line.slice(0, 180)).join('\n').slice(0, 1200) }
}

export async function codeForQuestion(run: Run, point: Moment, signal: AbortSignal): Promise<string[]> {
  return Promise.all(relevantSources(run, point).map(async ([file, hash]) => {
    try {
      const response = await fetch(projectFileUrl(file), { cache: 'no-store', signal, headers: { Range: 'bytes=0-' + (MAX_BYTES - 1) } })
      const size = Number(response.headers.get('Content-Length'))
      const total = Number(response.headers.get('Content-Range')?.split('/').at(-1) ?? size)
      if (response.ok && size > 0 && size <= MAX_BYTES && total === size) {
        const bytes = await response.arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-1', bytes)
        const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
        const version = actual === hash ? 'matches recording' : 'current file differs from recording'
        return JSON.stringify({ file, version, ...excerpt(new TextDecoder().decode(bytes), point) })
      }
      await response.body?.cancel()
    } catch { /* The file may have moved. The selected picture and trace still work. */ }
    return JSON.stringify({ file, note: 'Recorded source, excerpt unavailable.' })
  }))
}
