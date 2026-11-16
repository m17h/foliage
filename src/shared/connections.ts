/**
 * Connections: optional things outside the engine that the agent can use.
 * They are per user, never per project (nothing about them is written into a
 * project folder), and never required: the engine's own tools come first.
 * There are two kinds, each first-class with its own fields:
 *
 * - Online services (`CONNECTIONS`, kind "service"), such as AI art
 *   generators: off until the user adds their own account token. The renderer
 *   only ever learns whether a token is saved and a masked hint of it; the
 *   token stays in the main process.
 * - Programs on this computer (`PROGRAMS`, kind "program"), such as Blender:
 *   no account and no token. The engine finds an installation by itself (the
 *   user may pick one instead) and offers it to the agent while it works.
 *
 * Adding one is a local change: an entry here and its adapter in
 * `src/main/connections/` (services) or its own module (programs, e.g.
 * `src/main/blender/`), listed in `src/main/connections/index.ts`.
 */

export const CONNECTION_IDS = ['pixellab', 'worldlabs'] as const
export type ConnectionId = (typeof CONNECTION_IDS)[number]

/** An online service reached with the user's own account token. */
export interface ConnectionInfo {
  kind: 'service'
  id: ConnectionId
  /** Display name, e.g. "PixelLab". */
  name: string
  /** What it is for, in one plain sentence. */
  purpose: string
  /** What the user needs before connecting. */
  needs: string
  /** What it costs, in general terms (no prices: they change and are the service's to state). */
  cost: string
  /** How it reaches the agent, in one plain sentence. */
  howItConnects: string
  /** Name of the token field in the service's own words. */
  tokenLabel: string
  /** Page where the user finds their token (opened in the browser). */
  tokenUrl: string
  /** The service's home page. */
  homeUrl: string
  /** Prefix of the agent tool names this connection provides, e.g. "mcp__pixellab__". */
  toolPrefix: string
}

export const CONNECTIONS: readonly ConnectionInfo[] = [
  {
    kind: 'service',
    id: 'pixellab',
    name: 'PixelLab',
    purpose:
      'An AI pixel art service: the agent can ask it for detailed characters seen from 4 or 8 sides, their animations, tilesets and props.',
    needs: 'A PixelLab account of your own and its API token.',
    cost: 'Uses your PixelLab credits or plan generations. Checking your balance and fetching finished art is free.',
    howItConnects: 'The agent reaches PixelLab through its official tool server, using your token.',
    tokenLabel: 'API token',
    tokenUrl: 'https://www.pixellab.ai/mcp',
    homeUrl: 'https://www.pixellab.ai',
    toolPrefix: 'mcp__pixellab__',
  },
  {
    kind: 'service',
    id: 'worldlabs',
    name: 'World Labs',
    purpose:
      'Makes a whole 3D world from a sentence, a photo, several photos or a panorama (Marble): it comes into your project as a splat you can walk around in, with its collision.',
    needs: 'A World Labs account of your own and an API key from its platform.',
    cost: 'Each world uses your World Labs credits (Marble Plus uses more). The engine asks before every world it makes.',
    howItConnects: 'The engine sends your request to World Labs with your key and brings the finished world into the project.',
    tokenLabel: 'API key',
    tokenUrl: 'https://platform.worldlabs.ai/api-keys',
    homeUrl: 'https://platform.worldlabs.ai',
    toolPrefix: 'mcp__worldlabs__',
  },
]

export function connectionInfo(id: ConnectionId): ConnectionInfo {
  const info = CONNECTIONS.find((c) => c.id === id)
  if (!info) throw new Error(`Unknown connection: ${id}`)
  return info
}

export function isConnectionId(value: unknown): value is ConnectionId {
  return typeof value === 'string' && (CONNECTION_IDS as readonly string[]).includes(value)
}

// --- programs on this computer ------------------------------------------------------

export const PROGRAM_IDS = ['blender', 'brush', 'colmap'] as const
export type ProgramId = (typeof PROGRAM_IDS)[number]

