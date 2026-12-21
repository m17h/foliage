/**
 * Bringing files from the user's computer into the project: Import… (system
 * file picker) and files dragged in from the file manager. The main process
 * does the copying (`project:importFiles`); this module asks for it, says what
 * happened, and shows the new files in Assets.
 */
import type { ImportResult, Result } from '@shared/project'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { editorStore } from '@/store/editor'
import { projectStore } from '@/store/project'
import { isSpriteAssetPath } from '@/viewport/engine/drop'
import { getViewportHandle } from '@/viewport/handle'
import { assetsStore } from './assets-store'
import { parentFolder } from './file-index'
import { importDestination, isOsFileDrag, summarizeImport, TEST_PATHS_TYPE } from './import-model'

/** The drag carries files from the file manager (during `dragover` only the types are readable). */
export function isFileManagerDrag(dataTransfer: DataTransfer | null): boolean {
  return isOsFileDrag(dataTransfer ? Array.from(dataTransfer.types) : null, DEV_HOOKS)
}

/** Paths on this computer of the files in a drop (the preload provides them; the page itself cannot see them). */
export function droppedPaths(dataTransfer: DataTransfer | null): string[] {
  if (!dataTransfer) return []
  const paths = Array.from(dataTransfer.files, (file) => bridge.pathForFile(file)).filter(Boolean)
  if (DEV_HOOKS) {
    try {
      const extra: unknown = JSON.parse(dataTransfer.getData(TEST_PATHS_TYPE) || '[]')
      if (Array.isArray(extra)) paths.push(...extra.filter((p): p is string => typeof p === 'string'))
    } catch {
      /* not a test drop */
    }
  }
  return paths
}

export interface ImportOptions {
  /** Show and select the new files in Assets (default true). */
  reveal?: boolean
  /** For a single image or sprite sheet, offer to add it to the world (default true). */
  offerNextStep?: boolean
  /** Say something only when it fails (whoever asked says what happened). */
  quiet?: boolean
}

/**
 * Copies files into the folder shown in Assets (`assets/` at the project
 * root) and reports the outcome. Resolves the project paths of the files now
 * in the project (copies, and files that already were).
 */
export async function importPaths(paths: string[], folder: string, options: ImportOptions = {}): Promise<string[]> {
  if (!paths.length) {
    toast.info('Nothing to import', { description: 'Only files can be imported, not links or text.' })
    return []
  }
  let result: Result<ImportResult>
  try {
    result = await bridge.invoke('project:importFiles', paths, importDestination(folder))
  } catch (err) {
    toast.error('Could not import the files', { description: String(err) })
    return []
  }
  if (!result.ok) {
    toast.error('Could not import the files', { description: result.error })
    return []
  }
  const summary = summarizeImport(result.value)
  await projectStore.getState().refreshFiles()
  const first = summary.paths[0]
  if (first && options.reveal !== false) {
    editorStore.getState().showBottomTab('assets')
    assetsStore.getState().revealFiles(parentFolder(first), summary.paths)
  }
  if (options.quiet && (summary.kind === 'success' || summary.kind === 'info')) return summary.paths
  const single = summary.paths.length === 1 && first && isSpriteAssetPath(first) ? first : null
  // An effect file (.effect) became the project's effect with its pictures (main/my-effects); it can go to my effects too.
  const packages = result.value.files.filter((f) => f.ok && /\.effect$/i.test(f.source))
  const effectPackage = packages.length === 1 && summary.paths.length === 1 ? packages[0]!.source : null
  toast[summary.kind](summary.title, {
    description: summary.description,
    action:
      single && options.offerNextStep !== false && getViewportHandle()
        ? { label: 'Add to the world', onClick: () => void getViewportHandle()?.placeAssets([single]) }
        : effectPackage
          ? { label: 'Keep in my effects too', onClick: () => void import('@/effects/my-effects').then((m) => m.importIntoMyEffects(effectPackage)) }
          : undefined,
  })
  return summary.paths
}

/** Import… : the system file picker, then `importPaths`. */
export async function importWithPicker(folder = assetsStore.getState().folder): Promise<string[]> {
  if (!projectStore.getState().project) return []
  let paths: string[]
  try {
    paths = await bridge.invoke('project:pickFilesToImport')
  } catch (err) {
    toast.error('Could not open the file picker', { description: String(err) })
    return []
  }
  return paths.length ? importPaths(paths, folder) : []
}
