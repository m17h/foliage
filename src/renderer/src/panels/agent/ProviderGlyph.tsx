/**
 * Neutral glyph for a coding-agent provider: a rounded frame with a prompt
 * chevron and cursor. Deliberately generic (not any company's logo).
 */
export function ProviderGlyph({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden className={className}>
      <rect x="1.25" y="2.25" width="13.5" height="11.5" rx="3" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.75 6.25 6.75 8l-2 1.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 10h2.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
