/**
 * Assets panel: project files browser for the bottom dock. Folder tree on the
 * left, contents of the selected folder (or project-wide search results) on
 * the right as a grid or list. Updates live as files change on disk.
 *
 * Files come in from the user's computer through Import… (header, empty
 * folder, context menu, File menu) or by dragging them from the file manager
 * onto a folder (or anywhere: the folder shown). At the project root they go
 * to assets/. Afterwards they are shown and selected.
 *
 * Duplicate (right click, Mod+D while the panel has the keyboard) makes an
 * independent copy next to the file, its name open for typing (duplicate/).
 */
import { isSoundDropPath } from '@/sound/viewport'
import { togglePreview } from '@/sound/preview'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AtSign,
  Copy,
  CopyPlus,
  ExternalLink,
  Flame,
  FileCode,
  FolderOpen,
  SquareArrowOutUpRight,
  FolderTree as FolderTreeIcon,
  GalleryThumbnails,
  Image as ImageIcon,
  Import,
  LayoutGrid,
  List,
  PersonStanding,
  Play,
  RefreshCw,
  SearchX,
  Sparkles,
  Library,
  Brush,
  MapPin,
  UserRoundPlus,
  Gamepad2,
  BookmarkPlus,
  Upload,
} from 'lucide-react'
import type { DragEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FileNode } from '@shared/project'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Panel,
  PanelHeader,
  SearchInput,
  toast,
  Collapse,
} from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { sceneStore, useSceneStore } from '@/store/scene'
import { placeObject } from '@/world/actions'
import { startFlow } from '@/learn/flows/store'
import { makeModelPlayable } from '@/learn/run'
import { copyText } from '../hierarchy/commands'
import { childrenOf, existingFolder, folderChain, getFileIndex, parentFolder } from './file-index'
import { assignSpriteImage } from '../sprites/assign'
import { openSpriteEditor } from '../sprites/editor-store'
import { openBakeScreen } from '../bake/session'
import { bakeRecipeFor, isBakeRecipePath } from '@shared/bake'
import { useMotionBrowser } from '../motion/motion-store'
import { editorModelAssets } from '@/lib/model-assets'
import { fileKind, isProjectInternal, isSpriteSource } from './file-types'
import { openPixelStudio } from '../pixel/studio-store'
import { isEffectPath } from '@shared/effects/format'
import { openEffectWorkbench } from '@/effects/workbench/store'
import { exportEffectFile, saveToMyEffects } from '@/effects/my-effects'
import { openCharacterEditor, openNewCharacterDialog } from '../character/character-store'
import { newPixelArt } from '../pixel/NewPixelArtDialog'
import { isImagePath } from '@shared/sprite'
import { isModelPath } from '@shared/scene'
import { ModelInfoBar } from './ModelInfoBar'
import { AssetInfoBar } from './AssetInfoBar'
import { ConvertModelBar, ConvertModelMenuItems } from './ConvertModelBar'
import { isConvertibleModelPath } from '@shared/model-convert'
import { FileView } from './FileView'
import type { ViewMode } from './FileView'
import { FolderTree } from './FolderTree'
import { Breadcrumb } from './Breadcrumb'
import { useAssetsStore } from './assets-store'
import { droppedPaths, importPaths, importWithPicker, isFileManagerDrag } from './import'
import { AssetObjectMenuItems, useStarterKitShown, withStarterKit } from '@/world/ui/AssetBits'
import { useSceneKit } from '@/kit2d/actions'
import { isObjectPath } from '@shared/objects/format'
import { editOriginal } from '@/world/actions'
import { canDuplicateAsset, duplicateAsset, nameCopy } from '@/duplicate/assets'
import { isTypingTarget, matchShortcut } from '@/shell/shortcuts'
import { importDestination } from './import-model'
import { codeViewEntry } from '../code/code-model'
import { openCodeView } from '../code/code-store'
import { openInMyEditor } from '../code/code-actions'
import { isUiDocPath } from '@shared/ui-doc/format'
import { loadUiDoc } from '@/ui-docs/store'
import { screensPreviewStore } from '@/screens-preview/store'
import { assetTag, tagForAi } from '@/tags/draft'

/** Placeholder files that keep empty folders in the project; not something to show a user. */
const isPlaceholder = (node: FileNode) => node.kind === 'file' && node.name === '.gitkeep'

