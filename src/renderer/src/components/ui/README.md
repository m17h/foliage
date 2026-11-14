# UI primitives

Import everything from `@/components/ui`. Visual test bed: `location.hash = '#gallery'` (`Gallery.tsx`).

Mount once at the root: `<TooltipProvider>` (wrap the app) and `<Toaster />`.

## Conventions

- Sizes: `sm` 24px (panels/inspector, default for fields), `md` 28px (Button default), `lg` 32px (dialogs, welcome).
- Icons: pass the lucide component, not an element: `icon={Plus}`. Sized/stroked automatically (14px in sm, 16px in md/lg, stroke 1.75).
- `className` is for layout (width, margin, flex). It is not merged against internal classes (no tailwind-merge), so don't use it to override colors/padding.
- Undo model for continuous controls: `onChange` = live (each frame while dragging/scrubbing), `onScrubStart`/`onScrubEnd` (NumberField, VectorField) or `onChangeStart`/`onChangeEnd` (Slider, ColorField) bracket a gesture, `onCommit` = discrete change (typed, stepped, preset). If `onCommit` is omitted, discrete changes go to `onChange`, so simple callers need only `onChange`.
- Inputs that handle Escape themselves (editing NumberField, hex fields, non-empty SearchInput) carry `data-ui-consume-escape`; Dialog/Popover ignore that Escape so the first press only cancels the edit.

## Cheat sheet

