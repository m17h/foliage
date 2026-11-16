/**
 * Gaussian splats in Make and Find: plain data. The pictures and the
 * `splat-walk` guided flow's opener are registered by `splats/make` when the
 * editor starts (previews.ts, SplatDialogs.tsx).
 */
import { howTosChanged, registerHowTos, type HowTo } from '../howto'
import { onSplatsEnabled, splatsEnabled } from '@/lib/app-settings'

/** Splats are experimental: shown only while Settings › Experimental › Gaussian splats is on. */
const hidden = () => !splatsEnabled()

export const SPLAT_HOWTOS: HowTo[] = ([
  {
    id: 'world.splat-walk',
    group: 'world',
    modes: ['3d'],
    title: 'A place to walk around in, from a splat',
    sentence: 'Bring in a scanned or generated place, make it solid, and walk your character through it, step by step.',
    where: 'Make › A place to walk around in, from a splat',
    asks: ['walk around a scan', 'walk in a splat', 'play in a 3d scan', 'make a level from a scan', 'walk around my room', 'explore a photo', 'game in a real place', 'walk in a gaussian splat', 'scan to game', 'make a splat playable'],
    keywords: 'splat gaussian 3dgs scan walk level playable explore',
    make: { open: 'splat-walk' },
    ask: 'Make the splat in this scene a place I can walk around in: check it is upright with view_splat, make it a level, put the hero at a clear spot and play it.',
    preview: { kind: 'drawn', id: 'splat-walk' },
    since: '2026-11-15',
  },
  {
    id: 'world.splat',
    group: 'world',
    modes: ['3d'],
    title: 'A splat world',
    sentence: 'A photographic place or object made of soft points, from a .ply, .spz or .splat file: drop it in and it shows as captured.',
    where: 'Add › Splat…',
    asks: ['gaussian splat', 'gaussian splatting', '3d gaussian', 'splat', 'import a splat', 'ply file', 'spz file', 'polycam', 'luma', 'scaniverse', 'kiri engine', 'postshot', 'point cloud', '3dgs'],
    keywords: 'splat gaussian 3dgs ply spz ksplat sog scan capture photoreal',
    make: { add: 'splat' },
    ask: 'Add the splat file in my project to the scene, check it stands upright with view_splat, and make it a level I can walk in.',
    preview: { kind: 'drawn', id: 'splat-world' },
    since: '2026-11-15',
  },
  {
    id: 'world.splat-photos',
    // Experimental: found by asking (Find), not on the Make screen. Importing a ready-made splat is the main road.
    modes: ['3d'],
    title: 'A splat from photos (experimental)',
    sentence: 'Experimental: it looks right from where the photos were taken, but smears and shows thin dark streaks from elsewhere; for a good-looking place, import a splat made by a capture app (PLY, SPZ, SOG).',
    where: 'Find › Splat from photos…',
    asks: ['3d scan', 'scan my room', 'scan my house', 'photogrammetry', 'nerf', 'photos to 3d', 'video to 3d', 'scan an object', 'make a splat from photos', 'turn my video into a world', 'capture a real place', 'reality capture'],
    keywords: 'photogrammetry nerf scan photos video brush colmap train capture real',
    make: { command: 'splat.fromPhotos' },
    ask: 'Make a splat from the photos in my project folder (say which), at Good quality, and tell me when it is ready.',
    preview: { kind: 'drawn', id: 'splat-photos' },
    since: '2026-11-15',
  },
  {
    id: 'world.splat-scene',
    // Not on the Make screen: found by asking (Find), as an expert's tool for vistas and backgrounds.
    modes: ['3d'],
    title: 'A splat from my scene',
    sentence: 'Turn objects or the whole scene into one splat: the look and light kept, far lighter to draw, for vistas and backgrounds.',
    where: 'An object’s menu › Turn into a splat…',
    asks: ['turn into a splat', 'bake the scene', 'make the scene lighter', 'background vista', 'too many objects', 'scene is slow', 'merge into one', 'distant background', 'optimize the scene', 'splat my scene'],
    keywords: 'splat bake vista background optimize merge lighter performance',
    make: { command: 'splat.sceneInto' },
    ask: 'Turn the buildings and trees far from the player into one splat for the background, keep the near ones as they are, and show me before and after.',
    preview: { kind: 'drawn', id: 'splat-scene' },
    since: '2026-11-15',
  },
  {
    id: 'world.splat-prompt',
    group: 'world',
    modes: ['3d'],
    title: 'A world from a prompt',
    sentence: 'Describe a place or give a picture and World Labs makes it as a walkable splat; uses your own World Labs account.',
    where: 'Find › World from a prompt…',
    asks: ['world model', 'generate a world', 'text to world', 'ai world', 'world labs', 'marble', 'image to 3d world', 'panorama to world', 'make a world from a picture', 'generate a level from text'],
    keywords: 'worldlabs marble generate world prompt text image panorama ai',
    make: { command: 'splat.fromPrompt' },
    ask: 'Make a world from a prompt with World Labs: a quiet mossy temple courtyard at dusk. Tell me what it will cost first.',
    preview: { kind: 'drawn', id: 'splat-prompt' },
    since: '2026-11-15',
  },
] satisfies HowTo[]).map((entry) => ({ ...entry, hidden }))

registerHowTos(SPLAT_HOWTOS)
onSplatsEnabled(() => howTosChanged())
