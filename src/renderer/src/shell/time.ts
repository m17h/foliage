const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "just now", "5 minutes ago", "yesterday", "3 weeks ago", then a date. */
export function relativeTime(epochMs: number, now = Date.now()): string {
  const delta = now - epochMs
  if (delta < MINUTE) return 'just now'
  if (delta < HOUR) return rtf.format(-Math.floor(delta / MINUTE), 'minute')
  if (delta < DAY) return rtf.format(-Math.floor(delta / HOUR), 'hour')
  if (delta < 7 * DAY) return rtf.format(-Math.floor(delta / DAY), 'day')
  if (delta < 30 * DAY) return rtf.format(-Math.floor(delta / (7 * DAY)), 'week')
  return dateFormat.format(epochMs)
}