```tsx
<Button variant="primary|secondary|ghost|danger|accent" size="sm|md|lg" icon={Plus} trailingIcon={ChevronDown} loading fullWidth asChild />
  // accent: soft accent tint for actions handed to the agent ("Fix with AI"); fine to repeat in lists, unlike primary
<IconButton label="Move" icon={Move} shortcut="W" pressed={on} variant="ghost|subtle" size="sm|md|lg" tooltipSide="bottom" tooltip={false} />
<Tooltip content="Play" shortcut="Mod+P" side="bottom"><button /></Tooltip>      <Kbd keys="Mod+Shift+S" />   formatShortcut('Mod+S')

<Input size="sm" icon={Search} trailing={<span>m</span>} invalid mono />
<SearchInput value={q} onValueChange={setQ} placeholder="Search hierarchy" />
<SearchList items={[{ value, label, description, icon, iconClassName, hint, keywords, disabled }]} onSelect={(v) => …}
  actions={[{ value: 'new', label: 'Create…', icon: Sparkles }]} selected={v} header={note} empty="Nothing here" aria-label="Behaviors" autoFocus maxHeight={280} />
  // searchable, keyboard-driven list for popovers (Up/Down/Enter); `actions` stay pinned below the list
  // item.group: heading shown while nothing is typed (consecutive items share it); rank={(items, needle) => items} custom search order
<Textarea minRows={2} maxRows={8} bare />
<InlineText value={name} onCommit={rename} placeholder="Add a description" required autoEdit onEditingChange aria-label="Name" className="text-sm" />
  // text that becomes a field on click / Enter / F2; Enter or blur saves, Esc reverts. Has 4px side padding: offset with -ml-1 to align

<NumberField value={v} onChange={live} onCommit={commit} onScrubStart={begin} onScrubEnd={end}
  min max step={0.1} scrubStep precision={3} label="X" labelClassName="text-axis-x" unit="°" mixed size="sm|md" />
<VectorField value={[x, y, z]} onChange onCommit onScrubStart onScrubEnd step unit="°" mixed={[false, true, false]}
  lockable | locked={l} defaultLocked onLockedChange reserveLockSpace aria-label="Position" axes={[0, 1]} labels axisNames />
  // axes: components shown (2D: [0, 1]); hidden ones keep their value and the lock ignores them
<Field label="Scale" accessory={<VectorLockToggle locked={l} onLockedChange={setL} />}><VectorField locked={l} … /></Field>
<ColorField value="#rrggbb" onChange onCommit onChangeStart onChangeEnd presets mixed />
<KeyField value="Space" onChange={(code) => …} mixed allowMouse aria-label="Jump" />   // click, then press a key or mouse button; Esc cancels
keyDisplayName('ShiftLeft') // "Left Shift" · keyDisplayName('Mouse0') // "Left mouse button" · mouseButtonCode(2) // "Mouse2"
<ColorPicker value onChange onCommit onChangeStart onChangeEnd presets />

<Checkbox checked={b | 'indeterminate'} onCheckedChange={(b) => …} label="Cast shadows" />
<Switch checked onCheckedChange label="Auto-save" />
<Slider value onChange onCommit onChangeStart onChangeEnd min={0} max={1} step={0.01} withInput unit inputClassName="w-16" />
<Select value onValueChange options={[{ value, label, icon, disabled }, 'separator', { group: 'Lights', options: [...] }]} size mixed placeholder />
  // composable: SelectRoot, SelectTrigger(size), SelectValue, SelectContent, SelectItem(icon), SelectGroup, SelectLabel, SelectSeparator
<SegmentedControl value onValueChange options={[{ value, label, icon, tooltip, shortcut }]} size fullWidth />

<DropdownMenu><DropdownMenuTrigger asChild>…</DropdownMenuTrigger><DropdownMenuContent align="start|end">
  <DropdownMenuItem icon={Copy} shortcut="Mod+D" danger inset disabled onSelect />
  <DropdownMenuCheckboxItem checked onCheckedChange shortcut />  <DropdownMenuRadioGroup value onValueChange><DropdownMenuRadioItem value /></…>
  <DropdownMenuLabel inset />  <DropdownMenuSeparator />  <DropdownMenuGroup />
  <DropdownMenuSub><DropdownMenuSubTrigger icon>…</DropdownMenuSubTrigger><DropdownMenuSubContent>…</DropdownMenuSubContent></DropdownMenuSub>
</DropdownMenuContent></DropdownMenu>
// ContextMenu*: same parts; <ContextMenu><ContextMenuTrigger asChild><div/></ContextMenuTrigger><ContextMenuContent>…

<Popover><PopoverTrigger asChild /><PopoverContent padded side align className="w-64" /></Popover>   PopoverAnchor, PopoverClose
<Dialog open onOpenChange><DialogTrigger asChild /><DialogContent title description footer={<>…</>} size="sm|md|lg" hideClose>body</DialogContent></Dialog>   DialogClose, DialogFooter
<ConfirmDialog open onOpenChange title description confirmLabel cancelLabel danger onConfirm={async () => …} />
toast('Saved') · toast.success / info / warning / error(message, { description, action: { label, onClick }, duration, id }) · toast.dismiss(id?)

<Tabs value onValueChange><TabsList variant="underline|pill"><TabsTrigger value icon count /></TabsList><TabsContent value /></Tabs>
<Panel><PanelHeader title icon count badge actions tabs={<tablist/>} /><PanelToolbar /><PanelBody padded /><PanelFooter /></Panel>
  // tabs: replaces icon + title (title stays as the accessible name), for docks hosting several panels
<Section title icon actions defaultOpen open onOpenChange storageKey collapsible contentClassName>…Field rows…</Section>
<More id="inspector.sprite" count={3} changed={!isDefault}>…Field rows…</More>
  // THE disclosure: last row of a section, always "More", chevron first, open state remembered per id (kind of section)
  // in localStorage `ui.more.<id>`; `changed` puts a dot on it instead of forcing it open. Use it, don't hand-roll one.
<Field label hint htmlFor alignTop accessory>control</Field>   <FieldRow>{two or more controls}</FieldRow>   // label width: --field-label-width (default 80px)
<EmptyState icon title description action />   <Separator orientation />   <ScrollArea axis />   <Badge variant="neutral|accent|success|warning|danger|info" size dot />
<Spinner size label />   <Skeleton className="h-3 w-24" />   <Icon icon={Box} size={14} />
```

Class recipes for custom controls: `fieldClass(state)`, `buttonFieldSurface`, `floatingSurface`, `buttonClassName({ variant, size })`, `menuItemClass`, `menuContentClass`, `controlHeight`, `controlIconSize`, `ICON_STROKE`.

## Rules the whole app follows

- First view of a section: what it is and the two or three things people change most. Everything else goes in one `More` at the bottom of that section.
- One word per concept (object, Objects panel, Shape, Physics, Collision, Look, animation pack, layered character, AI). Sentence case for every label, menu item, button and title; proper names keep capitals (Foliage, Pixel Studio, Plan, Controls, Assets, Console, World, Look, Play).
- Empty states: say what is missing and offer one primary action.
- Add menus come from `shell/add-items.ts` (mode-aware: a 2D scene leads with 2D); every command lives in `shell/commands.ts` and is found by the palette (Mod+K), which shows its shortcut and where else it lives.
- Show only what applies now: hide (don't disable) controls that cannot matter in the current mode; keep their space when hiding them would move other controls.
