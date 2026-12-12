import { bridge } from '@/lib/bridge'
import { getViewportHandle } from '@/viewport/handle'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { playStore } from '@/store/play'

/** Optional small local thumbnail. A missing viewport, changing document,
 * failed GPU read or expired checkpoint must never stop a reply or a save. */
export async function saveHistoryPicture(id: string): Promise<boolean> {
  try {
    const view = getViewportHandle()
    if (!view || playStore.getState().status !== 'stopped') return false
    const project = projectStore.getState().project?.path
    const { doc, savedDoc, savedText, path, fileError } = sceneStore.getState()
    if (!project || !doc || savedDoc !== doc || !path || fileError || !savedText || savedText.length > 2_097_152) return false
    const picture = await view.capture(224)
    if (!picture || sceneStore.getState().doc !== doc) return false
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(savedText))
    const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
    const image = 'data:' + picture.mimeType + ';base64,' + picture.base64
    return await bridge.invoke('agent:historyPicture', project, id, hash, { scene: path, image })
  } catch { return false }
}
