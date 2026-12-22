import { useEffect, useState } from 'react'
import { Textarea } from '@/components/ui'

/** A field for a piece of code (CSS, a shader): it lands on leaving the field or Ctrl+Enter, Escape goes back. */
export function CodeInput({ value, label, placeholder, onCommit }: { value: string; label: string; placeholder?: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <Textarea
      aria-label={label}
      className="w-full"
      mono
      maxRows={14}
      spellCheck={false}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== value) onCommit(draft) }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') setDraft(value)
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.blur()
      }}
      data-ui-consume-escape=""
    />
  )
}