/** A program installed on the user's computer that the agent can run. */
export interface ProgramInfo {
  kind: 'program'
  id: ProgramId
  /** Display name, e.g. "Blender". */
  name: string
  /** What the agent uses it for, in one plain sentence. */
  purpose: string
  /** What the user needs. */
  needs: string
  /** What it costs. */
  cost: string
  /** How the engine uses it, in one plain sentence. */
  howItConnects: string
  /** Where to get it (opened in the browser). */
  downloadUrl: string
  homeUrl: string
  /** Oldest supported version, e.g. "4.2". */
  minVersion: string
  /** Agent tools that run the program (they ask for consent). */
  tools: readonly string[]
  /** What "Let the AI use it" means, one sentence (default: makes 3D models). */
  aiUse?: string
  /** Has the "Ask before running" setting (default true). */
  askable?: boolean
  /** Foliage can get and keep its own copy (src/main/splat/managed.ts). */
  managed?: boolean
}

export const PROGRAMS: readonly ProgramInfo[] = [
  {
    kind: 'program',
    id: 'blender',
    name: 'Blender',
    purpose: 'The free 3D modeling program: the agent can use it to build 3D models and animations for your game, ready to drag into the world.',
    needs: 'Blender 4.2 or newer installed on this computer. The engine finds it by itself.',
    cost: 'Free. Runs on your computer; nothing is sent anywhere.',
    howItConnects: 'The agent writes a Blender script; the engine runs it in the background and saves the model and the script in your project.',
    downloadUrl: 'https://www.blender.org/download/',
    homeUrl: 'https://www.blender.org',
    minVersion: '4.2',
    tools: ['mcp__engine__run_blender'],
  },
  {
    kind: 'program',
    id: 'brush',
    name: 'Brush',
    purpose: 'Trains splats from your photos or a video on this computer’s graphics card: “Splat from photos…” and the AI use it.',
    needs: 'Brush (free, Apache 2.0) unpacked anywhere on this computer. The engine finds it by itself, or choose it here.',
    cost: 'Free. Runs on your computer; nothing is sent anywhere.',
    howItConnects: 'The engine runs Brush in the background on your photos and puts the finished splat in your project.',
    downloadUrl: 'https://github.com/ArthurBrussee/brush/releases',
    homeUrl: 'https://github.com/ArthurBrussee/brush',
    minVersion: '0.2',
    tools: [],
    aiUse: 'The AI can turn photos or a video into a splat when you ask.',
    askable: false,
    managed: true,
  },
  {
    kind: 'program',
    id: 'colmap',
    name: 'COLMAP',
    purpose: 'Works out where each photo was taken from, which Brush needs before it can train. Only used for photos without camera data.',
    needs: 'COLMAP (free, BSD) installed on this computer. The engine finds it by itself, or choose it here.',
    cost: 'Free. Runs on your computer; nothing is sent anywhere.',
    howItConnects: 'The engine runs COLMAP on your photos before Brush trains.',
    downloadUrl: 'https://github.com/colmap/colmap/releases',
    homeUrl: 'https://colmap.github.io',
    minVersion: '3.6',
    tools: [],
    aiUse: 'Used with Brush when the AI or you make a splat from photos.',
    askable: false,
    managed: true,
  },
]

export function programInfo(id: ProgramId): ProgramInfo {
  const info = PROGRAMS.find((p) => p.id === id)
  if (!info) throw new Error(`Unknown program: ${id}`)
  return info
}

export function isProgramId(value: unknown): value is ProgramId {
  return typeof value === 'string' && (PROGRAM_IDS as readonly string[]).includes(value)
}

/** The program a tool runs, if any. */
export function programForTool(toolName: string): ProgramInfo | null {
  return PROGRAMS.find((p) => p.tools.includes(toolName)) ?? null
}

/**
 * Where the program stands on this computer:
 * found (ready), not-found, broken (found but it doesn't start or answer),
 * too-old (only versions older than `minVersion`), checking.
 */
export type ProgramState = 'checking' | 'found' | 'not-found' | 'broken' | 'too-old'

export interface ProgramInstall {
  /** The executable that is run. */
  path: string
  /** As the program reports it, e.g. "4.5.3 LTS". */
  version: string
  parts: [number, number, number]
  /** Where it was found, e.g. "registry", "path", "choice". */
  source: string
}

