/**
 * Duplicate in Assets: an independent copy of a file next to it, with
 * everything that belongs to it (shared/duplicate/rules.ts). There is no
 * linked copy here: a file in a folder is the thing itself. The copy is
 * selected with its name open for typing; a typed name renames every file of
 * the copy (nothing in the game names it yet, so nothing can break).
 */
import type { MadeFiles } from '@shared/project'
import { splitAssetPath } from '@shared/duplicate/rules'
import { isKitPath } from '@shared/objects/kit'
import { SLIDERS_FILE } from '@shared/sliders/format'
import { toast } from '@/components/ui'
import { editorStore } from '@/store/editor'
import { assetsStore } from '@/panels/assets/assets-store'
import { getFileIndex, parentFolder } from '@/panels/assets/file-index'
import { isProjectInternal } from '@/panels/assets/file-types'
import { projectStore } from '@/store/project'
import { makePlanned, newPlan, removeMade, saveEverything } from './files'

export interface AssetCopy extends MadeFiles {
  /** The file that was duplicated, and its copy. */
  from: string
  path: string
}

/** What people call a file: "bat" for art/bat.pixel.json. */
const nameOf = (path: string) => splitAssetPath(path).stem

/** Files with a Duplicate: the game's own. Not folders, the built-in kits, or the app's housekeeping files. */
export function canDuplicateAsset(path: string | null): path is string {
  // The Tuning controls are one file per project: a second one would do nothing.
  if (!path || isKitPath(path) || path === SLIDERS_FILE) return false
  const node = getFileIndex(projectStore.getState().files).byPath.get(path)
  return node?.kind === 'file' && !isProjectInternal(node) && !path.split('/').some((part) => part.startsWith('.'))
}

export interface DuplicateAssetOptions {
  /** Name of the copy ("Ice bat"). Omitted: the original's with the next free number. */
  name?: string
  /** The name is a file name a person typed: use it as it is. */
  typed?: boolean
  /** The copy this one stands in for (renaming it). */
  instead?: AssetCopy
}

/** Makes the copy and answers with its files. Throws with a plain reason. */
export async function copyAsset(path: string, options: DuplicateAssetOptions = {}): Promise<AssetCopy> {
  const saved = await saveEverything()
  const plan = await newPlan(options.instead?.files)
  const copy = await plan.copy(path, options.name ? { rename: { from: splitAssetPath(path).stem, to: options.name }, literal: options.typed } : {})
  const made = await makePlanned(plan, saved, options.instead?.files)
  return { ...made, folders: [...new Set([...(options.instead?.folders ?? []), ...made.folders])], from: path, path: copy }
}

function show(copy: AssetCopy): void {
  editorStore.getState().showBottomTab('assets')
  assetsStore.getState().revealFiles(parentFolder(copy.path), [copy.path])
}

function said(copy: AssetCopy): string {
  const others = copy.files.length - 1
  return `A separate copy${others ? `, with the ${others === 1 ? 'file' : `${others} files`} that ${others === 1 ? 'belongs' : 'belong'} to it` : ''}. Changing it never changes ${nameOf(copy.from)}.`
}

let busy = false

/** Duplicate (right click, Ctrl+D in Assets): the copy is made, selected and ready to rename. */
export async function duplicateAsset(path: string): Promise<AssetCopy | null> {
  // A held or doubled key makes one copy.
  if (busy || !canDuplicateAsset(path)) return null
  busy = true
  try {
    const copy = await copyAsset(path)
    show(copy)
    assetsStore.setState({ naming: copy })
    tell(copy)
    return copy
  } catch (error) {
    toast.error(`Could not duplicate ${nameOf(path)}`, { description: error instanceof Error ? error.message : String(error) })
    return null
  } finally {
    busy = false
  }
}

const TOAST = 'duplicate-asset'

function tell(copy: AssetCopy): void {
  toast.success(`Made “${nameOf(copy.path)}”`, { id: TOAST, description: said(copy), action: { label: 'Undo', onClick: () => void takeBack(copy) } })
}

async function takeBack(copy: AssetCopy): Promise<void> {
  // Its name may have changed since the message.
  const latest = renamed.get(copy) ?? copy
  await saveEverything()
  const result = await removeMade(latest)
  if (!result.ok) toast.error(`Could not remove ${nameOf(latest.path)}`, { description: result.error })
  if (assetsStore.getState().naming === latest) assetsStore.setState({ naming: null })
  await projectStore.getState().refreshFiles()
  if (result.ok) assetsStore.getState().revealFiles(parentFolder(latest.from), [latest.from])
}

const renamed = new WeakMap<AssetCopy, AssetCopy>()

/** The name typed on a fresh copy: every file of the copy gets it. Empty or the same keeps what it has. */
export async function nameCopy(copy: AssetCopy, typed: string): Promise<AssetCopy> {
  if (assetsStore.getState().naming === copy) assetsStore.setState({ naming: null })
  const name = typed.trim()
  if (!name || name.toLowerCase() === splitAssetPath(copy.path).stem.toLowerCase()) return copy
  try {
    const next = await copyAsset(copy.from, { name, typed: true, instead: copy })
    renamed.set(copy, next)
    show(next)
    tell(next)
    return next
  } catch (error) {
    toast.error(`Could not name it “${name}”`, { description: error instanceof Error ? error.message : String(error) })
    return copy
  }
}
