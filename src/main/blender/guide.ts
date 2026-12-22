/**
 * What the agent is told about 3D models (Blender), only what is true right
 * now. The system-prompt part is paid for on every turn, so it is a few
 * lines; the helper's full reference is a tool the agent calls once
 * (`blender_reference`).
 */
import type { ProgramStatus } from '../../shared/connections'
import { BLENDER_MIN_VERSION_LABEL, aboutBytes } from '../../shared/blender'

const HOW = `- Call \`mcp__engine__blender_reference\` once before your first script: it documents the \`foliage\` helper every script gets (1 unit = 1 m, model faces -Y in Blender, base on z = 0, \`foliage.export_glb()\`).
- A script sits next to what it makes: \`script_path: "assets/models/<name>.blender.py"\` exports \`assets/models/<name>.glb\`. To change a model, edit that file and run it again with the same script_path (no \`script\`): it replaces that model's files.
- Model this game's own things, a whole family per script so they share materials and detail. Characters built on \`foliage.humanoid()\` play the engine's motion clips (\`search_motion\` list, \`use: true\`). The one-line builders (\`foliage.building\`, \`tree\`, \`kit\`...) make the same models in every game: for quick tests, or when the user asks.
- Check the preview images and facts (size in meters, triangles, clips) it returns and fix what looks wrong or plain. Then place the .glb with a \`model\` component (\`{ "file": "assets/models/<name>.glb", "animation": "<clip>" }\`).`

export function blenderGuide(status: ProgramStatus): string {
  if (!status.enabled) {
    return `## 3D models
The user turned off 3D models for you (Settings → 3D tools). Don't use Blender, not even from the shell. If custom 3D models would help, say they can turn them on there.`
  }
  if (status.state === 'found' && status.install) {
    return `## 3D models (ready)
Foliage's 3D tools (Blender ${status.install.version}) are set up for you: make 3D models (props, scenery, characters with animation clips) with \`mcp__engine__run_blender\`. Never look for Blender, run it from the shell, or ask the user about it.
${HOW}`
  }
  const builtIn = status.builtIn
  if (builtIn && builtIn.state !== 'unavailable' && builtIn.state !== 'ready') {
    const getting = builtIn.state === 'downloading' || builtIn.state === 'installing'
    return `## 3D models (built in, ${getting ? 'downloading now' : 'not downloaded yet'})
Make 3D models (props, scenery, characters with animation clips) with \`mcp__engine__run_blender\`. Foliage's 3D tools (Blender ${builtIn.version}) are built in but not on this computer yet: ${getting ? 'they are downloading, and the call waits for them' : `your first call asks the user to download them (${aboutBytes(builtIn.downloadBytes)}, once), then runs`}. Just make the call when a model helps and wait for it; FBX and OBJ files convert the same way (\`describe_model\`). Never ask the user to install anything, look for Blender or run it from the shell. If they say not now, use the engine's own shapes.
${HOW}`
  }
  if (status.state === 'broken' || status.state === 'too-old') {
    return `## 3D models (Blender installed, but not usable)
${status.problem ?? 'Blender was found but doesn’t start.'} So you can't make 3D models with Blender right now: don't try to run it or fix it yourself. If 3D models would help, tell the user in one sentence what's wrong and that Settings → 3D tools shows the details. Meanwhile use the engine's own shapes.`
  }
  const why = status.problem ?? 'Blender isn’t installed on this computer.'
  return `## 3D models (not available)
${why.replace(/\s+$/, '')} So you can't make 3D models with Blender: don't try, and don't look for it. If the user wants custom 3D models, tell them in one sentence they can install Blender ${BLENDER_MIN_VERSION_LABEL} or newer for free from blender.org and Foliage will find it by itself (Settings → 3D tools shows it); FBX and OBJ models need it too, to become a .glb. Meanwhile use the engine's own shapes.`
}
