/** Files written into a freshly created project. */
import { ENGINE_GUIDE_FILE, buildEngineGuideFile, buildProjectAgentsFile } from '@shared/agent-guide'
import { createBoard, parseBoard, serializeBoard } from '@shared/board'
import { CONTROLS_FILE, DEFAULT_CONTROLS, serializeControls } from '@shared/controls'
import {
  PROJECT_FORMAT,
  PROJECT_MANIFEST_FILE,
  PROJECT_VERSION,
  type ProjectManifest,
  type ProjectTemplate,
} from '@shared/project'
import { createEmptyScene, parseScene, serializeScene, stringifyPretty } from '@shared/scene'
// The starter's game code lives in src/templates as real, type-checked files.
import collectibleSource from '../../templates/starter-3d/behaviors/Collectible.ts?raw'
import followCameraSource from '../../templates/starter-3d/behaviors/FollowCamera.ts?raw'
import playerControllerSource from '../../templates/starter-3d/behaviors/PlayerController.ts?raw'
import scoreDisplaySource from '../../templates/starter-3d/behaviors/ScoreDisplay.ts?raw'
import starterSceneSource from '../../templates/starter-3d/scenes/main.scene.json?raw'
import starter2dSceneSource from '../../templates/starter-2d/scenes/main.scene.json?raw'
import starterBoardSource from '../../templates/starter-3d/boards/game-plan.board.json?raw'
import starter2dBoardSource from '../../templates/starter-2d/boards/game-plan.board.json?raw'

// Starter 2D: behaviors and sprite sheets as text, images as data URLs (written out as binary files).
const STARTER_2D_ROOT = '../../templates/starter-2d/'
const starter2dText = import.meta.glob<string>(['../../templates/starter-2d/behaviors/*.ts', '../../templates/starter-2d/assets/**/*.json'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
const starter2dImages = import.meta.glob<string>('../../templates/starter-2d/assets/**/*.png', { query: '?inline', import: 'default', eager: true })

const MAIN_SCENE = 'scenes/main.scene.json'
/** Every new project gets a plan board describing what the template already does, with ideas for next steps. */
const PLAN_BOARD = 'boards/game-plan.board.json'

/** A template's plan board, validated and written in the canonical format. */
function templateBoard(template: ProjectTemplate): string {
  if (template === 'empty') {
    const board = createBoard('Game plan', 'Your game’s plan: story, quests, systems and places, one idea per card. The AI reads it, builds what you pick and marks what it made.')
    board.cards = [
      { id: 'my-game', title: 'What is my game about?', text: 'Who does the player play, where, and what do they try to do?', status: 'idea', kind: 'story' },
      { id: 'first-thing', title: 'The first thing to build', text: 'Something small you can play right away: moving around, one goal.', status: 'idea', kind: 'task' },
    ]
    board.arrows = [{ from: 'my-game', to: 'first-thing' }]
    return serializeBoard(board)
  }
  const parsed = parseBoard(template === 'starter-2d' ? starter2dBoardSource : starterBoardSource)
  if (!parsed.ok || parsed.warnings.length) throw new Error(`The starter board template is invalid: ${parsed.ok ? parsed.warnings.join(' ') : parsed.error}`)
  return serializeBoard(parsed.doc)
}

/** A template's scene, validated and written in the canonical format. */
function templateScene(source: string): string {
  const parsed = parseScene(source)
  if (!parsed.ok) throw new Error(`The starter scene template is invalid: ${parsed.error}`)
  return serializeScene(parsed.doc)
}

/** Bytes of a base64 data URL. */
function dataUrlBytes(url: string): Uint8Array {
  return Uint8Array.from(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
}

/** Starter 2D: a side-view platformer with lit pixel art, gems to collect and a 3D portal. */
function starter2dFiles(): [string, string | Uint8Array][] {
  const files: [string, string | Uint8Array][] = []
  for (const [key, text] of Object.entries(starter2dText)) files.push([key.slice(STARTER_2D_ROOT.length), text])
  for (const [key, url] of Object.entries(starter2dImages)) files.push([key.slice(STARTER_2D_ROOT.length), dataUrlBytes(url)])
  return files.sort(([a], [b]) => a.localeCompare(b))
}

const STARTER_BEHAVIORS: ReadonlyMap<string, string> = new Map([
  ['behaviors/PlayerController.ts', playerControllerSource],
  ['behaviors/FollowCamera.ts', followCameraSource],
  ['behaviors/Collectible.ts', collectibleSource],
  ['behaviors/ScoreDisplay.ts', scoreDisplaySource],
])

const GITIGNORE = `node_modules/
build/
dist/
.DS_Store
Thumbs.db
`

/** Returns project-relative path -> file content (text, or bytes for images) for a template. */
export function buildTemplateFiles(name: string, template: ProjectTemplate): Map<string, string | Uint8Array> {
  const manifest: ProjectManifest = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name,
    mainScene: MAIN_SCENE,
  }
  const starter = template === 'starter-3d'
  const starter2d = template === 'starter-2d'
  const scene = starter
    ? templateScene(starterSceneSource)
    : starter2d
      ? templateScene(starter2dSceneSource)
      : serializeScene(createEmptyScene('Main'))

  return new Map<string, string | Uint8Array>([
    [PROJECT_MANIFEST_FILE, stringifyPretty(manifest)],
    [MAIN_SCENE, scene],
    ...(starter ? [...STARTER_BEHAVIORS] : []),
    ...(starter2d ? starter2dFiles() : [['assets/.gitkeep', ''] as [string, string]]),
    // The default controls, written out so users and agents can see and change them.
    [CONTROLS_FILE, serializeControls(DEFAULT_CONTROLS)],
    [PLAN_BOARD, templateBoard(template)],
    ['AGENTS.md', buildProjectAgentsFile(name)],
    // The full engine reference, for agents working outside the editor (kept current on open).
    [ENGINE_GUIDE_FILE, buildEngineGuideFile()],
    // Claude Code reads CLAUDE.md; point it at the shared agent instructions.
    ['CLAUDE.md', '@AGENTS.md\n'],
    ['.gitignore', GITIGNORE],
  ])
}
