/** Find's "Show me" for the code view (learn/entries/code.ts): opens the code most likely wanted now. */
import { toast } from '@/components/ui'
import { registerOpener } from '@/learn/run'
import { findBehavior, playStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { editorStore } from '@/store/editor'
import { getFileIndex } from '../assets/file-index'
import { entityById } from '../inspector/edit'
import { behaviorCode } from './code-actions'
import { firstCodeFile } from './code-model'
import { openCodeView, openEngineCode } from './code-store'

registerOpener('code-view', () => {
  const { doc, selection } = sceneStore.getState()
  const behaviors = playStore.getState().behaviors
  const names = selection.flatMap((id) => Object.keys(entityById(doc, id)?.components.behaviors ?? {}))
  const sources = names.map((name) => behaviorCode(findBehavior(behaviors, name)?.source, name))
  const files = getFileIndex(useProjectStore.getState().files).all.filter((n) => n.kind === 'file').map((n) => n.path)
  const found = firstCodeFile(sources, files)
  if (!found) {
    toast.info('This game has no code of its own yet', { description: 'Its objects use the engine’s behaviors. Pick one in the Inspector and choose View code on its card.' })
    editorStore.getState().showBottomTab('assets')
    return
  }
  if ('engine' in found) openEngineCode(found.engine)
  else openCodeView(found.path)
})
