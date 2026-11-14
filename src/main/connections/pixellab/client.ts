/**
 * Checking a PixelLab token from the main process with the cheapest call the
 * API offers: `GET /v2/balance` (read-only, free). Documented response:
 * `{ credits: { type: "usd", usd: 10.5 }, subscription: { type: "generations",
 * status: "active", plan: "Tier 2: Pixel Artisan", generations: 450, total: 2000 } }`;
 * 401 means "Invalid API token".
 *
 * Results are plain sentences for the user. Nothing returned or thrown here
 * contains the token.
 */
import type { ConnectionCheck } from '../../../shared/connections'
import type { PixelLabEndpoints } from './endpoints'

export type Fetch = typeof fetch

export const CHECK_TIMEOUT_MS = 12_000

interface Balance {
  credits?: { usd?: unknown }
  subscription?: { status?: unknown; plan?: unknown; generations?: unknown; total?: unknown }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "$10.50 credit · 450 of 2,000 generations left (Tier 2: Pixel Artisan)". */
export function describeBalance(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null
  const balance = raw as Balance
  const parts: string[] = []
  const usd = typeof balance.credits?.usd === 'number' && Number.isFinite(balance.credits.usd) ? balance.credits.usd : null
  const sub = balance.subscription
  const status = typeof sub?.status === 'string' ? sub.status : null
  const left = typeof sub?.generations === 'number' && Number.isFinite(sub.generations) ? Math.max(0, Math.floor(sub.generations)) : null
  const total = typeof sub?.total === 'number' && Number.isFinite(sub.total) ? Math.max(0, Math.floor(sub.total)) : null
  const plan = typeof sub?.plan === 'string' && sub.plan.trim() ? sub.plan.trim().slice(0, 60) : null
  if (usd !== null) parts.push(`$${usd.toFixed(2)} credit`)
  if (status && status !== 'none' && status !== 'expired' && left !== null) {
    parts.push(total ? `${left.toLocaleString('en-US')} of ${plural(total, 'generation', 'generations')} left` : `${plural(left, 'generation', 'generations')} left`)
  } else if (status === 'expired') {
    parts.push('plan expired')
  }
  if (!parts.length) return null
  const label = parts.join(' · ')
  return plan && status !== 'none' ? `${label} (${status === 'trial' ? 'trial' : plan})` : label
}

/** Checks a token. Never throws. */
export async function checkPixelLabToken(token: string, endpoints: PixelLabEndpoints, fetchImpl: Fetch = fetch, now = Date.now): Promise<ConnectionCheck> {
  const done = (state: ConnectionCheck['state'], message: string | null, balance: string | null = null): ConnectionCheck =>
    ({ state, at: now(), message, balance })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetchImpl(`${endpoints.apiBase}/balance`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    return done('offline', controller.signal.aborted
      ? 'PixelLab didn’t answer in time. Check your internet connection and try again.'
      : 'Couldn’t reach PixelLab. Check your internet connection and try again.')
  }
  try {
    if (response.status === 401 || response.status === 403) {
      return done('rejected', 'PixelLab didn’t accept this token. It may be mistyped, expired or revoked: copy a fresh one from your PixelLab account.')
    }
    if (response.status === 429) return done('error', 'PixelLab is busy right now (too many requests). Try again in a minute.')
    if (response.status >= 500) return done('error', `PixelLab had a problem on their side (error ${response.status}). Try again later.`)
    if (!response.ok) return done('error', `PixelLab answered with an unexpected error (${response.status}).`)
    let body: unknown
    try { body = await response.json() } catch { return done('error', 'PixelLab sent an answer the app couldn’t read.') }
    const balance = describeBalance(body)
    return done('ok', null, balance)
  } catch {
    return done('offline', 'The connection to PixelLab dropped. Try again.')
  } finally {
    clearTimeout(timer)
  }
}
