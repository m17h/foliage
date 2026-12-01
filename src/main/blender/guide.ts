/**
 * What the agent is told about Blender, only what is true right now. The
 * system-prompt part is paid for on every turn, so it is a few lines; the
 * helper's full reference is a tool the agent calls once (`blender_reference`).
 */
import type { ProgramStatus } from '../../shared/connections'
import { BLENDER_MIN_VERSION_LABEL } from '../../shared/blender'

export function blenderGuide(status: ProgramStatus): string {
  if (!status.enabled) {
    return `## Blender
The user turned Blender off for you (Settings → Connections). Don't use Blender, not even from the shell. If custom 3D models would help, say they can turn it on there.`
  }
  if (status.state === 'found' && status.install) {
    return `## Blender (installed, ready)
Blender ${status.install.version} is set up for you: make 3D models (props, scenery, characters with animation clips) with \`mcp__engine__run_blender\`. Never look for Blender, run it from the shell, or ask the user about it.
- Call \`mcp__engine__blender_reference\` once before your first script: it documents the \`foliage\` helper every script gets (1 unit = 1 m, model faces -Y in Blender, base on z = 0, \`foliage.export_glb()\`).
- One script per model, next to it: \`script_path: "assets/models/<name>.blender.py"\` exports \`assets/models/<name>.glb\`. To change a model, edit that file and run it again with the same script_path (no \`script\`): it replaces that model's files.
- Ready-made first: \`foliage.character(...)\`, \`building\`, \`tree\`, props and \`foliage.kit([...])\` (many models in one run) make style-matched models from a few options; characters use the engine's skeleton, so motion clips play on them (\`search_motion\` list, \`use: true\`).
- Check the preview images and facts (size in meters, triangles, clips) it returns and fix what looks wrong. Then place the .glb with a \`model\` component (\`{ "file": "assets/models/<name>.glb", "animation": "<clip>" }\`).`
  }
  if (status.state === 'broken' || status.state === 'too-old') {
    return `## Blender (installed, but not usable)
${status.problem ?? 'Blender was found but doesn’t start.'} So you can't make 3D models with Blender right now: don't try to run it or fix it yourself. If 3D models would help, tell the user in one sentence what's wrong and that Settings → Connections shows the details. Meanwhile use the engine's own shapes.`
  }
  const why = status.problem ?? 'Blender isn’t installed on this computer.'
  return `## Blender (not available)
${why.replace(/\s+$/, '')} So you can't make 3D models with Blender: don't try, and don't look for it. If the user wants custom 3D models, tell them in one sentence they can install Blender ${BLENDER_MIN_VERSION_LABEL} or newer for free from blender.org and the engine will find it by itself (nothing to set up; Settings → Connections shows it); FBX and OBJ models need it too, to become a .glb. Meanwhile use the engine's own shapes.`
}
