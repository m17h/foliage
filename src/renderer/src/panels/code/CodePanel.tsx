/**
 * Code view (bottom dock, "Code" tab): the game's code and text files, read
 * only. Foliage's promise is that whatever the AI makes, you can always look
 * at it; changing code is the AI's job (or your own editor's), so this is a
 * viewer, not an editor: colors, line numbers, find (Mod+F; ":42" goes to a
 * line), copy, word wrap, and it follows the file on disk live, lighting up
 * the lines that just changed while the AI edits. The values written in game
 * code (Live numbers) are the exception: highlighted, dragged or clicked to
 * change them (live-numbers/CodeToken.tsx), written back into the file.
 *
 * Opens from Assets (double-click a code or text file, or "View code"), a
 * behavior card ("View code"), Console errors (the file:line link) and Find.
 * Select lines (drag over the code, or click / Shift+click line numbers) and
 * "Ask AI about this" drafts a message naming the file and lines. "Open in my
 * editor" hands the file to VS Code (or a safe app) at the line shown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Ellipsis,
  SquareArrowOutUpRight,
  FileCode,
  FileX,
  FolderOpen,
  Lock,
  MessageSquareText,
  WrapText,
  X,
} from 'lucide-react'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Panel,
  PanelFooter,
  PanelHeader,
  SearchInput,
  Spinner,
  toast,
} from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { codeTag, tagForAi } from '@/tags/draft'
import { useProjectStore } from '@/store/project'
import { copyText } from '../hierarchy/commands'
import { getFileIndex } from '../assets/file-index'
import { BUILTIN_SOURCES } from '../animator/builtin-sources'
import { customizeBehavior } from '../animator/customize'
import {
  MAX_VIEW_BYTES,
  clampLine,
  findMatches,
  languageFor,
  languageLabel,
  lineQuery,
  nearestMatch,
  reloadResult,
  sameFile,
  splitLines,
  tokenizeLines,
} from './code-model'
import { CodeLines, type LineRange } from './CodeLines'
import { openCodeView, useCodeView, type CodeTarget } from './code-store'
import { openInMyEditor } from './code-actions'
import './code.css'
import { isLiveCodeFile, loadLiveScan, useLiveNumbers } from '@/live-numbers/store'
import { closeTokenEditor } from '@/live-numbers/CodeToken'
import type { LiveNumber } from '@shared/live-numbers/format'
import './opener'

const WRAP_KEY = 'code.wrap'
/** How long "Changed just now" stays in the status line. */
const CHANGED_NOTE_MS = 4000

type Load =
  | { state: 'loading' }
  | { state: 'ready'; text: string }
  | { state: 'missing'; text: string | null }
  | { state: 'too-large'; size: number }

function readWrap(): boolean {
  try {
    return localStorage.getItem(WRAP_KEY) === '1'
  } catch {
    return false
  }
}

/** What the request to the AI calls the file. */
function describeTarget(target: CodeTarget): string {
  return target.source === 'engine' ? `the engine's built-in ${target.name} behavior (${target.name}.ts)` : target.path
}

/**
 * The live numbers to show on each line (0-based), only when they are where the text has them (a scan
 * of an older version of the file shows nothing until the new one is read).
 */
function liveByLine(numbers: readonly LiveNumber[], lines: readonly string[]): ReadonlyMap<number, readonly LiveNumber[]> | null {
  const out = new Map<number, LiveNumber[]>()
  for (const n of numbers) {
    const line = lines[n.line - 1]
    if (line === undefined || line.slice(n.column, n.endColumn) !== n.raw) return null
    const list = out.get(n.line - 1)
    if (list) list.push(n)
    else out.set(n.line - 1, [n])
  }
  return out
}

/** Lines (1-based) the user selected by dragging over the code, from the page selection. */
function selectionLines(container: HTMLElement | null): LineRange | null {
  const selection = window.getSelection()
  if (!container || !selection || selection.isCollapsed || !selection.rangeCount) return null
  const lineOf = (node: Node | null) => {
    const el = node instanceof Element ? node : node?.parentElement
    const line = el?.closest<HTMLElement>('[data-line]')
    return line && container.contains(line) ? Number(line.dataset.line) : null
  }
  const a = lineOf(selection.anchorNode)
  const b = lineOf(selection.focusNode)
  if (a === null || b === null) return null
  return { from: Math.min(a, b), to: Math.max(a, b) }
}

