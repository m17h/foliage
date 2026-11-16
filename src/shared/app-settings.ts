/**
 * App-wide preferences that belong to the user, not to a project (Settings
 * dialog). Saved by the main process in `<userData>/settings.json`.
 */
export interface AppSettings {
  /**
   * Experimental: Gaussian splats. Off: no way to make or add splats in the
   * menus, Find, Make and Learn, and the AI is not told about them and does
   * not get the splat tools. Projects that already contain splats still open,
   * show and play as before.
   */
  experimentalSplats: boolean
}

export const DEFAULT_APP_SETTINGS: AppSettings = { experimentalSplats: false }

/** Settings from a saved file (anything unknown or malformed falls back to the default). */
export function parseAppSettings(raw: unknown): AppSettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return { experimentalSplats: typeof o.experimentalSplats === 'boolean' ? o.experimentalSplats : DEFAULT_APP_SETTINGS.experimentalSplats }
}
