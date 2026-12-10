/**
 * The file side of duplicating assets: a plan (shared/duplicate) reading the
 * open project as it is on disk now, its files made all at once, and taken
 * back again. Used by Duplicate in Assets (`assets.ts`) and Duplicate as
 * unique in the world (`world.ts`), by hand and for Claude.
 */
import type { FileNode, MadeFiles } from '@shared/project'
import { bytesToBase64 } from '@shared/pixel/base64'
import { DuplicatePlan } from '@shared/duplicate/plan'
import { isObjectPath, parseObject } from '@shared/objects/format'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { describeUnsaved, flushEditorSaves, type SaveReport } from '@/store/flush-editor'
import { flushEffectSaves } from '@/effects/effect-files'
import { projectStore } from '@/store/project'
import { adoptObject, linkContext } from '@/world/library'

/** Every edit still in memory reaches the disk: a copy is of what the person sees. */
export async function saveEverything(): Promise<SaveReport> {
  await flushEffectSaves().catch(() => undefined)
  return flushEditorSaves()
}

function filePaths(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') filePaths(node.children ?? [], out)
    else out.push(node.path)
  }
  return out
}

/** A plan over the project's files (`without`: files the plan stands in for, as if they were not there). */
export async function newPlan(without: readonly string[] = []): Promise<DuplicatePlan> {
  const skip = new Set(without)
  const paths = filePaths(await bridge.invoke('project:listFiles')).filter((p) => !skip.has(p))
  return new DuplicatePlan({
    paths,
    readText: readProjectText,
    objectPath: (file, id) => {
      const template = linkContext().template({ file, ...(id ? { id } : {}) })
      return 'error' in template ? null : template.file
    },
  })
}

/** Makes a plan's files, all or none. Throws with a plain reason. New originals are known to the editor at once. */
export async function makePlanned(plan: DuplicatePlan, saved: SaveReport, replacing: readonly string[] = []): Promise<MadeFiles> {
  const files = await plan.files()
  // A copy of an older version of what the person sees would lose their last edits.
  const stale = saved.unsaved.filter((u) => u.path && plan.copyOf(u.path))
  if (stale.length) throw new Error(describeUnsaved({ ok: false, unsaved: stale }))
  const project = projectStore.getState().project?.path
  const result = await bridge.invoke('project:makeFiles', files.map(({ path, from, text }) => (text === undefined ? { path, from } : { path, text })), replacing.length ? [...replacing] : null)
  if (!result.ok) throw new Error(result.error)
  if (projectStore.getState().project?.path !== project) throw new Error('The project was closed.')
  for (const { path, text, from } of files) {
    if (!isObjectPath(path)) continue
    const parsed = parseObject(text ?? (await readProjectText(from)) ?? '')
    if (parsed.ok) adoptObject(path, parsed.doc)
  }
  await projectStore.getState().refreshFiles()
  return result.value
}

/** The bytes of files as they are now (a person may have changed them since they were made), for bringing them back. */
export async function readFiles(paths: readonly string[]): Promise<{ path: string; base64: string }[]> {
  await saveEverything()
  const read = await Promise.all(
    paths.map(async (path) => {
      const response = await fetch(projectFileUrl(path, Date.now()), { cache: 'no-store' }).catch(() => null)
      return response?.ok ? { path, base64: bytesToBase64(new Uint8Array(await response.arrayBuffer())) } : null
    }),
  )
  return read.filter((f): f is { path: string; base64: string } => f !== null)
}

export function removeMade(made: MadeFiles) {
  return bridge.invoke('project:removeFiles', made.files, made.folders)
}

/** "art", "art and assets/objects": the folders files are in, for a message (a folder inside another one goes without saying). */
export function foldersOf(paths: readonly string[]): string {
  const all = [...new Set(paths.map((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : 'the project folder')))]
  const folders = all.filter((f) => !all.some((other) => f.startsWith(`${other}/`)))
  return folders.length > 2 ? `${folders[0]} and ${folders.length - 1} more folders` : folders.join(' and ')
}
