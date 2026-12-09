/**
 * The project's own effect files as the effect picker lists them: each
 * file's text and what it says (name, kind, tags, family, about, whether it
 * plays once), read once and again when the file changes (by hand or by
 * Claude). The picker's search and filters read these; its thumbnails use
 * the text to know when the picture they keep on disk is still the effect's;
 * the inspector and behavior settings show a project effect's own name
 * ("My campfire") from them, as the workbench does, not its file name.
 */
import { useEffect, useMemo, useState } from 'react'
import { isBuiltinEffect, isEffectPath, validateEffect, type EffectDoc } from '@shared/effects/format'
import { effectDisplayName, effectRefOf } from '@shared/effects/refs'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'

export interface ProjectEffectRead {
  path: string
  /** The file's text (null: not found). */
  text: string | null
  doc: EffectDoc | null
  error: string | null
}

const reads = new Map<string, Promise<ProjectEffectRead>>()
const done = new Map<string, ProjectEffectRead>()
const versions = new Map<string, number>()
const listeners = new Set<() => void>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let watching = false

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '')
const notify = () => {
  for (const fn of listeners) fn()
}

function watch(): void {
  if (watching || typeof window === 'undefined' || !(window as { bridge?: unknown }).bridge) return
  watching = true
  bridge.on('project:fileChanged', (event) => {
    const path = normalize(event.path)
    if (event.isDirectory || !isEffectPath(path)) return
    // Once it settles (a slider drag saves often).
    clearTimeout(timers.get(path))
    timers.set(
      path,
      setTimeout(() => {
        timers.delete(path)
        versions.set(path, (versions.get(path) ?? 0) + 1)
        reads.delete(path)
        notify()
      }, 350),
    )
  })
  projectStore.subscribe((state, previous) => {
    if (state.project?.path === previous.project?.path) return
    reads.clear()
    done.clear()
    versions.clear()
    notify()
  })
}

/** How many times the file changed since it was first read (thumbnails are made again for a new version). */
export function projectEffectVersion(path: string): number {
  return versions.get(path) ?? 0
}

/** Reads a project effect file (once per version). */
export function readProjectEffect(path: string): Promise<ProjectEffectRead> {
  watch()
  const cached = reads.get(path)
  if (cached) return cached
  const version = projectEffectVersion(path)
  const promise = readProjectText(path).then(
    (text): ProjectEffectRead => {
      if (text === null) return { path, text, doc: null, error: 'The file was not found.' }
      try {
        const checked = validateEffect(JSON.parse(text))
        return checked.ok ? { path, text, doc: checked.doc, error: null } : { path, text, doc: null, error: checked.error }
      } catch (error) {
        return { path, text, doc: null, error: (error as Error).message }
      }
    },
    (): ProjectEffectRead => ({ path, text: null, doc: null, error: 'The file could not be read.' }),
  )
  reads.set(path, promise)
  void promise.then((read) => {
    if (projectEffectVersion(path) !== version) return
    done.set(path, read)
    notify()
  })
  return promise
}

/** What each of these project effect files says (as read so far; the rest is read now). A new map when a read lands. */
export function useProjectEffects(paths: readonly string[]): ReadonlyMap<string, ProjectEffectRead> {
  const [tick, bump] = useState(0)
  useEffect(() => {
    const fn = () => bump((n) => n + 1)
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, [])
  useEffect(() => {
    for (const path of paths) void readProjectEffect(path)
  }, [paths, tick])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new Map(done), [tick])
}

/**
 * The name people see for an effect setting ("dust-puff", `builtin:<id>` or a project path): a
 * built-in's own name, a project effect's own name as its file says (the file name until it is
 * read, or when it cannot be), "None" for none.
 */
export function knownEffectName(value: string): string {
  const ref = effectRefOf(value)
  if (!ref || isBuiltinEffect(ref)) return effectDisplayName(ref)
  const name = done.get(normalize(ref))?.doc?.name?.trim()
  return name || effectDisplayName(ref)
}

/** `knownEffectName`, read when needed and again when the file changes. */
export function useEffectName(value: string): string {
  const ref = effectRefOf(value)
  const project = !!ref && !isBuiltinEffect(ref) && isEffectPath(ref)
  const paths = useMemo(() => (project ? [normalize(ref)] : []), [project, ref])
  useProjectEffects(paths)
  return knownEffectName(ref)
}
