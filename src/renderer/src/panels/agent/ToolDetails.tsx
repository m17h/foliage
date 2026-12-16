/**
 * Expanded body of a tool row, tailored to the kind of call: diffs for edits,
 * command + output for shell calls, key/value summaries for engine tools.
 */
import { Fragment, useMemo } from 'react'
import { Circle, CircleCheck, CircleDot } from 'lucide-react'
import { Icon } from '@/components/ui'
import { cn } from '@/lib/cn'
import { withContext } from './lib/diff'
import type { DiffResult } from './lib/diff'
import {
  commandOf,
  editPreview,
  engineAction,
  keyValues,
  splitPath,
  todosOf,
  subAgentTasks,
} from './lib/tools'
import type { KeyValue, ToolItem } from './lib/tools'

// --- building blocks ---------------------------------------------------------

export function OutputBlock({ text, tone = 'default', label }: { text: string; tone?: 'default' | 'error'; label?: string }) {
  return (
    <div className="overflow-hidden rounded-md border border-line bg-raised">
      {label ? (
        <div
          className={cn(
            'border-b border-line px-2.5 py-1 text-2xs font-medium select-none',
            tone === 'error' ? 'text-danger' : 'text-fg-subtle',
          )}
        >
          {label}
        </div>
      ) : null}
      <pre className="selectable max-h-60 overflow-auto px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap text-fg-muted">
        {text}
      </pre>
    </div>
  )
}

