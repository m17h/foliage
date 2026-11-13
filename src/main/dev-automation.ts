/**
 * Development-only automation driven by environment variables. Used by
 * `scripts/shot.mjs` to take screenshots of the running app:
 *
 *   AGE_SHOT           absolute path of a PNG to write; the app then quits
 *   AGE_SHOT_DELAY     milliseconds to wait before capturing (default 2500)
 *   AGE_SHOT_SIZE      window content size as "WIDTHxHEIGHT"
 *   AGE_OPEN_PROJECT   absolute path of a project folder to open after load
 *   AGE_CREATE_SAMPLE  when set, create the project at AGE_OPEN_PROJECT first, from AGE_DEMO or
 *                      AGE_TEMPLATE (default: the ring-runner demo)
 *   AGE_DEMO           demo copied by AGE_CREATE_SAMPLE (ring-runner, lantern-hollow)
 *   AGE_TEMPLATE       bare template for AGE_CREATE_SAMPLE (3d, 2d) when AGE_DEMO is not set
 *   AGE_DEFAULT_PARENT_DIR  absolute folder used instead of Documents/Agentic Projects for new
 *                      projects and demo copies (read by the project service)
 *   AGE_ENGINE_CALLS   JSON array of [method, params] Engine RPC calls (the agent tool path)
 *                      made after the eval; results go into the eval JSON as "__engine",
 *                      images are saved as <shot>-<n>.jpg|png
 *   AGE_METRICS        when set, adds the app's processes and their CPU use (measured over
 *                      one second after the eval finished) to the eval JSON as "__processes"
 *   AGE_CLOSE_EVAL     after the eval: closes the window the way its close button does, waits
 *                      AGE_SHOT_DELAY, then evaluates this JavaScript (if the window is still
 *                      open) and adds its value to the eval JSON as "__afterClose"
 *   AGE_EVAL           JavaScript evaluated in the page once the project is open; when it
 *                      evaluates to a value (or a promise of one), its JSON is written next
 *                      to the screenshot as <shot>.json (and printed when there is no shot)
 */
import { app, type BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { EngineRpcMethod } from '@shared/engine-rpc'
import type { DemoId } from '@shared/demos'
import type { ProjectTemplate } from '@shared/project'
import { invokeEngine } from './engine-rpc'
import { closeProject, copyDemo, createProject } from './project/service'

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
          const target = { name: basename(projectPath), parentDir: dirname(projectPath) }
          const template = process.env.AGE_TEMPLATE as ProjectTemplate | undefined
          const demo = (process.env.AGE_DEMO as DemoId | undefined) || (template ? null : 'ring-runner')
          const created = demo ? await copyDemo(demo, target) : await createProject({ ...target, template: template! })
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
        let result: unknown = await window.webContents.executeJavaScript(evalCode, true)
        if (process.env.AGE_ENGINE_CALLS) {
          const calls = JSON.parse(process.env.AGE_ENGINE_CALLS) as Array<[EngineRpcMethod, unknown]>
          const engine: unknown[] = []
          for (const [index, [method, params]] of calls.entries()) {
            const started = Date.now()
            try {
              const value = await invokeEngine(method, params as never) as unknown
              const image = value as { base64?: unknown; mimeType?: string }
              if (shotPath && image && typeof image.base64 === 'string') {
                const file = `${shotPath.replace(/.png$/i, '')}-${index}.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`
                await writeFile(file, Buffer.from(image.base64, 'base64'))
                engine.push({ method, ms: Date.now() - started, result: { ...image, base64: undefined, file } })
              } else engine.push({ method, ms: Date.now() - started, result: value })
            } catch (err) {
              engine.push({ method, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) })
            }
          }
          result = { ...(result && typeof result === 'object' ? result : { value: result }), __engine: engine }
        }
        if (process.env.AGE_METRICS && result && typeof result === 'object') {
          app.getAppMetrics()
          await sleep(1000)
          const processes = app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name, cpu: Math.round(m.cpu.percentCPUUsage) }))
          result = { ...result, __processes: processes }
        }
        if (process.env.AGE_CLOSE_EVAL) {
          window.close()
          await sleep(Number(process.env.AGE_SHOT_DELAY ?? 2500))
          const after: unknown = window.isDestroyed() ? 'window closed' : await window.webContents.executeJavaScript(process.env.AGE_CLOSE_EVAL, true)
          result = { ...(result && typeof result === 'object' ? result : { value: result }), __afterClose: after }
        }
        if (result !== undefined) {
          const json = JSON.stringify(result, null, 2)
          if (shotPath) {
            await mkdir(dirname(shotPath), { recursive: true })
            await writeFile(shotPath.replace(/.png$/i, '') + '.json', json)
          } else console.log(`[eval] ${json}`)
        }
      }
      if (!shotPath || window.isDestroyed()) return
      await sleep(Number(process.env.AGE_SHOT_DELAY ?? 2500))
      const image = await window.webContents.capturePage()
      await mkdir(dirname(shotPath), { recursive: true })
      await writeFile(shotPath, image.toPNG())
    } catch (err) {
      console.error('[dev-automation]', err)
      if (shotPath) await writeFile(shotPath.replace(/.png$/i, '') + '.json', JSON.stringify({ automationError: String(err) })).catch(() => undefined)
      process.exitCode = 1
    } finally {
      if (shotPath) app.exit(process.exitCode ? 1 : 0)
    }
  })
}
