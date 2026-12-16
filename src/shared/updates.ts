/** Foliage's own updates (main/updates): published as releases of its GitHub repository. */
export const RELEASES = { owner: 'm17h', repo: 'foliage' } as const
export const RELEASES_URL = `https://github.com/${RELEASES.owner}/${RELEASES.repo}/releases`

export interface UpdateState {
  /** The version that is running. */
  version: string
  /** `install`: Foliage downloads and installs it; `page`: the user gets it from the release's page (macOS, until the app is signed); `none`: a development copy. */
  how: 'install' | 'page' | 'none'
  /** `current`: checked, nothing newer. `ready`: downloaded, installs when the user restarts. */
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing'
  /** The newer version, from `available` on. */
  latest: { version: string; /** ISO date. */ date: string | null; /** Bytes to download. */ size: number | null } | null
  /** While downloading, 0 to 100. */
  percent: number
  /** What went wrong last, in plain words. The automatic check fails silently. */
  error: string | null
  /** When the last successful check ended (ms). */
  checkedAt: number | null
}

/** The page that says what a version changed. */
export const releasePage = (version: string): string => `${RELEASES_URL}/tag/v${version}`
