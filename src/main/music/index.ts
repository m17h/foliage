/** IPC for songs and the Sounds page: keeping rendered songs, and finding where sounds are used. */
import { handle } from '../context'
import { getCurrentProject } from '../project/state'
import { handSound, playInstrument, shutdownInstrumentSandbox } from './instrument-sandbox'
import { projectSoundUses } from './sound-uses'
import { pruneSongRenders, saveSongRender } from './song-cache'

export { shutdownInstrumentSandbox }

export function registerMusic(): void {
  handle('song:saveRender', async (render, files) => {
    const project = getCurrentProject()
    if (!project) return { ok: false, error: 'No project is open.' }
    try {
      await saveSongRender(project.path, render, files)
      return { ok: true, value: null }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  handle('song:prune', async (songs) => {
    const project = getCurrentProject()
    if (project && Array.isArray(songs)) await pruneSongRenders(project.path, songs.filter((s): s is string => typeof s === 'string')).catch(() => undefined)
  })
  handle('song:playInstrument', (job) => playInstrument(job))
  handle('song:handSound', (id, sound) => handSound(id, sound))
  handle('project:soundUses', async () => {
    const project = getCurrentProject()
    return project ? projectSoundUses(project.path) : { uses: [], behaviors: [], unclear: [] }
  })
}