export interface ProgramCandidate {
  path: string
  version: string | null
  source: string
  usable: boolean
  problem: string | null
}

export interface ProgramStatus {
  id: ProgramId
  state: ProgramState
  /** What runs use; null unless `state` is "found". */
  install: ProgramInstall | null
  /** Plain sentence for the user when something is wrong; null when fine. */
  problem: string | null
  /** The installation the user picked instead of automatic detection; null when automatic. */
  choice: string | null
  /** Every installation looked at in the last full check, best first. */
  candidates: ProgramCandidate[]
  /** The agent gets the program's tools. */
  enabled: boolean
  /** "Edit automatically" asks before the first run in each conversation. Off by default: runs don't ask ("Ask first" always asks; "Full auto" never does). */
  askBeforeRunning: boolean
  /** Epoch milliseconds of the last full check; null when never. */
  checkedAt: number | null
}

export interface ProgramOptions {
  enabled?: boolean
  askBeforeRunning?: boolean
}

/** The connection whose agent tools include `toolName`, if any. */
export function connectionForTool(toolName: string): ConnectionInfo | null {
  return CONNECTIONS.find((c) => toolName.startsWith(c.toolPrefix)) ?? null
}

/** Result of the last check of a saved token. */
export type ConnectionCheckState =
  /** Not checked since it was saved or since the app started. */
  | 'unchecked'
  | 'checking'
  | 'ok'
  /** The service refused the token (wrong, expired or revoked). */
  | 'rejected'
  /** The service could not be reached (offline, blocked, timed out). */
  | 'offline'
  /** The service answered with something unexpected. */
  | 'error'

export interface ConnectionCheck {
  state: ConnectionCheckState
  /** Epoch milliseconds of the last finished check; null when never. */
  at: number | null
  /** Plain sentence for the user when something is wrong; null when fine. */
  message: string | null
  /** Plain balance summary when the check succeeded, e.g. "$10.50 credit · 450 of 2,000 generations left". */
  balance: string | null
}

export interface ConnectionStatus {
  id: ConnectionId
  /** A token is saved. */
  connected: boolean
  /** The agent gets this connection's tools. Only meaningful when connected. */
  enabled: boolean
  /**
   * Ask before every call that spends credits, whatever the agent's permission
   * mode. On by default; when off, "Edit automatically" and "Full auto" can
   * spend without asking ("Ask first" always asks).
   */
  askBeforeSpending: boolean
  /** Masked end of the saved token, e.g. "••••3f9a"; null when not connected. */
  hint: string | null
  check: ConnectionCheck
  /** The saved token could not be read back (for example after an operating system account change). */
  unreadable: boolean
}

export interface ConnectionsState {
  /** The operating system can encrypt saved tokens. Without it nothing is saved. */
  secureStorage: boolean
  /** Why secure storage is unavailable, in plain words; null when it is available. */
  secureStorageProblem: string | null
  connections: ConnectionStatus[]
  /** Programs on this computer. */
  programs: ProgramStatus[]
}

export interface ConnectionOptions {
  enabled?: boolean
  askBeforeSpending?: boolean
}

/** Attached to an approval request when the call goes to a connection. */
export interface AgentConnectionNotice {
  connection: ConnectionId | ProgramId
  /** Display name of the service, e.g. "PixelLab". */
  service: string
  /** What the call does, e.g. "Create character". */
  action: string
  /** What is being made, from the agent's description; null when not given. */
  subject: string | null
  /** The call may use the user's credits. */
  spends: boolean
  /** The call changes the user's account library (deletes, renames) without spending. */
  changesLibrary: boolean
  /** Rough cost from the service's published price list, e.g. "about 2 generations"; null when unknown. */
  estimate: string | null
  /** Present when the call runs a program on this computer (it can do anything a command can). */
  program?: AgentProgramNotice
}

export interface AgentProgramNotice {
  /** e.g. "Blender 4.5.3 LTS". */
  runs: string
  /** Project-relative script file. */
  scriptPath: string | null
  /** The script text sent with the call; null when the saved file is re-run as it is. */
  script: string | null
  /** Project files opened or imported first. */
  inputs: string[]
}

/** Longest token accepted from a paste. */
export const MAX_TOKEN_LENGTH = 512