export function CodePanel({ tabs }: { tabs?: ReactNode }) {
  const target = useCodeView((s) => s.target)
  const close = useCodeView((s) => s.close)
  const projectPath = useProjectStore((s) => s.project?.path ?? null)
  const files = useProjectStore((s) => s.files)
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [wrap, setWrapState] = useState(readWrap)
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(-1)
  const [selected, setSelected] = useState<LineRange | null>(null)
  const [pointed, setPointed] = useState<number | null>(null)
  const [changed, setChanged] = useState<(LineRange & { generation: number }) | null>(null)
  const [changedNote, setChangedNote] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<string | null>(null)
  const anchorRef = useRef<number | null>(null)
  const generation = useRef(0)

  const setWrap = (next: boolean) => {
    setWrapState(next)
    try {
      localStorage.setItem(WRAP_KEY, next ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  // Another project opened: its files are not this one's.
  const openedIn = useRef(projectPath)
  useEffect(() => {
    if (target && openedIn.current !== projectPath) close()
    openedIn.current = projectPath
  }, [projectPath, target, close])

  const size = useMemo(() => {
    if (!target || target.source !== 'project') return 0
    return getFileIndex(files).byPath.get(target.path)?.size ?? 0
  }, [files, target])

  const targetKey = target ? `${target.source}:${target.path}` : null

  // Load the file when another one opens.
  useEffect(() => {
    if (!target) return
    let cancelled = false
    setQuery('')
    setSelected(null)
    setChanged(null)
    textRef.current = null
    if (target.source === 'engine') {
      const text = BUILTIN_SOURCES[target.name]
      textRef.current = text ?? null
      setLoad(text === undefined ? { state: 'missing', text: null } : { state: 'ready', text })
      return
    }
    if (size > MAX_VIEW_BYTES) {
      setLoad({ state: 'too-large', size })
      return
    }
    setLoad({ state: 'loading' })
    void readProjectText(target.path).then((text) => {
      if (cancelled) return
      textRef.current = text
      if (text === null) setLoad({ state: 'missing', text: null })
      else if (text.length > MAX_VIEW_BYTES) setLoad({ state: 'too-large', size: text.length })
      else setLoad({ state: 'ready', text })
    })
    return () => {
      cancelled = true
    }
    // Reload only when the file itself changes (size updates come through file events below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  // Follow the file on disk: reload when it changes (the AI editing it) and light up what changed.
  useEffect(() => {
    if (!target || target.source !== 'project') return
    const path = target.path
    let timer: ReturnType<typeof setTimeout> | null = null
    let noteTimer: ReturnType<typeof setTimeout> | null = null
    let alive = true
    const reload = async () => {
      const text = await readProjectText(path)
      if (!alive) return
      const previous = textRef.current
      const result = reloadResult(previous, text)
      if (result.kind === 'missing') {
        setLoad({ state: 'missing', text: previous })
        return
      }
      if (result.kind === 'same') {
        // Back as it was (an editor saving by delete and rename): no longer missing.
        if (previous !== null) setLoad((load) => (load.state === 'missing' ? { state: 'ready', text: previous } : load))
        return
      }
      textRef.current = text
      if (result.kind === 'too-large') {
        setLoad({ state: 'too-large', size: result.size })
        return
      }
      setLoad({ state: 'ready', text: result.text })
      const range = result.lines
      if (range) {
        generation.current += 1
        setChanged({ from: range.start + 1, to: range.end, generation: generation.current })
        setChangedNote(true)
        if (noteTimer) clearTimeout(noteTimer)
        noteTimer = setTimeout(() => setChangedNote(false), CHANGED_NOTE_MS)
      }
    }
    const off = bridge.on('project:fileChanged', (event) => {
      if (event.isDirectory || !sameFile(event.path, path)) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void reload(), event.kind === 'removed' ? 300 : 80)
    })
    return () => {
      alive = false
      off()
      if (timer) clearTimeout(timer)
      if (noteTimer) clearTimeout(noteTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  const text = load.state === 'ready' ? load.text : load.state === 'missing' ? load.text : null
  const language = target ? languageFor(target.source === 'engine' ? `${target.name}.ts` : target.path) : 'plaintext'
  const lines = useMemo(() => (text === null ? [] : splitLines(text)), [text])
  const tokens = useMemo(() => (text === null ? [] : tokenizeLines(text, language)), [text, language])
  const jumpTo = lineQuery(query)
  const matches = useMemo(() => (jumpTo === null ? findMatches(lines, query) : []), [lines, query, jumpTo])

  // Live numbers: the values written in this file can be dragged or typed (live-numbers/CodeToken.tsx).
  const livePath = target?.source === 'project' && isLiveCodeFile(target.path) ? target.path : null
  useEffect(() => {
    if (livePath) void loadLiveScan(livePath)
    return closeTokenEditor
  }, [livePath])
  const liveScan = useLiveNumbers((s) => (livePath ? s.scans[livePath] : undefined))
  // Right after a value is written the scan is newer than the text for a moment: the last scan that
  // matched keeps the values in place (an open value editor stays open) until the text catches up.
  const lastMatched = useRef<readonly LiveNumber[]>([])
  const live = useMemo(() => {
    const fresh = liveByLine(liveScan?.numbers ?? [], lines)
    if (fresh) {
      lastMatched.current = liveScan?.numbers ?? []
      return fresh
    }
    return liveByLine(lastMatched.current, lines) ?? new Map<number, LiveNumber[]>()
  }, [liveScan, lines])

  const scrollToLine = useCallback((line: number, behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)
    el?.scrollIntoView({ block: 'center', inline: 'nearest', behavior })
  }, [])

  // Jump to the line asked for (an error, a card) once the text is there; again on every new request.
  const lastJump = useRef<number | null>(null)
  useEffect(() => {
    if (!target || load.state !== 'ready' || lastJump.current === target.request) return
    lastJump.current = target.request
    const line = clampLine(target.line, lines.length)
    setPointed(line)
    if (line) requestAnimationFrame(() => scrollToLine(line))
    else scrollRef.current?.scrollTo({ top: 0, left: 0 })
  }, [target, load.state, lines.length, scrollToLine])

  // Search: show the hit nearest the top of what is in view.
  const searched = useRef(query)
  useEffect(() => {
    const sameQuery = searched.current === query
    searched.current = query
    if (!matches.length) {
      setCurrent(-1)
      return
    }
    // The file changed under the same search: keep the hit shown.
    if (sameQuery) {
      setCurrent((i) => (i >= 0 && i < matches.length ? i : 0))
      return
    }
    const top = scrollRef.current?.querySelector<HTMLElement>('[data-line]')
    const firstVisible = (() => {
      const box = scrollRef.current?.getBoundingClientRect()
      if (!box || !top) return 0
      const lineHeight = top.getBoundingClientRect().height || 20
      return Math.max(0, Math.floor((box.top - top.getBoundingClientRect().top) / lineHeight))
    })()
    setCurrent(nearestMatch(matches, firstVisible))
  }, [matches, query])
  // Scroll to the current hit when it or the search changes (not when the file reloads under it).
  const matchesRef = useRef(matches)
  matchesRef.current = matches
  useEffect(() => {
    const match = matchesRef.current[current]
    if (match) scrollToLine(match.line + 1)
  }, [current, query, scrollToLine])

  const step = (direction: 1 | -1) => {
    if (!matches.length) return
    setCurrent((i) => (i + direction + matches.length) % matches.length)
  }

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (jumpTo !== null) {
      const line = clampLine(jumpTo, lines.length)
      if (line) {
        setPointed(line)
        scrollToLine(line)
      }
      return
    }
    step(event.shiftKey ? -1 : 1)
  }

  const onPanelKey = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      event.stopPropagation()
      searchRef.current?.focus()
      searchRef.current?.select()
    } else if (event.key === 'F3') {
      event.preventDefault()
      step(event.shiftKey ? -1 : 1)
    }
  }

  const onGutterClick = useCallback((line: number, event: MouseEvent) => {
    window.getSelection()?.removeAllRanges()
    const anchor = anchorRef.current
    if (event.shiftKey && anchor !== null) setSelected({ from: Math.min(anchor, line), to: Math.max(anchor, line) })
    else {
      anchorRef.current = line
      setSelected((prev) => (prev && prev.from === line && prev.to === line ? null : { from: line, to: line }))
    }
  }, [])

  const onCodeMouseUp = () => {
    const range = selectionLines(scrollRef.current)
    if (range) {
      anchorRef.current = range.from
      setSelected(range)
    }
  }

  if (!target) {
    return (
      <Panel aria-label="Code">
        <PanelHeader title="Code" icon={FileCode} tabs={tabs} />
        <EmptyState icon={FileCode} title="No file open" description="Double-click a code file in Assets, or choose View code on a behavior." />
      </Panel>
    )
  }

  const project = target.source === 'project'
  const label = describeTarget(target)
  const range = selected ? { from: Math.min(selected.from, lines.length), to: Math.min(selected.to, lines.length) } : null
  const rangeText = range ? lines.slice(range.from - 1, range.to).join('\n') : null
  const rangeLabel = range ? (range.from === range.to ? `line ${range.from}` : `lines ${range.from}–${range.to}`) : null

  const thing = (r: LineRange | null) =>
    codeTag(target.source === 'engine' ? `${target.name}.ts` : target.path, r ? { from: r.from, to: r.to, text: lines.slice(r.from - 1, r.to).join('\n') } : undefined, target.source === 'engine' ? target.name : undefined)
  const ask = (only?: LineRange | null) => void tagForAi(thing(only ?? range))
  const askToChange = () => void tagForAi(thing(range), { before: 'Change ', after: ' so that' })
  const copy = () => void copyText(rangeText ?? text ?? '', rangeLabel ?? 'the file')
  const customize = () => {
    if (target.source !== 'engine') return
    void customizeBehavior(target.name).then(
      (r) => {
        toast.success(r.created ? `${target.name} now belongs to this project` : `${r.path} already exists`, {
          description: r.created ? 'This copy is the one the project uses; ask the AI to change it.' : 'Showing the project’s own version.',
        })
        openCodeView(r.path)
      },
      (error: unknown) => toast.error('The behavior could not be copied', { description: error instanceof Error ? error.message : String(error) }),
    )
  }
  const editorLine = pointed ?? range?.from ?? undefined

  const header = (
    <PanelHeader
      title="Code"
      tabs={tabs}
      className="gap-3"
      actions={
        <>
          {load.state === 'ready' || load.state === 'missing' ? (
            <>
              {query && jumpTo === null ? (
                <span className="mr-1 text-xs whitespace-nowrap text-fg-subtle tabular" aria-live="polite">
                  {matches.length ? `${current + 1} of ${matches.length}${matches.length >= 5000 ? '+' : ''}` : 'No results'}
                </span>
              ) : null}
              <SearchInput
                ref={searchRef}
                value={query}
                onValueChange={setQuery}
                onKeyDown={onSearchKey}
                placeholder="Find in file"
                aria-label="Find in this file (:42 goes to line 42)"
                title="Find in this file. Type :42 to go to line 42."
                className="w-32 @min-[900px]:w-44"
              />
              {query && jumpTo === null ? (
                <>
                  <IconButton label="Previous" shortcut="Shift+Enter" icon={ChevronUp} disabled={!matches.length} onClick={() => step(-1)} />
                  <IconButton label="Next" shortcut="Enter" icon={ChevronDown} disabled={!matches.length} onClick={() => step(1)} />
                </>
              ) : null}
              <IconButton label="Wrap long lines" icon={WrapText} pressed={wrap} onClick={() => setWrap(!wrap)} className="ml-1" />
              <IconButton label={rangeLabel ? `Copy ${rangeLabel}` : 'Copy the file'} icon={Copy} onClick={copy} />
              <Button size="sm" variant="accent" icon={MessageSquareText} onClick={() => ask()} className="mx-1">
                <span className="hidden @min-[1000px]:inline">{rangeLabel ? `Ask AI about ${rangeLabel}` : 'Ask AI about this'}</span>
                <span className="@min-[1000px]:hidden">Ask AI</span>
              </Button>
            </>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More" icon={Ellipsis} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {project ? (
                <>
                  <DropdownMenuItem icon={SquareArrowOutUpRight} onSelect={() => void openInMyEditor(target.path, editorLine)}>
                    Open in my editor
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={FolderOpen} onSelect={() => void bridge.invoke('project:reveal', target.path)}>
                    Show in folder
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={Copy} onSelect={() => void copyText(target.path, 'path')}>
                    Copy path
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem icon={FileCode} disabled={!BUILTIN_SOURCES[target.name]} onSelect={customize}>
                  Customize this behavior
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={MessageSquareText} onSelect={askToChange}>
                Ask AI to change it…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton label="Close file" icon={X} onClick={close} />
        </>
      }
    >
      <span aria-hidden className="h-4 w-px shrink-0 bg-line" />
      {/* The file name stays readable; its folder gives way first. */}
      <span className="flex min-w-16 flex-1 items-baseline overflow-hidden font-mono text-xs whitespace-nowrap" title={project ? target.path : `Built into the engine: ${target.name}.ts`}>
        {project && target.path.includes('/') ? (
          <span className="min-w-0 shrink-[1000] truncate text-fg-subtle">{target.path.slice(0, target.path.lastIndexOf('/') + 1)}</span>
        ) : null}
        <span className="min-w-0 truncate text-fg">{project ? target.path.slice(target.path.lastIndexOf('/') + 1) : `${target.name}.ts`}</span>
        {project ? null : <span className="ml-2 hidden min-w-0 truncate font-sans text-fg-subtle @min-[760px]:inline">built into the engine</span>}
      </span>
    </PanelHeader>
  )

  let body: ReactNode
  if (load.state === 'loading') {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <Spinner size={16} label="Loading the file" />
      </div>
    )
  } else if (load.state === 'too-large') {
    body = (
      <EmptyState
        icon={FileCode}
        title="Too large to show here"
        description={`This file is ${(load.size / 1024 / 1024).toFixed(1)} MB. Open it in your own editor instead.`}
        action={
          project ? (
            <Button size="sm" icon={SquareArrowOutUpRight} onClick={() => void openInMyEditor(target.path)}>
              Open in my editor
            </Button>
          ) : undefined
        }
        className="min-h-0"
      />
    )
  } else if (load.state === 'missing' && text === null) {
    body = (
      <EmptyState
        icon={FileX}
        title="This file is not in the project"
        description="It may have been moved, renamed or deleted."
        action={
          <Button size="sm" variant="ghost" onClick={close}>
            Close
          </Button>
        }
        className="min-h-0"
      />
    )
  } else {
    body = (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-auto"
            onMouseUp={onCodeMouseUp}
            onContextMenu={onCodeMouseUp}
            tabIndex={-1}
            aria-label={`Code of ${project ? target.path : `${target.name}.ts`} (read only)`}
            role="region"
          >
            <CodeLines
              tokens={tokens}
              wrap={wrap}
              matches={matches}
              current={current}
              selected={range}
              target={pointed}
              changed={changed}
              live={live}
              onGutterClick={onGutterClick}
            />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-52">
          <ContextMenuItem icon={MessageSquareText} onSelect={() => ask()}>
            {rangeLabel ? `Ask AI about ${rangeLabel}` : 'Ask AI about this file'}
          </ContextMenuItem>
          <ContextMenuItem icon={Copy} onSelect={copy}>
            {rangeLabel ? `Copy ${rangeLabel}` : 'Copy the file'}
          </ContextMenuItem>
          {project ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem icon={SquareArrowOutUpRight} onSelect={() => void openInMyEditor(target.path, range?.from ?? pointed ?? undefined)}>
                Open in my editor{range ? ` at line ${range.from}` : ''}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  return (
    <Panel aria-label="Code" className="@container" onKeyDown={onPanelKey}>
      {header}
      {load.state === 'missing' && text !== null ? (
        <div className="flex h-7 shrink-0 items-center gap-2 border-b border-line bg-warning-soft px-3 text-xs text-fg">
          <FileX size={13} aria-hidden className="text-warning" />
          This file was deleted or moved. This is how it looked last.
        </div>
      ) : null}
      {body}
      {load.state === 'ready' || load.state === 'missing' ? (
        <PanelFooter className="flex h-6 items-center gap-3 px-3 text-2xs text-fg-subtle">
          <span className="flex items-center gap-1.5 whitespace-nowrap" title="This view only shows the code. The AI writes it; or open it in your own editor.">
            <Lock size={11} aria-hidden />
            Read only ·{' '}
            <button type="button" onClick={askToChange} className="rounded-sm underline decoration-fg-faint underline-offset-2 hover:text-fg-muted">
              ask the AI to change it
            </button>
          </span>
          {live.size ? (
            <span className="hidden items-center gap-1.5 whitespace-nowrap @min-[760px]:flex" title="Values highlighted in the code: drag one left or right to change it (also while the game runs), or click it to type a value or make a slider for it.">
              <span aria-hidden className="h-2.5 w-3 rounded-[2px] bg-accent-soft shadow-[inset_0_-1px_0_var(--color-accent)]" />
              Drag or click a highlighted value
            </span>
          ) : null}
          {changedNote ? <span className="whitespace-nowrap text-success">Changed just now</span> : null}
          <span className="ml-auto tabular whitespace-nowrap">
            {rangeLabel ? `${rangeLabel.charAt(0).toUpperCase()}${rangeLabel.slice(1)} selected · ` : ''}
            {lines.length} {lines.length === 1 ? 'line' : 'lines'} · {languageLabel(language)}
          </span>
        </PanelFooter>
      ) : null}
    </Panel>
  )
}
