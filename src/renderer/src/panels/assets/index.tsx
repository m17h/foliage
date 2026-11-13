/**
 * Assets panel: project files browser for the bottom dock. Folder tree on the
 * left, contents of the selected folder (or project-wide search results) on
 * the right as a grid or list. Updates live as files change on disk.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Copy,
  ExternalLink,
  FolderOpen,
  FolderTree as FolderTreeIcon,
  GalleryThumbnails,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Play,
  RefreshCw,
  SearchX,
} from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import type { FileNode } from '@shared/project'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  EmptyState,
  IconButton,
  Panel,
  PanelHeader,
  SearchInput,
  toast,
} from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { copyText } from '../hierarchy/commands'
import { childrenOf, existingFolder, folderChain, getFileIndex, parentFolder } from './file-index'
import { assignSpriteImage } from '../sprites/assign'
import { openSpriteEditor } from '../sprites/editor-store'
import { fileKind, isSpriteSource } from './file-types'
import { AssetInfoBar } from './AssetInfoBar'
import { FileView } from './FileView'
import type { ViewMode } from './FileView'
import { FolderTree } from './FolderTree'
import { Breadcrumb } from './Breadcrumb'

const VIEW_KEY = 'assets.view'
/** Below this panel width the folder tree is hidden to leave room for the files. */
const TREE_MIN_PANEL_WIDTH = 460

