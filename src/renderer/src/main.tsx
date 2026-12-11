// First: brings localStorage keys saved under the product's old name over before any store reads them.
import './lib/storage-migration'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/theme.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startEngineRpc } from './engine-rpc/handler'
import { bridge } from './lib/bridge'
import { flushPendingSave, onUnsavedEditsReplaced, startPersistence } from './store/persistence'
import { toast } from './components/ui'
import { agentStore, startAgentEvents } from './store/agent'
import { flushConversations } from './store/agent-persist'
import { startAgentNotices } from './panels/agent/notices'
import { startPlay } from './play'
import { controlsStore } from './store/controls'
import { flushControlsSave, startControlsSync } from './store/controls-sync'
import { boardsStore, flushBoardSaves } from './store/boards'
import { startBoardsSync } from './store/boards-sync'
import { flushRigSaves, rigsStore } from './store/rig'
import { startRigSync } from './store/rig-sync'
import { flushPixelSaves, pixelStore } from './store/pixel'
import { startPixelSync } from './store/pixel-sync'
import { flushTerrainSaves, startTerrainSync } from './terrain/store'
import { flushTilemapSaves, startTilemapSync } from './tilemap/store'
import { flushSlidersSave, startSlidersSync } from './sliders/sync'
import { startFiltersSync } from './filters/sync'
import { startBakeSync } from './bake/controller'
import { startUiDocsSync } from './ui-docs/sync'
import { flushUiDocs } from './ui-docs/store'
import { startGameDataSync } from './game-data/sync'
import { flushGameData } from './game-data/store'
import { startWorldBuilding } from './world'
import { installBakeDevHook } from './bake/dev'
import { paletteStore, startPaletteSync } from './palette/store'
import { bakeStore } from './store/bake'
import { shellStore } from './shell/shell-store'
import { useSpriteEditor } from './panels/sprites/editor-store'
import { editorStore } from './store/editor'
import { playStore } from './store/play'
import { projectStore } from './store/project'
import { answerCloseRequest } from './store/close-request'
import { sceneStore } from './store/scene'
import { DEV_HOOKS } from './lib/dev-hooks'
import { characterStore, useNewCharacterDialog } from './panels/character/character-store'
import { useMotionBrowser } from './panels/motion/motion-store'
import { useSequenceView } from './sequences/store'
import { pauseEditDev } from './play/edit/dev'
import { discardExperiment, experimentsStore, moveToExperiment, refreshExperiments, renameExperiment, startExperiments, viewExperiment } from './store/experiments'
import { startHostPage } from './experiments/host-page'

startPersistence()
// A change from disk (Claude, a restore, another program) replaced edits that were not saved yet: say so, and how to get them back.
onUnsavedEditsReplaced(({ undo }) => toast.warning('The scene was changed outside the editor', {
  description: 'It replaced your latest changes, which were not saved yet. Undo brings your version back.',
  action: { label: 'Bring mine back', onClick: undo },
  duration: 12000,
}))
startEngineRpc()
// Before the conversations: they follow the game the experiments belong to.
startExperiments()
startAgentEvents()
// A hidden editor of an experiment (main/experiments/host-main.ts) takes its orders from main.
void bridge.invoke('app:getInfo').then((info) => { if (info.host) startHostPage() }).catch(() => undefined)
startAgentNotices()
startPlay()
startControlsSync()
startBoardsSync()
startRigSync()
startPixelSync()
startTerrainSync()
startTilemapSync()
startSlidersSync()
startFiltersSync()
startBakeSync()
startUiDocsSync()
startGameDataSync()
startWorldBuilding()
// The game palette: built-in tiles and 2D kit things in the game's colors (palette/store.ts).
startPaletteSync()
// Another project: the character open in the editor belonged to the old one.
projectStore.subscribe((state, previous) => {
  if (state.project?.path !== previous.project?.path && characterStore.getState().target) characterStore.getState().close()
})

// The window is closing: write unsaved scene edits before it goes away.
// Unsaved work that is not written automatically (a sprite sheet) asks first; Cancel keeps the window open.
bridge.on('app:closeRequested', () => {
  void answerCloseRequest(
    (channel) => bridge.send(channel, null),
    () => {
      // Fields that save when they lose focus (board cards, inline names) save now.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      return Promise.allSettled([flushPendingSave(), flushControlsSave(), flushBoardSaves(), flushRigSaves(), flushPixelSaves(), flushTerrainSaves(), flushTilemapSaves(), flushSlidersSave(), flushUiDocs(), flushGameData(), flushConversations()])
    },
  )
})

declare global {
  interface Window {
    /** Dev automation hook (see src/main/dev-automation.ts). */
    __foliageOpenProject?: (path: string) => Promise<boolean>
    /** Stores, exposed for dev automation (`scripts/shot.mjs --eval`) and debugging. */
    __foliage?: {
      scene: typeof sceneStore
      editor: typeof editorStore
      project: typeof projectStore
      agent: typeof agentStore
      play: typeof playStore
      controls: typeof controlsStore
      boards: typeof boardsStore
      shell: typeof shellStore
      sprites: typeof useSpriteEditor
      rigs?: typeof rigsStore
      pixel?: typeof pixelStore
      bake?: typeof bakeStore
      characters?: typeof characterStore
      newCharacter?: typeof useNewCharacterDialog
      motion?: typeof useMotionBrowser
      sequences?: typeof useSequenceView
      /** The paused game (play/edit/dev.ts). */
      pauseEdit?: typeof pauseEditDev
      experiments?: typeof experimentsStore & { api: typeof experimentsApi }
      /** The game palette (palette/store.ts). */
      palette?: typeof paletteStore
    }
  }
}
const experimentsApi = { moveToExperiment, viewExperiment, discardExperiment, renameExperiment, refreshExperiments }
if (DEV_HOOKS) {
  window.__foliageOpenProject = (path) => projectStore.getState().open(path)
  window.__foliage = { scene: sceneStore, editor: editorStore, project: projectStore, agent: agentStore, play: playStore, controls: controlsStore, boards: boardsStore, shell: shellStore, sprites: useSpriteEditor, rigs: rigsStore, pixel: pixelStore, bake: bakeStore, characters: characterStore, newCharacter: useNewCharacterDialog, motion: useMotionBrowser, sequences: useSequenceView, pauseEdit: pauseEditDev, experiments: Object.assign(experimentsStore, { api: experimentsApi }), palette: paletteStore }
  installBakeDevHook()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
