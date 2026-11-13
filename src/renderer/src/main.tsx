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
import { controlsStore } from './store/controls'
import { flushControlsSave, startControlsSync } from './store/controls-sync'
import { boardsStore, flushBoardSaves } from './store/boards'
import { startBoardsSync } from './store/boards-sync'
import { shellStore } from './shell/shell-store'
import { useSpriteEditor } from './panels/sprites/editor-store'
import { editorStore } from './store/editor'
import { playStore } from './store/play'
import { projectStore } from './store/project'
import { answerCloseRequest } from './store/close-request'
import { sceneStore } from './store/scene'
import { DEV_HOOKS } from './lib/dev-hooks'

startPersistence()
startEngineRpc()
startAgentEvents()
startPlay()
startControlsSync()
startBoardsSync()

// The window is closing: write unsaved scene edits before it goes away.
// Unsaved work that is not written automatically (a sprite sheet) asks first; Cancel keeps the window open.
bridge.on('app:closeRequested', () => {
  void answerCloseRequest(
    (channel) => bridge.send(channel, null),
    () => {
      // Fields that save when they lose focus (board cards, inline names) save now.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      return Promise.allSettled([flushPendingSave(), flushControlsSave(), flushBoardSaves()])
    },
  )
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
      controls: typeof controlsStore
      boards: typeof boardsStore
      shell: typeof shellStore
      sprites: typeof useSpriteEditor
    }
  }
}
if (DEV_HOOKS) {
  window.__ageOpenProject = (path) => projectStore.getState().open(path)
  window.__age = { scene: sceneStore, editor: editorStore, project: projectStore, agent: agentStore, play: playStore, controls: controlsStore, boards: boardsStore, shell: shellStore, sprites: useSpriteEditor }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
