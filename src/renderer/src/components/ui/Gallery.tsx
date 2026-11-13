/**
 * Dev-only kitchen sink (location.hash = '#gallery'). Every primitive in its
 * variants and states on the real surfaces, plus a mock inspector column.
 */
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Box,
  Camera,
  Copy,
  Cuboid,
  Ellipsis,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Grid3x3,
  Layers,
  Lightbulb,
  Magnet,
  MousePointer2,
  Move,
  Plus,
  Rotate3d,
  Scaling,
  Search as SearchIcon,
  Settings,
  Sparkles,
  Sun,
  Trash,
  WandSparkles,
  Zap,
} from 'lucide-react'
import type { Vec3Tuple } from './VectorField'
import {
  Badge,
  Button,
  Checkbox,
  ColorField,
  ColorPicker,
  ConfirmDialog,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogClose,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  FieldRow,
  IconButton,
  Input,
  Kbd,
  KeyField,
  NumberField,
  Panel,
  PanelBody,
  PanelHeader,
  PanelToolbar,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchInput,
  SearchList,
  Section,
  SegmentedControl,
  Select,
  Separator,
  Skeleton,
  Slider,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  InlineText,
  Toaster,
  Tooltip,
  TooltipProvider,
  VectorField,
  VectorLockToggle,
  toast,
} from './index'

// --- layout helpers ------------------------------------------------------------

function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`flex flex-col rounded-lg border border-line bg-panel ${className ?? ''}`}>
      <h3 className="flex h-9 shrink-0 items-center border-b border-line px-4 text-sm font-semibold text-fg">{title}</h3>
      <div className="flex flex-col gap-4 p-4">{children}</div>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <span className="w-20 shrink-0 text-xs text-fg-subtle">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

// --- demos ---------------------------------------------------------------------

function ButtonsDemo() {
  const [loading, setLoading] = useState(false)
  return (
    <Card title="Button">
      {(['primary', 'secondary', 'ghost', 'danger', 'accent'] as const).map((variant) => (
        <Row key={variant} label={variant}>
          <Button variant={variant} size="sm">
            Small
          </Button>
          <Button variant={variant} icon={Plus}>
            Medium
          </Button>
          <Button variant={variant} size="lg">
            Large
          </Button>
          <Button variant={variant} disabled>
            Disabled
          </Button>
        </Row>
      ))}
      <Row label="states">
        <Button
          variant="primary"
          loading={loading}
          onClick={() => {
            setLoading(true)
            window.setTimeout(() => setLoading(false), 1500)
          }}
        >
          {loading ? 'Building' : 'Build'}
        </Button>
        <Button loading>Saving</Button>
        <Button trailingIcon={Ellipsis} variant="ghost">
          More
        </Button>
        <Button variant="accent" size="sm" icon={WandSparkles}>
          Fix with AI
        </Button>
      </Row>
    </Card>
  )
}

const PICK_ITEMS = [
  { value: 'PlayerController', label: 'Player Controller', description: 'Walk, run and jump with the keyboard', icon: Zap, iconClassName: 'text-accent-hover' },
  { value: 'Health', label: 'Health', description: 'Gives this object health', icon: Zap, iconClassName: 'text-accent-hover' },
  { value: 'Spin', label: 'Spin', description: 'Spins the object around', icon: Zap, iconClassName: 'text-accent-hover' },
  { value: 'Disabled', label: 'Already attached', icon: Zap, disabled: true },
]

function KeysPickersDemo() {
  const [jump, setJump] = useState('Space')
  const [fire, setFire] = useState('Mouse0')
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <Card title="KeyField · SearchList">
      <Row label="key">
        <div className="flex w-56">
          <KeyField value={jump} onChange={setJump} aria-label="Jump" />
        </div>
        <div className="flex w-56">
          <KeyField value={fire} onChange={setFire} aria-label="Fire" />
        </div>
      </Row>
      <Row label="mixed">
        <div className="flex w-56">
          <KeyField value="KeyE" mixed onChange={() => {}} aria-label="Interact" />
        </div>
      </Row>
      <Row label="list">
        <div className="w-72 rounded-lg border border-line-strong bg-overlay shadow-popover">
          <SearchList
            items={PICK_ITEMS}
            actions={[{ value: 'new', label: 'Create a new behavior…', icon: Sparkles }]}
            selected={picked}
            placeholder="Search behaviors"
            aria-label="Behaviors"
            autoFocus={false}
            onSelect={setPicked}
          />
        </div>
      </Row>
    </Card>
  )
}

