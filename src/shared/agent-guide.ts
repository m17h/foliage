/**
 * Reference text handed to coding agents: written into new projects as
 * AGENTS.md and appended to the agent's system prompt by the agent host.
 * Keep it accurate to `scene.ts` — agents treat it as the spec.
 */
import { PROJECT_MANIFEST_FILE } from './project'
import { ENTITY_PRESETS } from './scene-ops'
import { LIGHT_KINDS, MESH_SHAPES, SCENE_FORMAT, SCENE_VERSION } from './scene'

export const SCENE_FORMAT_GUIDE = `## Scene files

Scenes are JSON files ending in \`.scene.json\`. The editor watches them: when
you save a scene file the viewport updates immediately, and edits the user
makes in the editor are written back to the same file. Always re-read a scene
file before editing it, because the user may have changed it.

\`\`\`json
{
  "format": "${SCENE_FORMAT}",
  "version": ${SCENE_VERSION},
  "name": "Main",
  "environment": {
    "background": "#15171c",
    "ambientColor": "#ffffff",
    "ambientIntensity": 0.35
  },
  "entities": [
    {
      "id": "player",
      "name": "Player",
      "parent": null,
      "enabled": true,
      "transform": {
        "position": [0, 1, 0],
        "rotation": [0, 45, 0],
        "scale": [1, 1, 1]
      },
      "components": {
        "mesh": { "shape": "capsule", "color": "#4f8cff" },
        "health": { "max": 100 }
      }
    }
  ]
}
\`\`\`

Rules:

- Units are meters, **Y is up**, the coordinate system is right-handed
  (-Z is forward). \`rotation\` is XYZ Euler angles in **degrees**.
- \`entities\` is a flat list. Hierarchy comes from \`parent\` (an entity id, or
  \`null\` for root). Sibling order is the order in the array. Transforms are
  local to the parent.
- \`id\` must be unique in the scene and stable; other data refers to it. Any
  non-empty string works — prefer short readable ids for important entities.
- Every field except \`id\` has a default, so minimal entities are valid.
- Colors are hex strings (\`"#rrggbb"\`).

Built-in components:

- \`mesh\`: \`shape\` (${MESH_SHAPES.map((s) => `\`${s}\``).join(', ')}), \`color\`,
  \`metalness\` 0-1, \`roughness\` 0-1, \`castShadow\`, \`receiveShadow\`.
  Primitives are 1 unit in size and centered on their origin (a \`plane\` is a
  1x1 quad lying flat on XZ; scale it to make ground).
- \`light\`: \`kind\` (${LIGHT_KINDS.map((s) => `\`${s}\``).join(', ')}), \`color\`, \`intensity\`,
  \`range\` (point/spot), \`angle\` (spot: the full cone angle in degrees),
  \`castShadow\`. Directional and spot lights shine along the entity's local
  -Z axis. Intensities are physically based: roughly 1-3 for a directional
  sun, 5-50 for point and spot lights a few meters from what they light.
- \`camera\`: \`projection\` (\`perspective\` | \`orthographic\`), \`fov\`,
  \`orthoSize\`, \`near\`, \`far\`. Cameras look along local -Z.

Any other key under \`components\` is preserved exactly as written. Use this
for game data (health, speed, tags, script references, ...).`

export const ENGINE_TOOLS_GUIDE = `## Working inside the engine

You are running inside Agentic Game Engine, an AI-first game editor. The user
is looking at a live 3D viewport of the open scene next to this conversation.

You have two ways to change the scene; use whichever fits:

1. **Engine tools** (\`mcp__engine__*\`) act on the live editor: describe the
   scene, create/update/delete entities, change the selection, and capture a
   screenshot of the viewport. Changes appear instantly and the user can undo
   them. Prefer these for small, targeted scene edits and whenever you want to
   see the result (\`capture_viewport\`).
2. **Editing scene files** directly is better for large or bulk changes.

Entity presets for \`create_entity\`: ${ENTITY_PRESETS.map((p) => `\`${p}\``).join(', ')}.

After visual changes, capture the viewport to check your work when it
matters. Keep replies short: the user can see the scene.`

export const PROJECT_LAYOUT_GUIDE = `## Project layout

- \`${PROJECT_MANIFEST_FILE}\` — project manifest (name, main scene).
- \`scenes/\` — scene files (\`*.scene.json\`).
- \`assets/\` — models, textures, audio and other source assets.
- Game code can live anywhere in the project, in any language.`

/** Content of the AGENTS.md written into new projects. */
export function buildProjectAgentsFile(projectName: string): string {
  return `# ${projectName}

This is an Agentic Game Engine project. It is built and edited by coding
agents working alongside the user in the engine's editor.

${PROJECT_LAYOUT_GUIDE}

${SCENE_FORMAT_GUIDE}
`
}