export function KeyValueList({ rows }: { rows: KeyValue[] }) {
  if (!rows.length) return null
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
      {rows.map((row, index) => (
        <Fragment key={index}>
          <dt className="max-w-28 truncate text-fg-subtle select-none">{row.key}</dt>
          <dd className={cn('selectable min-w-0 break-words text-fg-muted', row.mono && 'font-mono')}>{row.value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

export function PathLabel({ path, className }: { path: string; className?: string }) {
  const { dir, base } = splitPath(path)
  return (
    <span className={cn('flex min-w-0 font-mono text-xs', className)} title={path}>
      {dir ? <span className="min-w-0 truncate text-fg-subtle">{dir}</span> : null}
      <span className="max-w-full shrink-0 truncate text-fg-muted">{base}</span>
    </span>
  )
}

export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex shrink-0 gap-1 font-mono text-2xs tabular select-none">
      {added ? <span className="text-success">+{added}</span> : null}
      {removed ? <span className="text-danger">−{removed}</span> : null}
    </span>
  )
}

export function DiffView({ diff, maxHeight = 'max-h-72' }: { diff: DiffResult; maxHeight?: string }) {
  const rows = useMemo(() => withContext(diff.lines, 3), [diff])
  if (!rows.length) return <p className="px-2.5 py-2 text-xs text-fg-subtle">Empty file.</p>
  return (
    <div className={cn('selectable overflow-auto py-1 font-mono text-xs', maxHeight)}>
      {rows.map((row, index) =>
        row.type === 'gap' ? (
          <div key={index} className="px-2.5 py-0.5 text-2xs text-fg-faint select-none">
            {row.count} unchanged {row.count === 1 ? 'line' : 'lines'}
          </div>
        ) : (
          <div
            key={index}
            className={cn(
              'flex min-w-0',
              row.type === 'add' && 'bg-success-soft',
              row.type === 'del' && 'bg-danger-soft',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'w-5 shrink-0 text-center select-none',
                row.type === 'add' ? 'text-success' : row.type === 'del' ? 'text-danger' : 'text-fg-faint',
              )}
            >
              {row.type === 'add' ? '+' : row.type === 'del' ? '−' : ''}
            </span>
            <span
              className={cn(
                'min-w-0 flex-1 pr-2.5 break-all whitespace-pre-wrap',
                row.type === 'same' ? 'text-fg-subtle' : 'text-fg',
              )}
            >
              {row.text || ' '}
            </span>
          </div>
        ),
      )}
    </div>
  )
}

/** File path header + diff, used by edit details and edit approvals. */
export function EditCard({ item, maxHeight }: { item: ToolItem; maxHeight?: string }) {
  const preview = editPreview(item)
  if (!preview) return null
  return (
    <div className="overflow-hidden rounded-md border border-line bg-raised">
      <div className="flex h-7 items-center gap-2 border-b border-line px-2.5">
        {preview.path ? <PathLabel path={preview.path} className="min-w-0 flex-1" /> : <span className="flex-1" />}
        <DiffStat added={preview.diff.added} removed={preview.diff.removed} />
      </div>
      <DiffView diff={preview.diff} maxHeight={maxHeight} />
    </div>
  )
}

export function CommandBlock({ command, output, error }: { command: string; output?: string; error?: boolean }) {
  return (
    <div className="overflow-hidden rounded-md border border-line bg-raised">
      <pre className="selectable overflow-x-auto px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap text-fg">
        <span className="text-fg-faint select-none">$ </span>
        {command}
      </pre>
      {output ? (
        <pre
          className={cn(
            'selectable max-h-60 overflow-auto border-t border-line px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap',
            error ? 'text-danger' : 'text-fg-muted',
          )}
        >
          {output}
        </pre>
      ) : null}
    </div>
  )
}

function TodoList({ item }: { item: ToolItem }) {
  const todos = todosOf(item) ?? []
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {todos.map((todo, index) => (
        <li key={index} className="flex items-start gap-2">
          <span
            className={cn(
              'mt-0.5 flex shrink-0',
              todo.status === 'completed' ? 'text-success' : todo.status === 'in_progress' ? 'text-accent' : 'text-fg-faint',
            )}
          >
            <Icon icon={todo.status === 'completed' ? CircleCheck : todo.status === 'in_progress' ? CircleDot : Circle} size={13} />
          </span>
          <span
            className={cn(
              'selectable min-w-0',
              todo.status === 'completed' ? 'text-fg-subtle line-through decoration-fg-faint' : 'text-fg-muted',
              todo.status === 'in_progress' && 'text-fg',
            )}
          >
            {todo.content}
          </span>
        </li>
      ))}
    </ul>
  )
}

// --- per-kind details ----------------------------------------------------------

const ENGINE_RESULT_LABEL = 'Result'

export function ToolDetails({ item }: { item: ToolItem }) {
  const isError = item.status === 'error'
  const output = item.output.trim()
  const outputBlock = output ? (
    <OutputBlock text={output} tone={isError ? 'error' : 'default'} label={isError ? 'Error' : undefined} />
  ) : null

  if (item.name === 'TodoWrite' && todosOf(item)) return <TodoList item={item} />

  switch (item.toolKind) {
    case 'edit': {
      if (editPreview(item)) {
        return (
          <div className="flex flex-col gap-1.5">
            <EditCard item={item} />
            {isError ? outputBlock : null}
          </div>
        )
      }
      break
    }
    case 'command': {
      const { command, description } = commandOf(item)
      if (command) {
        return (
          <div className="flex flex-col gap-1.5">
            {description ? <p className="text-xs text-fg-subtle">{description}</p> : null}
            <CommandBlock command={command} output={output || undefined} error={isError} />
          </div>
        )
      }
      break
    }
    case 'read':
      return outputBlock ?? <Empty text={item.status === 'running' ? 'Reading…' : 'No content.'} />
    case 'engine': {
      const rows = keyValues(item.input)
      const action = engineAction(item.name)
      return (
        <div className="flex flex-col gap-2">
          <KeyValueList rows={rows} />
          {output ? (
            <OutputBlock
              text={output}
              tone={isError ? 'error' : 'default'}
              label={isError ? 'Error' : action.startsWith('describe') || action.startsWith('get') ? undefined : ENGINE_RESULT_LABEL}
            />
          ) : null}
        </div>
      )
    }
    case 'task': {
      const tasks = subAgentTasks(item.input)
      if (tasks.length) {
        return (
          <div className="flex flex-col gap-2">
            {tasks.map((t, i) => <OutputBlock key={i} text={t.task} label={t.title} />)}
            {output ? <OutputBlock text={output} tone={isError ? 'error' : 'default'} label={isError ? 'Error' : 'Reports'} /> : null}
          </div>
        )
      }
      return (
        <div className="flex flex-col gap-2">
          <KeyValueList rows={keyValues(item.input, ['prompt'])} />
          {typeof (item.input as { prompt?: unknown } | null)?.prompt === 'string' ? (
            <OutputBlock text={(item.input as { prompt: string }).prompt} label="Instructions" />
          ) : null}
          {outputBlock}
        </div>
      )
    }
    default:
      break
  }

  const rows = keyValues(item.input)
  return (
    <div className="flex flex-col gap-2">
      <KeyValueList rows={rows} />
      {outputBlock}
      {!rows.length && !outputBlock ? <Empty text="No details." /> : null}
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-fg-subtle">{text}</p>
}
