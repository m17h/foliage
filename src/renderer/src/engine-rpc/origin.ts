/**
 * Who started a change made through an engine handler: the agent (a tool
 * call) or the user (a button that reuses the same handler, such as "Make a
 * layered character" or the Pixel Studio's generators). Screens label
 * changes by it ("The AI changed…" only for the agent's). The mark is on the
 * params object, so a tool call can never claim to be the user's.
 *
 *   await rigHandlers['rig.create'](byUser({ ... }))
 */
const fromUser = new WeakSet<object>()

/** Marks a handler call as the user's own action. Returns the same params. */
export function byUser<T extends object>(params: T): T {
  fromUser.add(params)
  return params
}

export function originOf(params: object | null | undefined): 'user' | 'ai' {
  return params && fromUser.has(params) ? 'user' : 'ai'
}

/** An undo label: "AI: …" for the agent's changes, the plain summary (capitalized) for the user's. */
export function originLabel(params: object | null | undefined, summary: string): string {
  const text = summary.slice(0, 120)
  return originOf(params) === 'ai' ? `AI: ${text}` : text.charAt(0).toUpperCase() + text.slice(1)
}
