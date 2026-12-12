import { previewChoices } from '@shared/reply-choices'
import { same } from '@shared/experiments/merge'
import type { ReplyFile, ReplyField } from '@shared/reply-review'
import { useAgentStore } from '@/store/agent'
import { experimentOfThread, threadInView, useExperiments } from '@/store/experiments'
import { useProjectStore } from '@/store/project'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'

async function revision(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

/** The review is a snapshot. Bind the preview to the saved scene and re-read
 * the checkpoint pair, ownership and disk revision immediately before commit. */
export async function applyReplyChoices(thread: string, item: string, file: ReplyFile, fields: ReadonlySet<ReplyField>, active: () => boolean) {
  const { doc, savedText } = useSceneStore.getState()
  const project = useProjectStore.getState().project
  const stale = 'The scene or reply changed. Refresh the review and choose again.'
  const ready = () => {
    const s = useSceneStore.getState()
    const p = useProjectStore.getState()
    const e = useExperiments.getState()
    return active() && project && project === p.project && !p.busy && s.doc === doc && s.path === file.path &&
      s.savedText === savedText && s.savedDoc === doc && !s.gestureBase && !s.fileError &&
      !e.switching && !e.viewing && !experimentOfThread(thread) && threadInView(thread) &&
      usePlayStore.getState().status === 'stopped' && !useAgentStore.getState().threads.some(t => t.running || t.finishing)
  }
  if (!doc || !savedText || !ready() || await revision(savedText) !== file.revision || !ready()) return stale
  const fresh = await useAgentStore.getState().reviewReply(thread, item)
  if (!fresh.ok) return fresh.error
  const checked = fresh.value.files.find(f => f.path === file.path)
  if (!checked || checked.revision !== file.revision || checked.conflict || !ready()) return stale
  const available = checked.parts.flatMap(p => p.fields).filter(f => f.choice)
  const selected = new Set(available.filter(f => [...fields].some(prev => same(prev.choice, f.choice))))
  if (selected.size !== fields.size) return stale
  const next = previewChoices(doc, checked, selected)
  if (!next || !ready()) return stale
  useSceneStore.getState().commit('Reject selected AI changes', () => next)
  return null
}
