// First: brings localStorage keys saved under the product's old name over before any store reads them.
import './lib/storage-migration'
// Before anything listens for resizes.
import './play/picture-quiet'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/theme.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startEngineRpc } from './engine-rpc/handler'
import { bridge } from './lib/bridge'
import { onUnsavedEditsReplaced, startPersistence } from './store/persistence'
import { describeUnsaved, flushEditorSaves, unsavedDocuments } from './store/flush-editor'
import { toast } from './components/ui'
import { agentStore, startAgentEvents } from './store/agent'
import { flushConversations } from './store/agent-persist'
import { startDraftKeeping } from './panels/agent/lib/draft-keep'
import './tags/kinds'
import { useAgentUi } from './panels/agent/lib/ui-store'
import * as tagsDev from './tags/draft'
import { startPointMode } from './tags/point/point-mode'
import { startAgentNotices } from './panels/agent/notices'
import { startPlay } from './play'
import { controlsStore } from './store/controls'
import { startControlsSync } from './store/controls-sync'
import { boardsStore } from './store/boards'
import { startBoardsSync } from './store/boards-sync'
import { rigsStore } from './store/rig'
import { startRigSync } from './store/rig-sync'
import { pixelStore } from './store/pixel'
import { startPixelSync } from './store/pixel-sync'
import { startTerrainSync } from './terrain/store'
import { startTilemapSync } from './tilemap/store'
import { startReach } from './play/reach'
import { startSlidersSync } from './sliders/sync'
import { startFiltersSync } from './filters/sync'
import { startBakeSync } from './bake/controller'
import { startUiDocsSync } from './ui-docs/sync'
import { startGameDataSync } from './game-data/sync'
import { startSoundFiles } from './sounds-page/sync'
import { songsSettled, startSongs, useSongs } from './music/service'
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
startDraftKeeping()
// Before the view listens to the pointer: a click that points at something never selects it.
startPointMode()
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
startReach()
startSlidersSync()
startFiltersSync()
startBakeSync()
startUiDocsSync()
startGameDataSync()
startSoundFiles()
startSongs()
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
  // A blur can itself start a write. Keep the window alive until those
  // writes (including retries) have actually finished.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  sceneStore.getState().endGesture('Edit')
  void answerCloseRequest(
    (channel) => bridge.send(channel, null),
    async () => {
      const [report] = await Promise.all([flushEditorSaves(), flushConversations()])
      if (!report.ok) toast.error('The project is still open', { description: describeUnsaved(report) })
      return report.ok
    },
    unsavedDocuments().length > 0,
  ).catch((error: unknown) => toast.error('The project is still open', { description: String(error) }))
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
      agentUi: typeof useAgentUi
      tags: typeof tagsDev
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
      /** Every song's render (music/service.ts), and whether all were looked at and none is being made. */
      songs?: typeof useSongs & { settled: typeof songsSettled }
    }
  }
}
const experimentsApi = { moveToExperiment, viewExperiment, discardExperiment, renameExperiment, refreshExperiments }
if (DEV_HOOKS) {
  window.__foliageOpenProject = (path) => projectStore.getState().open(path)
  window.__foliage = { scene: sceneStore, editor: editorStore, project: projectStore, agent: agentStore, agentUi: useAgentUi, tags: tagsDev, play: playStore, controls: controlsStore, boards: boardsStore, shell: shellStore, sprites: useSpriteEditor, rigs: rigsStore, pixel: pixelStore, bake: bakeStore, characters: characterStore, newCharacter: useNewCharacterDialog, motion: useMotionBrowser, sequences: useSequenceView, pauseEdit: pauseEditDev, experiments: Object.assign(experimentsStore, { api: experimentsApi }), palette: paletteStore, songs: Object.assign(useSongs, { settled: songsSettled }) }
  installBakeDevHook()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
