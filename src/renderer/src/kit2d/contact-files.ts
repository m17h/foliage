/**
 * Pictures of the whole 2D kit for the AI (engine_reference("kit2d") points
 * at them): while a 2D scene is open, contact sheets of every item in each
 * look and view are written to `.foliage/kit2d/<look>-<view>.png` once per
 * kit version, one item per idle moment so the editor never stalls.
 */
import { useEffect } from 'react'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { bytesToBase64 } from '@shared/pixel/base64'
import { encodePng } from '@shared/pixel/png'
import { contactSheet, grassBackground } from '@shared/kit2d/contact'
import { itemsForView, kitStill, viewForGravity, type KitLookId, type KitView } from '@shared/kit2d/catalog'
import { KIT2D_SHEETS_DIR, KIT2D_VERSION } from '@shared/kit2d/reference'

const idle = () => new Promise<void>((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 200 }) : setTimeout(resolve, 16)))

let running: string | null = null

async function writeSheets(project: string, first: { look: KitLookId; view: KitView }): Promise<void> {
  if (running === project) return
  running = project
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
      const items = []
      for (const def of itemsForView(view)) {
        await idle()
        if (useProjectStore.getState().project?.path !== project) return
        items.push({ def, sheet: kitStill({ look, view, id: def.id }) })
      }
      const image = contactSheet(items, { look, view, background: grassBackground(look === 'rich' ? 32 : 16), width: look === 'rich' ? 1400 : 760, title: `2D kit: ${look} look, ${view === 'top' ? 'top-down' : 'side'} view (ids under each item)` })
      await bridge.invoke('project:writeBytes', `${KIT2D_SHEETS_DIR}/${key}.png`, bytesToBase64(encodePng(image as never)))
    }
    await bridge.invoke('project:writeFile', stampPath, JSON.stringify({ version: KIT2D_VERSION, sheets: [...done].map((k) => `${k}.png`) }, null, 2))
  } catch {
    // Pictures for the AI are a convenience: a failure leaves them for the next time.
  } finally {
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
