/** Files written into a freshly created project. */
import { buildProjectAgentsFile } from '@shared/agent-guide'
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

const MAIN_SCENE = 'scenes/main.scene.json'

/** Starter 3D: a third-person character, pushable boxes, a ramp and rings to collect. */
function starterScene(): string {
  const parsed = parseScene(starterSceneSource)
  if (!parsed.ok) throw new Error(`The starter scene template is invalid: ${parsed.error}`)
  return serializeScene(parsed.doc)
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

/** Returns project-relative path -> file content for a template. */
export function buildTemplateFiles(name: string, template: ProjectTemplate): Map<string, string> {
  const manifest: ProjectManifest = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name,
    mainScene: MAIN_SCENE,
  }
  const starter = template === 'starter-3d'
  const scene = starter ? starterScene() : serializeScene(createEmptyScene('Main'))

  return new Map([
    [PROJECT_MANIFEST_FILE, stringifyPretty(manifest)],
    [MAIN_SCENE, scene],
    ...(starter ? [...STARTER_BEHAVIORS] : []),
    ['assets/.gitkeep', ''],
    ['AGENTS.md', buildProjectAgentsFile(name)],
    // Claude Code reads CLAUDE.md; point it at the shared agent instructions.
    ['CLAUDE.md', '@AGENTS.md\n'],
    ['.gitignore', GITIGNORE],
  ])
}