type Tool = 'select' | 'move' | 'rotate' | 'scale'

function IconButtonsDemo() {
  const [tool, setTool] = useState<Tool>('move')
  const [grid, setGrid] = useState(true)
  const [snap, setSnap] = useState(false)
  const tools: { id: Tool; label: string; icon: typeof Move; key: string }[] = [
    { id: 'select', label: 'Select', icon: MousePointer2, key: 'Q' },
    { id: 'move', label: 'Move', icon: Move, key: 'W' },
    { id: 'rotate', label: 'Rotate', icon: Rotate3d, key: 'E' },
    { id: 'scale', label: 'Scale', icon: Scaling, key: 'R' },
  ]
  return (
    <Card title="IconButton">
      <Row label="toolbar">
        <div className="flex items-center gap-0.5 rounded-md border border-line bg-panel p-0.5">
          {tools.map((t) => (
            <IconButton
              key={t.id}
              label={t.label}
              icon={t.icon}
              shortcut={t.key}
              pressed={tool === t.id}
              onClick={() => setTool(t.id)}
              tooltipSide="bottom"
            />
          ))}
          <Separator orientation="vertical" className="mx-0.5 my-1" />
          <IconButton label="Show grid" icon={Grid3x3} pressed={grid} onClick={() => setGrid(!grid)} shortcut="G" />
          <IconButton label="Snap" icon={Magnet} pressed={snap} onClick={() => setSnap(!snap)} shortcut="Mod+J" />
        </div>
      </Row>
      <Row label="ghost">
        <IconButton label="Settings" icon={Settings} size="sm" />
        <IconButton label="Settings" icon={Settings} size="md" />
        <IconButton label="Settings" icon={Settings} size="lg" />
        <IconButton label="Disabled" icon={Settings} disabled />
      </Row>
      <Row label="subtle">
        <IconButton label="Add" icon={Plus} variant="subtle" size="sm" />
        <IconButton label="Add" icon={Plus} variant="subtle" size="md" />
        <IconButton label="Add" icon={Plus} variant="subtle" size="lg" />
        <IconButton label="Toggled" icon={Eye} variant="subtle" pressed />
      </Row>
    </Card>
  )
}

function InputsDemo() {
  const [search, setSearch] = useState('cube')
  const [name, setName] = useState('Main Camera')
  const [prompt, setPrompt] = useState('Add a rotating cube above the ground plane and make it glow softly.')
  const [label, setLabel] = useState('Open map')
  const [note, setNote] = useState('')
  return (
    <Card title="Input · SearchInput · Textarea · InlineText">
      <Row label="sizes">
        <Input size="sm" placeholder="Small (24)" className="w-36" />
        <Input size="md" placeholder="Medium (28)" className="w-36" />
        <Input size="lg" placeholder="Large (32)" className="w-36" />
      </Row>
      <Row label="slots">
        <Input value={name} onChange={(e) => setName(e.target.value)} icon={Camera} className="w-44" aria-label="Name" />
        <Input defaultValue="60" trailing={<span className="pr-1.5 text-xs">fps</span>} className="w-20" aria-label="Frame rate" />
        <Input defaultValue="assets/models/tree.glb" mono className="w-52" aria-label="Path" />
      </Row>
      <Row label="states">
        <Input defaultValue="bad name/" invalid className="w-36" aria-label="Invalid" />
        <Input defaultValue="Disabled" disabled className="w-36" aria-label="Disabled" />
      </Row>
      <Row label="search">
        <SearchInput value={search} onValueChange={setSearch} placeholder="Search hierarchy" className="w-56" />
        <SearchInput value="" onValueChange={() => {}} size="md" className="w-56" />
      </Row>
      <Row label="inline">
        <div className="w-40">
          <InlineText value={label} onCommit={setLabel} required className="text-sm font-medium text-fg" aria-label="Action name" />
        </div>
        <div className="w-52">
          <InlineText value={note} onCommit={setNote} placeholder="Add a description" className="text-xs text-fg-subtle" aria-label="Description" />
        </div>
      </Row>
      <Row label="textarea">
        <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} minRows={2} maxRows={5} className="max-w-96" />
      </Row>
    </Card>
  )
}

