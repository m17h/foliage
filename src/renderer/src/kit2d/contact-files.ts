/**
 * Pictures of the whole 2D kit for the AI (engine_reference("kit2d") points
 * at them): while a 2D scene is open, contact sheets of every item in each
 * look and view are written to `.foliage/kit2d/<look>-<view>.png` once per
 * kit version, drawn in a worker (contact.worker.ts) so the editor never stalls.
 */
import { useEffect } from 'react'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { viewForGravity, type KitLookId, type KitView } from '@shared/kit2d/catalog'
import { KIT2D_SHEETS_DIR, KIT2D_VERSION } from '@shared/kit2d/reference'

/** One sheet as PNG (base64), from the worker; throws when it could not be drawn. */
function drawSheet(worker: Worker, sheet: { look: KitLookId; view: KitView }): Promise<string> {
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ png: string | null }>) => (event.data.png ? resolve(event.data.png) : reject(new Error('The sheet could not be drawn.')))
    worker.onerror = () => reject(new Error('The worker could not start.'))
    worker.postMessage(sheet)
  })
}

let running: string | null = null

async function writeSheets(project: string, first: { look: KitLookId; view: KitView }): Promise<void> {
  if (running === project) return
  running = project
  let worker: Worker | null = null
  try {
    const stampPath = `${KIT2D_SHEETS_DIR}/kit.json`
    const stamp = await readProjectText(stampPath).catch(() => null)
    if (stamp && (JSON.parse(stamp) as { version?: number }).version === KIT2D_VERSION) return
    const all: { look: KitLookId; view: KitView }[] = [first, ...(['rich', 'classic'] as const).flatMap((look) => (['top', 'side'] as const).map((view) => ({ look, view })))]
    const done = new Set<string>()
    for (const { look, view } of all) {
      const key = `${look}-${view}`
      if (done.has(key)) continue
      done.add(key)
      worker ??= new Worker(new URL('./contact.worker.ts', import.meta.url), { type: 'module', name: 'kit2d-contact' })
      const png = await drawSheet(worker, { look, view })
      if (useProjectStore.getState().project?.path !== project) return
      await bridge.invoke('project:writeBytes', `${KIT2D_SHEETS_DIR}/${key}.png`, png)
    }
    await bridge.invoke('project:writeFile', stampPath, JSON.stringify({ version: KIT2D_VERSION, sheets: [...done].map((k) => `${k}.png`) }, null, 2))
  } catch {
    // Pictures for the AI are a convenience: a failure leaves them for the next time.
  } finally {
    worker?.terminate()
    running = null
  }
}

/** Writes the kit's contact sheets in the background while a 2D scene is open. */
export function useKitContactFiles(): void {
  const project = useProjectStore((s) => s.project?.path ?? null)
  const mode = useSceneStore((s) => s.doc?.mode)
  const gravity = useSceneStore((s) => s.doc?.gravity.join(','))
  useEffect(() => {
    if (!project || mode !== '2d') return
    const view = viewForGravity((gravity ?? '0,0,0').split(',').map(Number))
    const timer = setTimeout(() => void writeSheets(project, { look: 'rich', view }), 4000)
    return () => clearTimeout(timer)
  }, [project, mode, gravity])
}
