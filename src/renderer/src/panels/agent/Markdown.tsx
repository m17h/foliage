/**
 * Assistant markdown. Text is split into top-level blocks and each block is a
 * memoized renderer keyed by its source, so while a message streams only the
 * last (growing) block is re-parsed per frame; finished blocks never are.
 */
import { memo, useMemo } from 'react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CopyButton } from './CopyButton'
import { TagChip } from '@/tags/TagChip'
import { isPointer, pointedAt } from '@/tags/pointed-at'

// --- block splitting ---------------------------------------------------------

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/**
 * Splits markdown at blank lines that separate independent top-level blocks.
 * Never splits inside fenced code, and keeps indented continuations (list item
 * paragraphs, nested content) with the block they belong to.
 */
export function splitBlocks(text: string): string[] {
  const lines = text.split('\n')
  const blocks: string[] = []
  let current: string[] = []
  let fence: string | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (fence) {
      current.push(line)
      const close = FENCE.exec(line)
      if (close && close[1]!.startsWith(fence) && line.trim() === close[1]) fence = null
      continue
    }
    const open = FENCE.exec(line)
    if (open) {
      fence = open[1]!.slice(0, 3)
      current.push(line)
      continue
    }
    if (line.trim() === '') {
      // Find the next non-blank line to decide whether this blank line ends the block.
      let j = i + 1
      while (j < lines.length && lines[j]!.trim() === '') j++
      const next = lines[j]
      const continues = next !== undefined && /^\s/.test(next)
      if (!continues && current.length) {
        blocks.push(current.join('\n'))
        current = []
        i = j - 1
        continue
      }
    }
    current.push(line)
  }
  if (current.length) blocks.push(current.join('\n'))
  return blocks
}

// --- rendering ---------------------------------------------------------------

type MdNode = { type: string; value?: string; children?: MdNode[] }

/** Raw HTML is never rendered: it is shown as the literal text the agent wrote. */
function remarkHtmlAsText() {
  const walk = (node: MdNode) => {
    if (node.type === 'html') node.type = 'text'
    node.children?.forEach(walk)
  }
  return (tree: MdNode) => walk(tree)
}

const remarkPlugins = [remarkGfm, remarkHtmlAsText]

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as ReactElement<{ children?: ReactNode }>).props.children)
  }
  return ''
}

function CodeBlock({ children }: ComponentProps<'pre'>) {
  const code = (Array.isArray(children) ? children[0] : children) as ReactElement<{
    className?: string
    children?: ReactNode
  }> | null
  const className = code && typeof code === 'object' ? code.props.className : undefined
  const language = /language-([\w+#.-]+)/.exec(className ?? '')?.[1] ?? null
  const source = textOf(code?.props.children).replace(/\n$/, '')

  return (
    <div className="group/code overflow-hidden rounded-md border border-line bg-raised">
      <div className="flex h-7 items-center justify-between gap-2 border-b border-line pr-0.5 pl-2.5 select-none">
        <span className="truncate font-mono text-2xs text-fg-subtle">{language ?? ''}</span>
        <CopyButton text={source} label="Copy code" />
      </div>
      <pre className="selectable overflow-x-auto px-2.5 py-2 font-mono text-xs text-fg">
        <code>{source}</code>
      </pre>
    </div>
  )
}

const components: Components = {
  pre: CodeBlock,
  a({ href, children }) {
    const thing = pointedAt(href, textOf(children))
    if (thing) return <TagChip tag={thing} />
    return (
      <a href={href} target="_blank" rel="noreferrer noopener" title={href}>
        {children}
      </a>
    )
  },
  table({ children }) {
    return (
      <div className="overflow-x-auto">
        <table>{children}</table>
      </div>
    )
  },
  img({ src, alt }) {
    // Remote images are not loaded inside the editor; link to them instead.
    const url = typeof src === 'string' ? src : undefined
    return url ? (
      <a href={url} target="_blank" rel="noreferrer noopener">
        {alt || url}
      </a>
    ) : (
      <span>{alt}</span>
    )
  },
}

const MarkdownBlock = memo(function MarkdownBlock({ source }: { source: string }) {
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} components={components} urlTransform={(url) => (isPointer(url) ? url : defaultUrlTransform(url))}>
      {source}
    </ReactMarkdown>
  )
})

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => splitBlocks(text), [text])
  return (
    <div className="agent-md selectable">
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} source={block} />
      ))}
    </div>
  )
})
