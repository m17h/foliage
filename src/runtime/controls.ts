/**
 * Loading the project's controls (`controls.json`) when the game boots.
 * A missing file means the defaults; an invalid file means the defaults plus
 * one clear error naming the problem, so the game still plays.
 */
import { CONTROLS_FILE, DEFAULT_CONTROLS, parseControls, type ControlsDoc } from '@shared/controls'

export interface LoadedControls {
  doc: ControlsDoc
  /** Why the file could not be used (the defaults are in effect). */
  error?: string
}

/** Reads and validates controls.json. Never throws. */
export async function loadControls(url: string, fetchFn: typeof fetch = fetch): Promise<LoadedControls> {
  let text: string
  try {
    const response = await fetchFn(url)
    if (!response.ok) await response.body?.cancel().catch(() => undefined)
    if (response.status === 404) return { doc: DEFAULT_CONTROLS }
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    text = await response.text()
  } catch (error) {
    return { doc: DEFAULT_CONTROLS, error: `${CONTROLS_FILE} could not be read (${error instanceof Error ? error.message : String(error)}), so the default controls are used.` }
  }
  const parsed = parseControls(text)
  if (!parsed.ok) {
    return {
      doc: DEFAULT_CONTROLS,
      error: `${CONTROLS_FILE} is not valid, so the default controls are used until it is fixed (on the Controls screen or in the file):\n${parsed.error}`,
    }
  }
  return { doc: parsed.doc }
}