function readView(): ViewMode {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

async function reveal(path: string) {
  try {
    await bridge.invoke('project:reveal', path)
  } catch {
    toast.error('Could not reveal the file')
  }
}

/** `tabs`: the bottom dock's tab strip, shown in place of the panel title. */
export function AssetsPanel({ tabs }: { tabs?: ReactNode } = {}) {
  const project = useProjectStore((s) => s.project)
  const files = useProjectStore((s) => s.files)
  const openScene = useProjectStore((s) => s.openScene)
  const refreshFiles = useProjectStore((s) => s.refreshFiles)
  const scenePath = useSceneStore((s) => s.path)
  const sceneSelection = useSceneStore((s) => s.selection)

  const [folder, setFolder] = useState('')
  const [query, setQuery] = useState('')
  const [view, setViewState] = useState<ViewMode>(readView)
  const [selected, setSelected] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(['']))
  const [contextPath, setContextPath] = useState<string | null>(null)
  const [panelWidth, setPanelWidth] = useState(1000)
  const panelRef = useRef<HTMLElement>(null)

  const index = useMemo(() => getFileIndex(files), [files])
  const rootName = project?.name ?? 'Project'
  const currentFolder = existingFolder(index, folder)
  const searching = query.trim().length > 0

  // Reset when another project opens.
  useEffect(() => {
    setFolder('')
    setQuery('')
    setSelected(null)
    setExpanded(new Set(['']))
  }, [project?.path])

  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setPanelWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [project])

  // Keep the selected folder's ancestors open in the tree.
  useEffect(() => {
    const chain = ['', ...folderChain(currentFolder).slice(0, -1)]
    setExpanded((prev) => (chain.every((p) => prev.has(p)) ? prev : new Set([...prev, ...chain])))
  }, [currentFolder])

  const items = useMemo(() => {
    if (!searching) return childrenOf(index, currentFolder)
    const needle = query.trim().toLowerCase()
    return index.all.filter((n) => n.name.toLowerCase().includes(needle))
  }, [index, currentFolder, searching, query])

  // Drop a selection that no longer exists (deleted on disk, or out of view).
  const selectedNode = selected ? index.byPath.get(selected) : undefined
  const selectedVisible = !!selectedNode && items.includes(selectedNode)
  const effectiveSelected = selectedVisible ? selected : null

  const setView = (mode: ViewMode) => {
    setViewState(mode)
    try {
      localStorage.setItem(VIEW_KEY, mode)
    } catch {
      /* storage unavailable */
    }
  }

  const navigate = useCallback((path: string) => {
    setQuery('')
    setFolder(path)
    setSelected(null)
  }, [])

  const open = useCallback(
    (node: FileNode) => {
      if (node.kind === 'directory') {
        navigate(node.path)
        return
      }
      if (fileKind(node) === 'scene') {
        if (node.path !== useSceneStore.getState().path) void openScene(node.path)
        return
      }
      setSelected(node.path)
      if (isSpriteSource(node.path)) openSpriteEditor(node.path)
    },
    [navigate, openScene],
  )

  const onExpandedChange = useCallback((path: string, isOpen: boolean) => {
    setExpanded((prev) => {
      if (prev.has(path) === isOpen) return prev
      const next = new Set(prev)
      if (isOpen) next.add(path)
      else next.delete(path)
      return next
    })
  }, [])

  const goUp = useCallback(() => {
    if (searching || !currentFolder) return
    const from = currentFolder
    navigate(parentFolder(from))
    setSelected(from)
  }, [searching, currentFolder, navigate])

  if (!project) {
    return (
      <Panel aria-label="Assets">
        <PanelHeader title="Assets" icon={FolderTreeIcon} tabs={tabs} />
        <EmptyState icon={FolderOpen} title="No project open" description="Open or create a project to browse its files." />
      </Panel>
    )
  }

  const showTree = panelWidth >= TREE_MIN_PANEL_WIDTH
  const contextNode = contextPath !== null ? index.byPath.get(contextPath) : undefined
  const countLabel = searching
    ? `${items.length} ${items.length === 1 ? 'result' : 'results'}`
    : `${items.length} ${items.length === 1 ? 'item' : 'items'}`

  const menuFor = (node: FileNode | undefined, folderPath: string) =>
    node ? (
      <>
        {node.kind === 'directory' || fileKind(node) === 'scene' ? (
          <>
            <ContextMenuItem icon={node.kind === 'directory' ? FolderOpen : Play} onSelect={() => open(node)}>
              {node.kind === 'directory' ? 'Open folder' : node.path === scenePath ? 'Open (already open)' : 'Open scene'}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        {node.kind === 'file' && isSpriteSource(node.path) ? (
          <>
            <ContextMenuItem icon={GalleryThumbnails} onSelect={() => openSpriteEditor(node.path)}>
              Edit frames and animations…
            </ContextMenuItem>
            <ContextMenuItem
              icon={ImageIcon}
              disabled={!sceneSelection.length}
              onSelect={() => void assignSpriteImage(sceneSelection, node.path, { addMissing: true })}
            >
              {sceneSelection.length > 1 ? `Use on the ${sceneSelection.length} selected objects` : 'Use on the selected object'}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuItem icon={ExternalLink} onSelect={() => void reveal(node.path)}>
          Reveal in file manager
        </ContextMenuItem>
        <ContextMenuItem icon={Copy} onSelect={() => void copyText(node.path, 'path')}>
          Copy path
        </ContextMenuItem>
      </>
    ) : (
      <>
        <ContextMenuItem icon={ExternalLink} onSelect={() => void reveal(folderPath)}>
          Reveal folder in file manager
        </ContextMenuItem>
        <ContextMenuItem icon={Copy} disabled={!folderPath} onSelect={() => void copyText(folderPath, 'path')}>
          Copy path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={RefreshCw} onSelect={() => void refreshFiles()}>
          Refresh
        </ContextMenuItem>
      </>
    )

  const contextTarget = (event: MouseEvent) => {
    const el = (event.target as Element).closest('[data-path]')
    setContextPath(el ? el.getAttribute('data-path') : null)
  }

  return (
    <Panel ref={panelRef} aria-label="Assets">
      <PanelHeader
        title="Assets"
        icon={FolderTreeIcon}
        tabs={tabs}
        className="gap-3"
        actions={
          <>
            <span className="mr-1.5 text-xs whitespace-nowrap text-fg-subtle tabular">{countLabel}</span>
            <SearchInput
              value={query}
              onValueChange={(value) => {
                setQuery(value)
                setSelected(null)
              }}
              placeholder="Search project"
              aria-label="Search project files"
              className="mr-1 w-44"
            />
            <IconButton label="Grid view" icon={LayoutGrid} pressed={view === 'grid'} onClick={() => setView('grid')} />
            <IconButton label="List view" icon={List} pressed={view === 'list'} onClick={() => setView('list')} />
          </>
        }
      >
        <span aria-hidden className="h-4 w-px shrink-0 bg-line" />
        <div className="min-w-0 flex-1">
          {searching ? (
            <span className="truncate text-sm text-fg-muted">
              Search results in <span className="text-fg">{rootName}</span>
            </span>
          ) : (
            <Breadcrumb rootName={rootName} folder={currentFolder} onNavigate={navigate} />
          )}
        </div>
      </PanelHeader>
      <div className="flex min-h-0 flex-1">
        {showTree ? (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div className="w-52 shrink-0 border-r border-line" onContextMenu={contextTarget}>
                <FolderTree
                  index={index}
                  rootName={rootName}
                  folder={searching ? null : currentFolder}
                  expanded={expanded}
                  onSelect={navigate}
                  onExpandedChange={onExpandedChange}
                />
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="min-w-52">
              {menuFor(contextPath ? contextNode : undefined, contextPath ?? '')}
            </ContextMenuContent>
          </ContextMenu>
        ) : null}
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className="flex min-w-0 flex-1 flex-col" onContextMenu={contextTarget}>
              <div className="min-h-0 flex-1">
              {items.length === 0 ? (
                searching ? (
                  <EmptyState
                    icon={SearchX}
                    title="No matching files"
                    description={`Nothing in ${rootName} is named like “${query.trim()}”.`}
                    action={
                      <Button size="sm" variant="ghost" onClick={() => setQuery('')}>
                        Clear search
                      </Button>
                    }
                    className="min-h-0"
                  />
                ) : (
                  <EmptyState
                    icon={FolderOpen}
                    title="This folder is empty"
                    description="Files you or the agent add here show up automatically."
                    className="min-h-0"
                  />
                )
              ) : (
                <FileView
                  items={items}
                  mode={view}
                  selected={effectiveSelected}
                  openPath={scenePath}
                  showFolder={searching}
                  onSelect={setSelected}
                  onOpen={open}
                  onUp={goUp}
                  ariaLabel={searching ? 'Search results' : `Contents of ${currentFolder || rootName}`}
                />
              )}
              </div>
              {effectiveSelected && selectedNode && selectedNode.kind === 'file' && isSpriteSource(selectedNode.path) ? (
                <AssetInfoBar node={selectedNode} />
              ) : null}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-52">{menuFor(contextNode, currentFolder)}</ContextMenuContent>
        </ContextMenu>
      </div>
    </Panel>
  )
}