function NumberFieldsDemo() {
  const [a, setA] = useState(1.5)
  const [angle, setAngle] = useState(90)
  const [count, setCount] = useState(12)
  const [pos, setPos] = useState<Vec3Tuple>([0, 1.25, -3])
  const [scale, setScale] = useState<Vec3Tuple>([1, 2, 1])
  const [log, setLog] = useState('—')
  return (
    <Card title="NumberField · VectorField">
      <Row label="number">
        <NumberField value={a} onChange={setA} className="w-20" aria-label="Value" />
        <NumberField value={angle} onChange={setAngle} unit="°" step={1} label="R" className="w-20" />
        <NumberField value={count} onChange={setCount} step={1} precision={0} min={0} max={64} label="N" className="w-20" />
        <NumberField value={0} mixed onChange={() => {}} label="M" className="w-20" />
        <NumberField value={3} disabled className="w-20" aria-label="Disabled" />
      </Row>
      <Row label="size md">
        <NumberField value={a} onChange={setA} size="md" label="W" className="w-28" />
      </Row>
      <Row label="vector">
        <div className="w-72">
          <VectorField
            value={pos}
            aria-label="Position"
            onChange={setPos}
            onScrubStart={() => setLog('scrub start')}
            onScrubEnd={(v) => setLog(`scrub end → ${v.join(', ')}`)}
            onCommit={(v) => {
              setPos(v)
              setLog(`commit → ${v.join(', ')}`)
            }}
            reserveLockSpace
          />
        </div>
      </Row>
      <Row label="locked">
        <div className="w-72">
          <VectorField value={scale} aria-label="Scale" onChange={setScale} lockable defaultLocked />
        </div>
      </Row>
      <Row label="mixed">
        <div className="w-72">
          <VectorField value={[1, 0, 0]} mixed={[false, true, false]} onChange={() => {}} reserveLockSpace />
        </div>
      </Row>
      <p className="text-xs text-fg-subtle">
        Drag a field to scrub (Shift fine, Ctrl coarse), click to type (try <span className="font-mono">2*3</span>), arrows step.
        Last event: <span className="text-fg-muted tabular">{log}</span>
      </p>
    </Card>
  )
}

function ColorDemo() {
  const [color, setColor] = useState('#4c8dff')
  const [color2, setColor2] = useState('#f2834a')
  return (
    <Card title="ColorField · ColorPicker">
      <Row label="field">
        <ColorField value={color} onChange={setColor} className="w-36" />
        <ColorField value={color2} onChange={setColor2} size="md" className="w-36" />
        <ColorField value="#ffffff" mixed onChange={() => {}} className="w-36" />
        <ColorField value="#7fd04a" disabled className="w-36" />
      </Row>
      <Row label="picker">
        <div className="rounded-lg border border-line-strong bg-overlay p-3 shadow-popover">
          <ColorPicker value={color} onChange={setColor} />
        </div>
      </Row>
    </Card>
  )
}

