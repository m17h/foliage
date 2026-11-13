import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/theme.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startEngineRpc } from './engine-rpc/handler'
import { bridge } from './lib/bridge'
import { flushPendingSave, startPersistence } from './store/persistence'
import { agentStore, startAgentEvents } from './store/agent'
import { startPlay } from './play'
import { editorStore } from './store/editor'
import { playStore } from './store/play'
import { projectStore } from './store/project'
import { sceneStore } from './store/scene'

startPersistence()
startEngineRpc()
startAgentEvents()
startPlay()

// The window is closing: write unsaved scene edits before it goes away.
bridge.on('app:closeRequested', () => {
  void flushPendingSave().finally(() => bridge.send('app:closeReady', null))
})

declare global {
  interface Window {
    /** Dev automation hook (see src/main/dev-automation.ts). */
    __ageOpenProject?: (path: string) => Promise<boolean>
    /** Stores, exposed for dev automation (`scripts/shot.mjs --eval`) and debugging. */
    __age?: {
      scene: typeof sceneStore
      editor: typeof editorStore
      project: typeof projectStore
      agent: typeof agentStore
      play: typeof playStore
    }
  }
}
window.__ageOpenProject = (path) => projectStore.getState().open(path)
window.__age = { scene: sceneStore, editor: editorStore, project: projectStore, agent: agentStore, play: playStore }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
