/**
 * Links from error text to the code view: a `file:line` place that is a file
 * of the open project opens it there (the Console's "where" line, stack
 * traces, build problems). Places in the engine or libraries stay plain text.
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '../assets/file-index'
import { linkLocations } from './code-model'
import { openCodeView } from './code-store'

/** Whether `file` (project-relative) is a file of the open project. */
export function useProjectFileExists(): (file: string) => boolean {
  const files = useProjectStore((s) => s.files)
  const index = getFileIndex(files)
  return (file: string) => index.byPath.get(file)?.kind === 'file'
}

const linkClass = 'rounded-sm underline decoration-fg-faint underline-offset-2 hover:text-fg hover:decoration-fg-subtle'

/** `children` as a link to `file` at `line` when it is a project file; plain otherwise. */
export function CodeLink({ file, line, className, children }: { file: string; line?: number; className?: string; children: ReactNode }) {
  const exists = useProjectFileExists()
  if (!exists(file)) return <span className={className}>{children}</span>
  return (
    <button
      type="button"
      title={`Show the code${line ? ` at line ${line}` : ''}`}
      onClick={(event) => {
        event.stopPropagation()
        openCodeView(file, { line })
      }}
      className={cn(linkClass, 'text-left', className)}
    >
      {children}
    </button>
  )
}

/** Text with every project `file:line` in it as a link (stack traces, build output). */
export function LinkedText({ text }: { text: string }) {
  const exists = useProjectFileExists()
  return (
    <>
      {linkLocations(text, exists).map((part, i) =>
        part.link ? (
          <button
            key={i}
            type="button"
            title={`Show the code${part.link.line ? ` at line ${part.link.line}` : ''}`}
            onClick={(event) => {
              event.stopPropagation()
              openCodeView(part.link!.file, { line: part.link!.line })
            }}
            className={cn(linkClass, 'text-fg-muted')}
          >
            {part.text}
          </button>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  )
}
