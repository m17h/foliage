/** Files written into a freshly created project. */
import { buildProjectAgentsFile } from '@shared/agent-guide'
import {
  PROJECT_FORMAT,
  PROJECT_MANIFEST_FILE,
  PROJECT_VERSION,
  type ProjectManifest,
  type ProjectTemplate,
} from '@shared/project'
import { createEmptyScene, serializeScene, stringifyPretty, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'

const MAIN_SCENE = 'scenes/main.scene.json'

function starterScene(): SceneDoc {
  let doc = createEmptyScene('Main')
  const add = (...args: Parameters<typeof createEntity>) => {
    doc = addEntity(doc, createEntity(...args))
  }

  add('camera', {
    id: 'main-camera',
    name: 'Main Camera',
    transform: { position: [0, 2.5, 7], rotation: [-14, 0, 0], scale: [1, 1, 1] },
  })
  add('directional-light', { id: 'sun', name: 'Sun' })
  add('plane', {
    id: 'ground',
    name: 'Ground',
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [20, 1, 20] },
    components: {
      mesh: {
        shape: 'plane',
        color: '#3a3f4a',
        metalness: 0,
        roughness: 0.9,
        castShadow: false,
        receiveShadow: true,
      },
    },
  })
  add('box', {
    id: 'cube',
    name: 'Cube',
    transform: { position: [0, 0.5, 0], rotation: [0, 30, 0], scale: [1, 1, 1] },
    components: {
      mesh: {
        shape: 'box',
        color: '#6e7bff',
        metalness: 0.1,
        roughness: 0.45,
        castShadow: true,
        receiveShadow: true,
      },
    },
  })
  return doc
}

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
  const scene = template === 'starter-3d' ? starterScene() : createEmptyScene('Main')

  return new Map([
    [PROJECT_MANIFEST_FILE, stringifyPretty(manifest)],
    [MAIN_SCENE, serializeScene(scene)],
    ['assets/.gitkeep', ''],
    ['AGENTS.md', buildProjectAgentsFile(name)],
    // Claude Code reads CLAUDE.md; point it at the shared agent instructions.
    ['CLAUDE.md', '@AGENTS.md\n'],
    ['.gitignore', GITIGNORE],
  ])
}
