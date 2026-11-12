/**
 * Development-only automation driven by environment variables. Used by
 * `scripts/shot.mjs` to take screenshots of the running app:
 *
 *   AGE_SHOT           absolute path of a PNG to write; the app then quits
 *   AGE_SHOT_DELAY     milliseconds to wait before capturing (default 2500)
 *   AGE_SHOT_SIZE      window content size as "WIDTHxHEIGHT"
 *   AGE_OPEN_PROJECT   absolute path of a project folder to open after load
 *   AGE_CREATE_SAMPLE  when set, create a starter project at AGE_OPEN_PROJECT first
 *   AGE_EVAL           JavaScript evaluated in the page once the project is open
 */
import { app, type BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { closeProject, createProject } from './project/service'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function runDevAutomation(window: BrowserWindow): void {
  if (app.isPackaged) return
  const shotPath = process.env.AGE_SHOT
  const projectPath = process.env.AGE_OPEN_PROJECT
  const evalCode = process.env.AGE_EVAL
  if (!shotPath && !projectPath && !evalCode) return

  const size = /^(\d+)x(\d+)$/.exec(process.env.AGE_SHOT_SIZE ?? '')
  if (size) window.setContentSize(Number(size[1]), Number(size[2]))

  window.webContents.once('did-finish-load', async () => {
    try {
      if (projectPath) {
        if (process.env.AGE_CREATE_SAMPLE) {
          await mkdir(dirname(projectPath), { recursive: true })
          const created = await createProject({
            name: basename(projectPath),
            parentDir: dirname(projectPath),
            template: 'starter-3d',
          })
          if (!created.ok) throw new Error(created.error)
          await closeProject()
        }
        await sleep(300)
        await window.webContents.executeJavaScript(
          `window.__ageOpenProject?.(${JSON.stringify(projectPath)})`,
          true,
        )
      }
      if (evalCode) {
        await sleep(800)
        await window.webContents.executeJavaScript(evalCode, true)
      }
      if (!shotPath) return
      await sleep(Number(process.env.AGE_SHOT_DELAY ?? 2500))
      const image = await window.webContents.capturePage()
      await mkdir(dirname(shotPath), { recursive: true })
      await writeFile(shotPath, image.toPNG())
    } catch (err) {
      console.error('[dev-automation]', err)
      process.exitCode = 1
    } finally {
      if (shotPath) app.exit(process.exitCode ? 1 : 0)
    }
  })
}