function TogglesDemo() {
  const [checked, setChecked] = useState(true)
  const [on, setOn] = useState(true)
  const [space, setSpace] = useState<'local' | 'world'>('world')
  const [view, setView] = useState<'lit' | 'unlit' | 'wire'>('lit')
  const [align, setAlign] = useState<'grid' | 'list'>('grid')
  return (
    <Card title="Checkbox · Switch · SegmentedControl">
      <Row label="checkbox">
        <Checkbox checked={checked} onCheckedChange={setChecked} aria-label="Checked" />
        <Checkbox checked={false} aria-label="Unchecked" />
        <Checkbox checked="indeterminate" aria-label="Mixed" />
        <Checkbox checked disabled aria-label="Disabled" />
        <Checkbox checked={checked} onCheckedChange={setChecked} label="Cast shadows" />
      </Row>
      <Row label="switch">
        <Switch checked={on} onCheckedChange={setOn} aria-label="Toggle" />
        <Switch checked={false} aria-label="Off" />
        <Switch checked disabled aria-label="Disabled" />
        <Switch checked={on} onCheckedChange={setOn} label="Auto-save scenes" className="w-48" />
      </Row>
      <Row label="segmented">
        <SegmentedControl
          value={space}
          onValueChange={setSpace}
          aria-label="Transform space"
          options={[
            { value: 'local', label: 'Local' },
            { value: 'world', label: 'World' },
          ]}
        />
        <SegmentedControl
          value={view}
          onValueChange={setView}
          aria-label="Shading"
          options={[
            { value: 'lit', label: 'Lit', icon: Sun },
            { value: 'unlit', label: 'Unlit', icon: Lightbulb },
            { value: 'wire', label: 'Wire', icon: Grid3x3 },
          ]}
        />
        <SegmentedControl
          value={align}
          onValueChange={setAlign}
          aria-label="View"
          options={[
            { value: 'grid', icon: Grid3x3, tooltip: 'Grid view' },
            { value: 'list', icon: Layers, tooltip: 'List view' },
          ]}
        />
      </Row>
    </Card>
  )
}

const SHAPES = [
  { value: 'box', label: 'Box', icon: Box },
  { value: 'sphere', label: 'Sphere' },
  { value: 'plane', label: 'Plane' },
  { value: 'cylinder', label: 'Cylinder' },
  { value: 'cone', label: 'Cone' },
  { value: 'capsule', label: 'Capsule' },
  { value: 'torus', label: 'Torus' },
] as const

type Shape = (typeof SHAPES)[number]['value']

function SliderSelectDemo() {
  const [v, setV] = useState(0.65)
  const [v2, setV2] = useState(45)
  const [shape, setShape] = useState<Shape>('box')
  const [light, setLight] = useState('point')
  return (
    <Card title="Slider · Select">
      <Row label="slider">
        <div className="w-48">
          <Slider value={v} onChange={setV} aria-label="Roughness" />
        </div>
        <div className="w-64">
          <Slider value={v2} onChange={setV2} min={1} max={179} step={1} unit="°" withInput aria-label="Angle" />
        </div>
        <div className="w-40">
          <Slider value={0.3} disabled aria-label="Disabled" />
        </div>
      </Row>
      <Row label="select">
        <Select value={shape} onValueChange={setShape} options={SHAPES} className="w-36" aria-label="Shape" />
        <Select
          value={light}
          onValueChange={setLight}
          size="md"
          className="w-40"
          aria-label="Light"
          options={[
            {
              group: 'Lights',
              options: [
                { value: 'directional', label: 'Directional', icon: Sun },
                { value: 'point', label: 'Point', icon: Lightbulb },
                { value: 'spot', label: 'Spot', icon: Lightbulb },
              ],
            },
            'separator',
            { value: 'ambient', label: 'Ambient', icon: Sparkles },
          ]}
        />
        <Select value="box" mixed options={SHAPES} className="w-28" aria-label="Mixed" />
        <Select placeholder="Disabled" options={SHAPES} disabled className="w-28" aria-label="Disabled" />
      </Row>
    </Card>
  )
}

