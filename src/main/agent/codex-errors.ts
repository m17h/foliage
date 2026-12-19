/** Reduce server errors to fixed advice at the protocol boundary. Raw error
 * bodies may contain account details, paths or a URL with credentials. */
const advice = {
  session: 'Codex needs a new sign-in. Open AI accounts, sign in with ChatGPT and check the account again.',
  workspace: 'Codex is unavailable for this ChatGPT workspace. Check your workspace access or ask its administrator to enable Codex.',
  usage: 'Codex usage is currently limited. Check your ChatGPT usage and wait for the limit to reset before trying again.',
  rate: 'Codex is receiving too many requests. Wait a moment before trying again.',
  outdated: 'Your Codex is out of date, so Foliage cannot use it yet. Update the Codex CLI (with npm: `npm install -g @openai/codex@latest`), then send your message again.',
}

export class CodexAccessError extends Error {
  constructor(kind: keyof typeof advice) { super(advice[kind]) }
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

export function codexAccessError(raw: unknown): CodexAccessError | undefined {
  const data = field(raw, 'data')
  const info = field(raw, 'codexErrorInfo') ?? field(data, 'codexErrorInfo')
  const status = field(field(info, 'httpConnectionFailed'), 'httpStatusCode') ??
    field(field(info, 'responseStreamConnectionFailed'), 'httpStatusCode') ?? field(data, 'httpStatusCode')
  const code = field(data, 'code') ?? field(raw, 'code')
  const text = field(raw, 'message')
  const message = typeof text === 'string' ? text.slice(0, 2048) : ''
  if (info === 'usageLimitExceeded' || code === 'usage_limit_reached' || /\busage limit (?:has been )?(?:exceeded|reached)\b/i.test(message)) return new CodexAccessError('usage')
  if (code === 'workspace_deactivated' || code === 'workspace_not_found' ||
      /\bworkspace (?:is |has been )?(?:deactivated|disabled|unavailable|not found)\b|\bcodex (?:is )?(?:not enabled|disabled|unavailable|not available) (?:in|for) (?:this|your) workspace\b/i.test(message)) return new CodexAccessError('workspace')
  if (info === 'unauthorized' || status === 401 || code === 'token_expired' || code === 'refresh_token_expired' ||
      /\b(?:session|access token|refresh token) (?:has )?expired\b/i.test(message)) return new CodexAccessError('session')
  if (status === 429 || code === 'rate_limit_exceeded') return new CodexAccessError('rate')
  // An older Codex does not know a request or field this Foliage sends (JSON-RPC "method not found",
  // or serde's "unknown variant/field" in an invalid request).
  if (code === -32601 || ((code === -32600 || code === -32602) && /\bunknown (?:variant|field|method)\b/i.test(message))) return new CodexAccessError('outdated')
  return undefined
}
