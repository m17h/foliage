/**
 * Making splats in the command table (shell/commands.ts), so the object
 * menu, Find (Mod+K) and the Make screen open the same dialogs.
 */
import type { Command } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { openSplatDialog } from './store'

const in3dWorld = () => shellStore.getState().screen === 'world' && playStore.getState().status === 'stopped' && sceneStore.getState().doc?.mode === '3d'

export type SplatMakeCommand = Command & { keywords?: string }

export const SPLAT_MAKE_COMMANDS = {
  'splat.turnInto': {
    label: 'Turn into a splat…',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat bake vista background optimize lighter one object',
    enabled: () => in3dWorld() && sceneStore.getState().selection.length > 0,
    run: () => openSplatDialog('turn', [...sceneStore.getState().selection]),
  },
  'splat.sceneInto': {
    label: 'Turn the scene into a splat…',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat whole scene bake vista background',
    enabled: in3dWorld,
    run: () => openSplatDialog('turn', []),
  },
  'splat.fromPhotos': {
    label: 'Splat from photos (experimental)…',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat photogrammetry 3d scan scan my room video photos nerf capture brush colmap polycam luma',
    enabled: in3dWorld,
    run: () => openSplatDialog('photos'),
  },
  'splat.fromPrompt': {
    label: 'World from a prompt…',
    category: 'Tools',
    editor: true,
    keywords: 'world labs marble generate world ai world model splat text to 3d image to world panorama',
    enabled: in3dWorld,
    run: () => openSplatDialog('prompt'),
  },
} satisfies Record<string, SplatMakeCommand>