function MenusDemo() {
  const [showGrid, setShowGrid] = useState(true)
  const [showGizmos, setShowGizmos] = useState(false)
  const [camera, setCamera] = useState('perspective')
  return (
    <Card title="DropdownMenu · ContextMenu">
      <Row label="dropdown">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button icon={Plus} data-gallery="open-menu">
              Add
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>Create</DropdownMenuLabel>
            <DropdownMenuItem icon={Cuboid} shortcut="Mod+Shift+N">
              Empty entity
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon={Box}>Mesh</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {SHAPES.map((s) => (
                  <DropdownMenuItem key={s.value}>{s.label}</DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem icon={Lightbulb}>Light</DropdownMenuItem>
            <DropdownMenuItem icon={Camera}>Camera</DropdownMenuItem>
            <DropdownMenuItem icon={Folder} disabled>
              Prefab
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>View</DropdownMenuLabel>
            <DropdownMenuCheckboxItem checked={showGrid} onCheckedChange={setShowGrid} shortcut="G">
              Grid
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={showGizmos} onCheckedChange={setShowGizmos}>
              Gizmos
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={camera} onValueChange={setCamera}>
              <DropdownMenuRadioItem value="perspective">Perspective</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="orthographic">Orthographic</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Trash} danger shortcut="Delete">
              Delete selection
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More actions" icon={Ellipsis} variant="subtle" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={Copy} shortcut="Mod+D">
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem icon={EyeOff} shortcut="H">
              Hide
            </DropdownMenuItem>
            <DropdownMenuItem inset>Rename</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Trash} danger>
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Row>
      <Row label="context">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              data-gallery="context-area"
              className="flex h-20 w-72 items-center justify-center rounded-md border border-dashed border-line-strong text-xs text-fg-subtle"
            >
              Right-click here
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem icon={Copy} shortcut="Mod+C">
              Copy
            </ContextMenuItem>
            <ContextMenuItem inset shortcut="Mod+V">
              Paste
            </ContextMenuItem>
            <ContextMenuItem icon={FolderOpen}>Reveal in Explorer</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem icon={Trash} danger shortcut="Delete">
              Delete
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </Row>
    </Card>
  )
}

function OverlaysDemo() {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [projectName, setProjectName] = useState('My Game')
  return (
    <Card title="Popover · Dialog · Toast · Tooltip">
      <Row label="popover">
        <Popover>
          <PopoverTrigger asChild>
            <Button icon={Settings} data-gallery="open-popover">
              Snapping
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64">
            <div className="flex flex-col gap-1">
              <p className="mb-1 text-sm font-semibold">Snapping</p>
              <Field label="Move">
                <NumberField value={0.25} onChange={() => {}} unit=" m" aria-label="Move snap" />
              </Field>
              <Field label="Rotate">
                <NumberField value={15} step={1} onChange={() => {}} unit="°" aria-label="Rotate snap" />
              </Field>
              <Field label="Enabled">
                <Checkbox checked aria-label="Snapping enabled" />
              </Field>
            </div>
          </PopoverContent>
        </Popover>
      </Row>
      <Row label="dialog">
        <Dialog>
          <DialogTrigger asChild>
            <Button data-gallery="open-dialog">New project</Button>
          </DialogTrigger>
          <DialogContent
            title="Create project"
            description="Projects are folders on disk. Agents can read and edit everything inside."
            footer={
              <>
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button variant="primary" onClick={() => toast.success(`Created ${projectName}`)}>
                    Create project
                  </Button>
                </DialogClose>
              </>
            }
          >
            <div className="flex flex-col gap-3 pt-1">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs text-fg-muted">Name</span>
                <Input size="md" value={projectName} onChange={(e) => setProjectName(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs text-fg-muted">Location</span>
                <Input size="md" mono defaultValue="C:\Users\dev\Games" trailing={<Button size="sm" variant="ghost">Browse</Button>} />
              </label>
            </div>
          </DialogContent>
        </Dialog>
        <Button variant="danger" icon={Trash} onClick={() => setConfirmOpen(true)} data-gallery="open-confirm">
          Delete scene
        </Button>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          danger
          title="Delete “Level 1”?"
          description="The scene file will be moved to the trash. Entities referenced by other scenes are not affected."
          confirmLabel="Delete scene"
          onConfirm={() => new Promise((resolve) => window.setTimeout(resolve, 800)).then(() => toast('Scene deleted'))}
        />
      </Row>
      <Row label="toast">
        <Button size="sm" onClick={() => toast.success('Scene saved', { description: 'level-1.scene.json' })} data-gallery="toast">
          Success
        </Button>
        <Button
          size="sm"
          onClick={() =>
            toast.error('Build failed', {
              description: 'scripts/player.ts(14,3): Property "jump" does not exist.',
              action: { label: 'Open file', onClick: () => {} },
            })
          }
        >
          Error
        </Button>
        <Button size="sm" onClick={() => toast.info('Agent finished', { description: 'Added 3 entities to the scene.' })}>
          Info
        </Button>
        <Button size="sm" onClick={() => toast.warning('Unsaved changes')}>
          Warning
        </Button>
      </Row>
      <Row label="tooltip">
        <Tooltip content="Play in editor" shortcut="Mod+P">
          <Button size="sm">Hover me</Button>
        </Tooltip>
        <span className="flex items-center gap-2 text-xs text-fg-subtle">
          <Kbd keys="Mod+Shift+P" /> <Kbd keys="W" /> <Kbd keys="Alt+Enter" />
        </span>
      </Row>
    </Card>
  )
}

function TabsFeedbackDemo() {
  return (
    <Card title="Tabs · Badge · Spinner · Skeleton · EmptyState">
      <Tabs defaultValue="console" className="overflow-hidden rounded-md border border-line bg-panel">
        <TabsList>
          <TabsTrigger value="assets">Assets</TabsTrigger>
          <TabsTrigger value="console" count={3}>
            Console
          </TabsTrigger>
          <TabsTrigger value="problems">Problems</TabsTrigger>
        </TabsList>
        <TabsContent value="console" className="flex flex-col gap-1.5 p-3 font-mono text-xs text-fg-muted">
          <span>[12:04:51] Scene loaded in 182 ms</span>
          <span className="text-warning">[12:04:52] Texture “grass.png” is not a power of two</span>
          <span>[12:04:58] Agent connected</span>
        </TabsContent>
        <TabsContent value="assets" className="p-3 text-xs text-fg-subtle">
          Assets
        </TabsContent>
        <TabsContent value="problems" className="p-3 text-xs text-fg-subtle">
          No problems
        </TabsContent>
      </Tabs>
      <Tabs defaultValue="chat">
        <TabsList variant="pill">
          <TabsTrigger value="chat">Chat</TabsTrigger>
          <TabsTrigger value="plan">Plan</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
      </Tabs>
      <Row label="badge">
        <Badge>Neutral</Badge>
        <Badge variant="accent">Beta</Badge>
        <Badge variant="success" dot>
          Running
        </Badge>
        <Badge variant="warning">3 warnings</Badge>
        <Badge variant="danger">Error</Badge>
        <Badge variant="info" size="md">
          Agent
        </Badge>
      </Row>
      <Row label="loading">
        <Spinner />
        <Spinner size={16} className="text-accent" />
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-2.5 w-40" />
          <Skeleton className="h-2.5 w-28" />
        </div>
      </Row>
      <div className="rounded-md border border-line bg-panel">
        <EmptyState
          icon={SearchIcon}
          title="No assets match “tree”"
          description="Try a different search, or import models into the assets folder."
          action={
            <Button size="sm" icon={Plus}>
              Import asset
            </Button>
          }
          className="min-h-0 py-6"
        />
      </div>
    </Card>
  )
}

// --- mock inspector ------------------------------------------------------------

interface MockEntity {
  name: string
  enabled: boolean
  position: Vec3Tuple
  rotation: Vec3Tuple
  scale: Vec3Tuple
  shape: Shape
  color: string
  metalness: number
  roughness: number
  castShadow: boolean
  receiveShadow: boolean
}

function MockInspector() {
  const [e, setE] = useState<MockEntity>({
    name: 'Crate',
    enabled: true,
    position: [2.5, 0.5, -1.25],
    rotation: [0, 45, 0],
    scale: [1, 1, 1],
    shape: 'box',
    color: '#b9bec9',
    metalness: 0,
    roughness: 0.65,
    castShadow: true,
    receiveShadow: true,
  })
  const [scaleLocked, setScaleLocked] = useState(true)
  const set = useCallback(<K extends keyof MockEntity>(key: K, value: MockEntity[K]) => {
    setE((prev) => ({ ...prev, [key]: value }))
  }, [])

  return (
    <Panel className="[--field-label-width:96px]">
      <PanelHeader
        title="Inspector"
        actions={
          <>
            <IconButton label="Lock inspector" icon={Eye} />
            <IconButton label="Inspector options" icon={Ellipsis} />
          </>
        }
      />
      <PanelToolbar>
        <Checkbox checked={e.enabled} onCheckedChange={(v) => set('enabled', v)} aria-label="Enabled" />
        <Input value={e.name} onChange={(ev) => set('name', ev.target.value)} className="flex-1" aria-label="Entity name" />
      </PanelToolbar>
      <PanelBody>
        <Section
          title="Transform"
          icon={Move}
          actions={<IconButton label="Transform options" icon={Ellipsis} />}
        >
          <Field label="Position">
            <VectorField value={e.position} onChange={(v) => set('position', v)} aria-label="Position" />
          </Field>
          <Field label="Rotation">
            <VectorField
              value={e.rotation}
              onChange={(v) => set('rotation', v)}
              step={1}
              unit="°"
              aria-label="Rotation"
            />
          </Field>
          <Field label="Scale" accessory={<VectorLockToggle locked={scaleLocked} onLockedChange={setScaleLocked} />}>
            <VectorField value={e.scale} onChange={(v) => set('scale', v)} aria-label="Scale" locked={scaleLocked} />
          </Field>
        </Section>
        <Section
          title="Mesh"
          icon={Box}
          actions={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="Mesh options" icon={Ellipsis} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem>Reset</DropdownMenuItem>
                <DropdownMenuItem icon={Copy}>Copy component</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={Trash} danger>
                  Remove component
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
        >
          <Field label="Shape">
            <Select value={e.shape} onValueChange={(v) => set('shape', v)} options={SHAPES} className="flex-1" aria-label="Shape" />
          </Field>
          <Field label="Color">
            <ColorField value={e.color} onChange={(v) => set('color', v)} className="flex-1" />
          </Field>
          <Field label="Metalness">
            <Slider value={e.metalness} onChange={(v) => set('metalness', v)} withInput aria-label="Metalness" />
          </Field>
          <Field label="Roughness">
            <Slider value={e.roughness} onChange={(v) => set('roughness', v)} withInput aria-label="Roughness" />
          </Field>
          <Field label="Cast shadows">
            <Checkbox checked={e.castShadow} onCheckedChange={(v) => set('castShadow', v)} aria-label="Cast shadows" />
          </Field>
          <Field label="Receive shadows">
            <Checkbox checked={e.receiveShadow} onCheckedChange={(v) => set('receiveShadow', v)} aria-label="Receive shadows" />
          </Field>
        </Section>
        <Section title="Light" icon={Lightbulb} defaultOpen={false}>
          <Field label="Intensity">
            <NumberField value={1} onChange={() => {}} aria-label="Intensity" />
          </Field>
        </Section>
        <Section title="Camera" icon={Camera}>
          <Field label="Projection">
            <SegmentedControl
              value="perspective"
              onValueChange={() => {}}
              fullWidth
              options={[
                { value: 'perspective', label: 'Perspective' },
                { value: 'orthographic', label: 'Ortho' },
              ]}
            />
          </Field>
          <Field label="Clip planes">
            <FieldRow>
              <NumberField value={0.1} label="N" onChange={() => {}} />
              <NumberField value={1000} label="F" onChange={() => {}} />
            </FieldRow>
          </Field>
        </Section>
        <div className="p-3">
          <Button icon={Plus} fullWidth>
            Add component
          </Button>
        </div>
      </PanelBody>
    </Panel>
  )
}

// --- page ----------------------------------------------------------------------

/** Component gallery, shown when `location.hash === '#gallery'`. */
export function Gallery() {
  return (
    <TooltipProvider>
      <div className="flex h-full flex-col bg-app">
        <header className="app-drag flex h-(--titlebar-height) shrink-0 items-center gap-2 border-b border-line bg-panel px-4">
          <span className="text-sm font-semibold text-fg">Component gallery</span>
          <Badge>dev</Badge>
          <span className="text-xs text-fg-subtle">src/renderer/src/components/ui</span>
        </header>
        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1 overflow-y-auto p-5">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <div className="flex flex-col gap-4">
                <ButtonsDemo />
                <IconButtonsDemo />
                <InputsDemo />
                <TogglesDemo />
                <TabsFeedbackDemo />
              </div>
              <div className="flex flex-col gap-4">
                <NumberFieldsDemo />
                <SliderSelectDemo />
                <MenusDemo />
                <OverlaysDemo />
                <ColorDemo />
                <KeysPickersDemo />
              </div>
            </div>
          </main>
          <aside className="w-80 shrink-0 border-l border-line">
            <MockInspector />
          </aside>
        </div>
      </div>
      <Toaster />
    </TooltipProvider>
  )
}
