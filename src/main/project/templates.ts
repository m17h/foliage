/**
 * The files a new project starts with: a bare template (3D or 2D game, set up
 * but empty) or a copy of a demo game. Both are a set of project-relative
 * paths -> content (text, or bytes for images) that `materializeProject` in
 * the service writes to disk.
 */
import { PROJECT_UPGRADE_LEVEL } from '@shared/project-upgrades'
import { ENGINE_GUIDE_FILE, buildProjectAgentsFile } from '@shared/agent-guide'
import { engineGuideFileText } from '../agent/guide-file'
import { PROJECT_TSCONFIG, projectTsconfigText } from '../game/type-check'
import { parseBoard, serializeBoard } from '@shared/board'
import { CONTROLS_FILE, DEFAULT_CONTROLS, serializeControls } from '@shared/controls'
import { PALETTE_FILE, presetDoc } from '@shared/kit2d/palette'
import { DEMO_IDS, type DemoId } from '@shared/demos'
import { readDemoFiles } from './demo-files'
import {
  PROJECT_FORMAT,
  PROJECT_MANIFEST_FILE,
  PROJECT_VERSION,
  type ProjectManifest,
  type ProjectTemplate,
} from '@shared/project'
import { parseScene, serializeScene, stringifyPretty } from '@shared/scene'
import { isUiDocPath, parseUiDoc, serializeUiDoc } from '@shared/ui-doc/format'
// Template scenes live in src/templates as real files (demo games: demo-files.ts).
import scene3dSource from '../../templates/3d/scenes/main.scene.json?raw'
import scene2dSource from '../../templates/2d/scenes/main.scene.json?raw'

export type ProjectFiles = Map<string, string | Uint8Array>

const MAIN_SCENE = 'scenes/main.scene.json'

const TEMPLATE_SCENES: Record<ProjectTemplate, string> = { '3d': scene3dSource, '2d': scene2dSource }

const GITIGNORE = `node_modules/
build/
dist/
.foliage/types/
.DS_Store
Thumbs.db
`

/** A scene shipped with the engine, validated and written in the canonical format. */
function canonicalScene(source: string, origin: string): string {
  const parsed = parseScene(source)
  if (!parsed.ok) throw new Error(`The scene of ${origin} is invalid: ${parsed.error}`)
  return serializeScene(parsed.doc)
}

/** A plan board shipped with the engine, validated and written in the canonical format. */
function canonicalBoard(source: string, origin: string): string {
  const parsed = parseBoard(source)
  if (!parsed.ok || parsed.warnings.length) throw new Error(`The plan board of ${origin} is invalid: ${parsed.ok ? parsed.warnings.join(' ') : parsed.error}`)
  return serializeBoard(parsed.doc)
}

/** A UI document (menu, HUD panel, screen) shipped with the engine, validated and written in the canonical format. */
function canonicalUiDoc(source: string, origin: string): string {
  const parsed = parseUiDoc(source)
  if (!parsed.ok || parsed.warnings.length) throw new Error(`A UI document of ${origin} is invalid: ${parsed.ok ? parsed.warnings.join(' ') : parsed.error}`)
  return serializeUiDoc(parsed.doc)
}

/** What every project has: the manifest, the default controls and the agent instructions, plus `content`. */
function assembleProject(name: string, content: Iterable<[string, string | Uint8Array]>): ProjectFiles {
  const manifest: ProjectManifest = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name,
    mainScene: MAIN_SCENE,
    // Made now: it has every upgrade, so its behaviors follow today's defaults (shared/project-upgrades.ts).
    upgrades: PROJECT_UPGRADE_LEVEL,
  }
  return new Map<string, string | Uint8Array>([
    [PROJECT_MANIFEST_FILE, stringifyPretty(manifest)],
    // The default controls, written out so users and agents can see and change them. A demo may bring its own.
    [CONTROLS_FILE, serializeControls(DEFAULT_CONTROLS)],
    ...content,
    ['AGENTS.md', buildProjectAgentsFile(name)],
    // The full engine reference, for agents working outside the editor (kept current on open).
    [ENGINE_GUIDE_FILE, engineGuideFileText()],
    // Claude Code reads CLAUDE.md; point it at the shared agent instructions.
    ['CLAUDE.md', '@AGENTS.md\n'],
    // Type checking with the engine's types (written into .foliage/types/ when the project opens).
    [PROJECT_TSCONFIG, projectTsconfigText()],
    ['.gitignore', GITIGNORE],
  ])
}

/**
 * A bare project for a 3D or 2D game: one main scene with a camera and a
 * light, the default controls and empty `behaviors/` and `assets/` folders.
 * No game content, code, images or plan board.
 */
export function buildTemplateFiles(name: string, template: ProjectTemplate): ProjectFiles {
  return assembleProject(name, [
    [MAIN_SCENE, canonicalScene(TEMPLATE_SCENES[template], `the ${template.toUpperCase()} template`)],
    // Empty folders, kept so users and agents see where things go.
    ['behaviors/.gitkeep', ''],
    ['assets/.gitkeep', ''],
    // The game palette: built-in tiles and 2D kit things drawn with the crafted ground art, in the kit's
    // colors until the game gets its own (Game palette, or Claude's set_environment palette).
    [PALETTE_FILE, `${JSON.stringify(presetDoc('kit'), null, 2)}
`],
  ])
}

/** A copy of a demo game, named `name`: everything in src/demos/<demo>/ except its card preview. */
export function buildDemoFiles(name: string, demo: DemoId): ProjectFiles {
  if (!(DEMO_IDS as readonly string[]).includes(demo)) throw new Error(`Unknown demo "${demo}".`)
  const content = readDemoFiles(demo).map(([path, file]): [string, string | Uint8Array] => {
    if (typeof file !== 'string') return [path, file]
    if (path.endsWith('.scene.json')) return [path, canonicalScene(file, `the ${demo} demo`)]
    if (path.endsWith('.board.json')) return [path, canonicalBoard(file, `the ${demo} demo`)]
    return [path, isUiDocPath(path) ? canonicalUiDoc(file, `the ${demo} demo`) : file]
  })
  if (!content.some(([path]) => path === MAIN_SCENE)) throw new Error(`The ${demo} demo has no ${MAIN_SCENE}.`)
  if (!content.some(([path]) => path.startsWith('assets/'))) content.push(['assets/.gitkeep', ''])
  return assembleProject(name, content.sort(([a], [b]) => a.localeCompare(b)))
}
