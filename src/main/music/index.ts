/** IPC for songs and the Sounds page: keeping rendered songs, and finding where sounds are used. */
import { app } from 'electron'
import { join } from 'node:path'
import { SONG_RENDER_VERSION } from '@shared/music/rendered'
import { handle } from '../context'
import { getCurrentProject } from '../project/state'
import { handSound, playInstrument, programRuntime, runProgramJob, shutdownInstrumentSandbox } from './instrument-sandbox'
import { keepRuns } from './program-runs'
import { projectSoundUses } from './sound-uses'
import { readPackage } from './packages'
import { openRenderStore } from './render-store'
import { pruneSongRenders, saveSongRender } from './song-cache'
import { openTrackStore } from './track-store'

declare const __APP_VERSION__: string

export { shutdownInstrumentSandbox }

export function registerMusic(): void {
  const renders = openRenderStore(join(app.getPath('userData'), 'song-renders'))
  handle('song:saveRender', async (render, files) => {
    const project = getCurrentProject()
    if (!project) return { ok: false, error: 'No project is open.' }
    try {
      await saveSongRender(project.path, render, files)
      // For the next project with this song. Only a cache: a full disk must not stop it.
      void renders.keep(render, files).catch(() => undefined)
      return { ok: true, value: null }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  handle('song:recallRender', async (path, key) => {
    const project = getCurrentProject()
    const kept = project && typeof path === 'string' ? await renders.recall(path, String(key)) : null
    if (!project || !kept) return null
    try {
      await saveSongRender(project.path, kept.render, kept.files)
      return kept.render
    } catch {
      return null
    }
  })
  handle('song:prune', async (songs) => {
    const project = getCurrentProject()
    if (project && Array.isArray(songs)) await pruneSongRenders(project.path, songs.filter((s): s is string => typeof s === 'string')).catch(() => undefined)
  })
  const tracks = openTrackStore(join(app.getPath('userData'), 'song-tracks'), `${__APP_VERSION__}-${SONG_RENDER_VERSION}`)
  // Not while the app starts.
  setTimeout(() => void tracks.tidy(), 60_000).unref()
  handle('song:readTrack', (key) => tracks.read(String(key)))
  handle('song:keepTrack', async (key, track) => {
    // Only a cache: a full disk must not stop a song.
    await tracks.keep(String(key), track).catch(() => undefined)
    return null
  })
  handle('song:playInstrument', (job) => playInstrument(job))
  handle('song:handSound', (id, sound) => handSound(id, sound))
  const programs = keepRuns(runProgramJob, programRuntime, tracks)
  handle('song:runProgram', (job, fresh) => programs.run(job, fresh === true))
  handle('song:programPart', (key, index) => programs.part(String(key), Number(index)))
  handle('song:package', async (file) => {
    const project = getCurrentProject()
    return project ? readPackage(project.path, String(file)) : null
  })
  handle('project:soundUses', async () => {
    const project = getCurrentProject()
    return project ? projectSoundUses(project.path) : { uses: [], behaviors: [], unclear: [] }
  })
}