const VIEW_KEY = 'assets.view'
const SHOW_INTERNAL_KEY = 'assets.showProjectFiles'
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
  // The built-in starter kit shows as a folder of reusable objects (world/ui/AssetBits).
  const projectFiles = useProjectStore((s) => s.files)
  // The starter kit (3D Shapes) shows while a 3D scene is open, not in 2D (world/ui/AssetBits).
  const files = withStarterKit(projectFiles, useStarterKitShown(), useSceneKit())
  const openScene = useProjectStore((s) => s.openScene)
  const refreshFiles = useProjectStore((s) => s.refreshFiles)
  const scenePath = useSceneStore((s) => s.path)
  const sceneSelection = useSceneStore((s) => s.selection)

  const [folder, setFolder] = useState('')
  const [query, setQuery] = useState('')
  const [view, setViewState] = useState<ViewMode>(readView)
  // Housekeeping files (notes for agents, the project file, dotfiles) are one step away, under View options.
  const [showInternal, setShowInternalState] = useState(() => {
    try {
      return localStorage.getItem(SHOW_INTERNAL_KEY) === '1'
    } catch {
      return false
    }
  })
  const setShowInternal = (show: boolean) => {
    setShowInternalState(show)
    try {
      localStorage.setItem(SHOW_INTERNAL_KEY, show ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }
  const [selected, setSelected] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(['']))
  const [contextPath, setContextPath] = useState<string | null>(null)
  /** While files from the file manager are dragged over the panel: the folder they would land in. */
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  /** A file to select as soon as it shows up in the tree (after an import). */
  const [pendingSelect, setPendingSelect] = useState<string | null>(null)
  const revealRequest = useAssetsStore((s) => s.reveal)
  const setStoreFolder = useAssetsStore((s) => s.setFolder)
  const [panelWidth, setPanelWidth] = useState(1000)
  const panelRef = useRef<HTMLElement>(null)

  const index = useMemo(() => getFileIndex(files), [files])
  const rootName = project?.name ?? 'Project'
  const currentFolder = existingFolder(index, folder)
  const searching = query.trim().length > 0

  // Import… from elsewhere (File menu, empty-world cue) goes to the folder shown here.
  useEffect(() => setStoreFolder(currentFolder), [currentFolder, setStoreFolder])

  // Show and select imported files.
  useEffect(() => {
    if (!revealRequest) return
    setQuery('')
    setFolder(revealRequest.folder)
    setPendingSelect(revealRequest.paths[0] ?? null)
    // Done once: opening the panel again later does not jump back here.
    useAssetsStore.setState({ reveal: null })
  }, [revealRequest])
  useEffect(() => {
    if (pendingSelect && index.byPath.has(pendingSelect)) {
      setSelected(pendingSelect)
      setPendingSelect(null)
    }
  }, [pendingSelect, index])

  // Reset when another project opens (not when the panel does: it may have been opened to show a file).
  const shownProject = useRef(project?.path)
  useEffect(() => {
    if (shownProject.current === project?.path) return
    shownProject.current = project?.path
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
    const shown = (n: FileNode) => !isPlaceholder(n) && (showInternal || !isProjectInternal(n))
    if (!searching) return childrenOf(index, currentFolder).filter(shown)
    const needle = query.trim().toLowerCase()
    return index.all.filter((n) => shown(n) && n.name.toLowerCase().includes(needle))
  }, [index, currentFolder, searching, query, showInternal])

  // Drop a selection that no longer exists (deleted on disk, or out of view).
  const selectedNode = selected ? index.byPath.get(selected) : undefined
  const selectedVisible = !!selectedNode && items.includes(selectedNode)
  const effectiveSelected = selectedVisible ? selected : null
  // Duplicate in Find and for Claude acts on it.
  useEffect(() => useAssetsStore.setState({ selected: effectiveSelected }), [effectiveSelected])
  // A fresh duplicate: its name is open for typing on its tile.
  const naming = useAssetsStore((s) => s.naming)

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
      if (isBakeRecipePath(node.path)) void openBakeScreen({ recipePath: node.path })
      else if (fileKind(node) === 'pixel') openPixelStudio(node.path)
      else if (fileKind(node) === 'character') openCharacterEditor(node.path)
      else if (isSpriteSource(node.path)) openSpriteEditor(node.path)
      else if (isObjectPath(node.path)) void editOriginal(node.path)
      // Effects: the effect workbench, to watch and change it.
      else if (isEffectPath(node.path)) openEffectWorkbench(node.path)
      // Audio files and sound recipes: listen.
      else if (isSoundDropPath(node.path)) togglePreview(node.path)
      // UI documents: see and change them in Preview screens.
      else if (isUiDocPath(node.path)) {
        void loadUiDoc(node.path)
        screensPreviewStore.getState().openPreview()
        screensPreviewStore.getState().showDoc(node.path)
      }
      // Code and text files: read them in the code view (the Code tab).
      else if (codeViewEntry(node)?.open) openCodeView(node.path)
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

  // Files a pixel-art recipe makes (re-baked: edit the recipe, not them) and normal maps (not art to draw on).
  const recipeOf = (path: string) => bakeRecipeFor(path, (p) => index.byPath.has(p))
  const menuFor = (node: FileNode | undefined, folderPath: string) => {
    const recipe = node?.kind === 'file' ? (isBakeRecipePath(node.path) ? node.path : recipeOf(node.path)) : null
    const normalMap = !!node && /(.normal|_n).png$/i.test(node.path)
    const art = node?.kind === 'file' && !recipe && !normalMap
    return node ? (
      <>
        {recipe ? (
          <>
            <ContextMenuItem icon={Sparkles} onSelect={() => void openBakeScreen({ recipePath: recipe })}>
              {node.path === recipe ? 'Open its pixel art…' : 'Made from a 3D model: open its pixel art…'}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        {node.kind === 'directory' || fileKind(node) === 'scene' ? (
          <>
            <ContextMenuItem icon={node.kind === 'directory' ? FolderOpen : Play} onSelect={() => open(node)}>
              {node.kind === 'directory' ? 'Open folder' : node.path === scenePath ? 'Open (already open)' : 'Open scene'}
            </ContextMenuItem>
            {node.kind === 'directory' ? (
              <ContextMenuItem icon={Import} onSelect={() => void importWithPicker(node.path)}>
                {node.path === '' ? 'Import into assets…' : 'Import here…'}
              </ContextMenuItem>
            ) : null}
            {node.kind === 'directory' ? (
              <ContextMenuItem icon={Brush} onSelect={() => newPixelArt(node.path)}>
                New pixel art here…
              </ContextMenuItem>
            ) : null}
            <ContextMenuSeparator />
          </>
        ) : null}
        <AssetObjectMenuItems node={node} />
        {node.kind === 'file' && isConvertibleModelPath(node.path) ? <ConvertModelMenuItems path={node.path} /> : null}
        {node.kind === 'file' && isModelPath(node.path) ? (
          <>
            {/* What a model can become, all in one place (learn/: "Finding things"). */}
            <ContextMenuItem icon={MapPin} disabled={!sceneStore.getState().doc} onSelect={() => void placeObject(node.path)}>
              Place in the world
            </ContextMenuItem>
            <ContextMenuItem icon={Sparkles} onSelect={() => void openBakeScreen({ modelPath: node.path })}>
              Turn into pixel art…
            </ContextMenuItem>
            {sceneStore.getState().doc?.mode === '2d' ? null : (
              <ContextMenuItem icon={Gamepad2} disabled={!sceneStore.getState().doc} onSelect={() => void makeModelPlayable(node.path)}>
                Make it the playable character
              </ContextMenuItem>
            )}
            <ContextMenuItem icon={UserRoundPlus} onSelect={() => startFlow('pixel-from-3d', { model: node.path })}>
              Make a playable pixel character…
            </ContextMenuItem>
            {editorModelAssets().peek(node.path)?.data?.skinned === false ? null : (
              <ContextMenuItem icon={Library} onSelect={() => useMotionBrowser.getState().show({ ids: [], model: node.path })}>
                Add animations…
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
          </>
        ) : null}
        {node.kind === 'file' && fileKind(node) === 'pixel' ? (
          <>
            <ContextMenuItem icon={Brush} onSelect={() => openPixelStudio(node.path)}>
              Open in Pixel Studio
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        {node.kind === 'file' && isEffectPath(node.path) ? (
          <>
            <ContextMenuItem icon={Flame} onSelect={() => openEffectWorkbench(node.path)}>
              Open in workbench
            </ContextMenuItem>
            {/* Kept for every project, or shared as one file with its pictures (effects/my-effects.ts). */}
            <ContextMenuItem icon={BookmarkPlus} onSelect={() => void saveToMyEffects(node.path)}>
              Save to my effects
            </ContextMenuItem>
            <ContextMenuItem icon={Upload} onSelect={() => void exportEffectFile({ ref: node.path })}>
              Export as a file…
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        {art && isImagePath(node.path) ? (
          <ContextMenuItem icon={Brush} onSelect={() => openPixelStudio(node.path)}>
            Edit as pixel art
          </ContextMenuItem>
        ) : null}
        {art && isImagePath(node.path) ? (
          <ContextMenuItem icon={PersonStanding} onSelect={() => openNewCharacterDialog({ sprite: node.path })}>
            Turn this sprite into a layered character…
          </ContextMenuItem>
        ) : null}
        {node.kind === 'file' && isSpriteSource(node.path) && !normalMap ? (
          <>
            {fileKind(node) === 'character' ? (
              <ContextMenuItem icon={PersonStanding} onSelect={() => openCharacterEditor(node.path)}>
                Edit layered character…
              </ContextMenuItem>
            ) : art ? (
              <ContextMenuItem icon={GalleryThumbnails} onSelect={() => openSpriteEditor(node.path)}>
                Edit frames and animations…
              </ContextMenuItem>
            ) : null}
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
        {codeViewEntry(node) ? (
          <>
            <ContextMenuItem icon={FileCode} onSelect={() => openCodeView(node.path)}>
              {codeViewEntry(node)!.label}
            </ContextMenuItem>
            {codeViewEntry(node)!.open ? (
              <ContextMenuItem icon={SquareArrowOutUpRight} onSelect={() => void openInMyEditor(node.path)}>
                Open in my editor
              </ContextMenuItem>
            ) : null}
            <ContextMenuSeparator />
          </>
        ) : null}
        {node.kind === 'file' ? (
          <ContextMenuItem icon={AtSign} onSelect={() => tagForAi(assetTag(node.path))} data-testid="menu-assets.tag">
            Tag for AI
          </ContextMenuItem>
        ) : null}
        {canDuplicateAsset(node.path) ? (
          <ContextMenuItem icon={CopyPlus} shortcut="Mod+D" onSelect={() => void duplicateAsset(node.path)} data-testid="menu-assets.duplicate">
            Duplicate
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem icon={ExternalLink} onSelect={() => void reveal(node.path)}>
          Show in file manager
        </ContextMenuItem>
        <ContextMenuItem icon={Copy} onSelect={() => void copyText(node.path, 'path')}>
          Copy path
        </ContextMenuItem>
      </>
    ) : (
      <>
        <ContextMenuItem icon={Import} onSelect={() => void importWithPicker(folderPath)}>
          {folderPath === '' ? 'Import into assets…' : 'Import here…'}
        </ContextMenuItem>
        <ContextMenuItem icon={Brush} onSelect={() => newPixelArt(folderPath || 'art')}>
          New pixel art…
        </ContextMenuItem>
        <ContextMenuItem icon={PersonStanding} onSelect={() => openNewCharacterDialog({ folder: folderPath || 'assets/characters' })}>
          New layered character…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={ExternalLink} onSelect={() => void reveal(folderPath)}>
          Show folder in file manager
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
  }

  /** Where files dropped at this element land: the folder under the pointer, else the folder shown. */
  const dropFolderAt = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest('[data-kind="directory"][data-path]') : null
    return importDestination(el ? (el.getAttribute('data-path') ?? '') : currentFolder)
  }
  const onFileDragOver = (event: DragEvent) => {
    if (!isFileManagerDrag(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    const next = dropFolderAt(event.target)
    if (next !== dropTarget) setDropTarget(next)
  }
  const onFileDragLeave = (event: DragEvent) => {
    const next = event.relatedTarget
    if (!(next instanceof Node && event.currentTarget.contains(next))) setDropTarget(null)
  }
  const onFileDrop = (event: DragEvent) => {
    if (!isFileManagerDrag(event.dataTransfer)) return
    event.preventDefault()
    const destination = dropFolderAt(event.target)
    setDropTarget(null)
    void importPaths(droppedPaths(event.dataTransfer), destination)
  }

  // While Assets has the keyboard, Duplicate means the file here, not the object in the world. A file
  // has no linked duplicate, so the "as unique" key does the same.
  const onPanelKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isTypingTarget(event.target)) return
    const command = matchShortcut(event.nativeEvent)
    if ((command !== 'edit.duplicate' && command !== 'edit.duplicateUnique') || !effectiveSelected) return
    event.preventDefault()
    if (!event.repeat) void duplicateAsset(effectiveSelected)
  }

  const contextTarget = (event: MouseEvent) => {
    const el = (event.target as Element).closest('[data-path]')
    setContextPath(el ? el.getAttribute('data-path') : null)
  }

  // Facts and actions of the selected file, under the list.
  const infoNode = effectiveSelected && selectedNode?.kind === 'file' ? selectedNode : null
  const infoBar = !infoNode ? null : isModelPath(infoNode.path) ? (
    <ModelInfoBar node={infoNode} />
  ) : isSpriteSource(infoNode.path) ? (
    <AssetInfoBar node={infoNode} />
  ) : isConvertibleModelPath(infoNode.path) ? (
    <ConvertModelBar node={infoNode} />
  ) : null

  return (
    <Panel
      ref={panelRef}
      aria-label="Assets"
      className="relative"
      onKeyDown={onPanelKeyDown}
      onDragOver={onFileDragOver}
      onDragLeave={onFileDragLeave}
      onDrop={onFileDrop}
    >
      <PanelHeader
        title="Assets"
        icon={FolderTreeIcon}
        tabs={tabs}
        className="gap-3"
        actions={
          <>
            <IconButton
              label={currentFolder ? `Import files into ${currentFolder}…` : 'Import files into assets…'}
              icon={Import}
              className="mr-1"
              onClick={() => void importWithPicker(currentFolder)}
            />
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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="View options" icon={view === 'grid' ? LayoutGrid : List} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuLabel>Show files as</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={view} onValueChange={(value) => setView(value as ViewMode)}>
                  <DropdownMenuRadioItem value="grid">Grid</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="list">List</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem checked={showInternal} onCheckedChange={setShowInternal}>
                  Show project files
                </DropdownMenuCheckboxItem>
                <p className="max-w-56 px-2 pb-1.5 text-xs text-fg-subtle">Notes for the AI, the project file and settings the app keeps.</p>
              </DropdownMenuContent>
            </DropdownMenu>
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
                  dropTarget={dropTarget}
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
                    description="Import images and other files, or drag them here from your file manager. Files the AI adds show up too."
                    action={
                      <Button size="sm" icon={Import} onClick={() => void importWithPicker(currentFolder)}>
                        Import files…
                      </Button>
                    }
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
                  naming={naming?.path ?? null}
                  onName={(name) => {
                    if (naming) void nameCopy(naming, name)
                  }}
                  ariaLabel={searching ? 'Search results' : `Contents of ${currentFolder || rootName}`}
                  dropTarget={dropTarget}
                />
              )}
              </div>
              <Collapse open={infoBar !== null}>{infoBar}</Collapse>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-52">{menuFor(contextNode, currentFolder)}</ContextMenuContent>
        </ContextMenu>
      </div>
      {/* Dragging files in from the file manager: where they will go. */}
      <div
        aria-hidden={dropTarget === null}
        className={cn(
          'pointer-events-none absolute inset-x-0 top-8 bottom-0 z-10 flex items-end justify-center pb-3 transition-opacity duration-150',
          'shadow-[inset_0_0_0_2px_var(--color-accent-line)]',
          dropTarget !== null ? 'opacity-100' : 'opacity-0',
        )}
        data-testid="assets-file-drop"
      >
        <div className="flex h-7 items-center gap-2 rounded-full border border-line-strong bg-overlay/90 px-3 text-xs text-fg-muted shadow-popover backdrop-blur-sm">
          <Import size={13} strokeWidth={1.75} aria-hidden className="text-accent-hover" />
          Drop to import into <span className="font-medium text-fg">{dropTarget || 'assets'}</span>
        </div>
      </div>
    </Panel>
  )
}
