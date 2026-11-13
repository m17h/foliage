import { mkdir } from 'node:fs/promises'
import { handle } from '../context'
import { getCurrentProject } from './state'
import {
  closeProject,
  createProject,
  getDefaultParentDir,
  listFiles,
  listRecent,
  openProject,
  pickDirectory,
  readScene,
  removeRecent,
  reveal,
  trashProjectFile,
  writeProjectFile,
} from './service'

export function registerProjectIpc(): void {
  handle('project:listRecent', () => listRecent())
  handle('project:removeRecent', (path) => removeRecent(path))
  handle('project:pickDirectory', (options) => pickDirectory(options))
  handle('project:getDefaultParentDir', () => getDefaultParentDir())
  handle('project:create', async (options) => {
    // The default location may not exist yet the first time it is used.
    if (options.parentDir === getDefaultParentDir()) {
      await mkdir(options.parentDir, { recursive: true }).catch(() => undefined)
    }
    return createProject(options)
  })
  handle('project:open', (path) => openProject(path))
  handle('project:close', () => closeProject())
  handle('project:getCurrent', () => getCurrentProject())
  handle('project:listFiles', () => listFiles())
  handle('project:readScene', (relativePath) => readScene(relativePath))
  handle('project:writeFile', (relativePath, text) => writeProjectFile(relativePath, text))
  handle('project:reveal', (relativePath) => reveal(relativePath))
  handle('project:trashFile', (relativePath) => trashProjectFile(relativePath))
}
