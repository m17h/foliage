# UI primitives

Import everything from `@/components/ui`. Visual test bed: `location.hash = '#gallery'` (`Gallery.tsx`).

Mount once at the root: `<TooltipProvider>` (wrap the app) and `<Toaster />`.

## Conventions

- Sizes: `sm` 24px (panels/inspector, default for fields), `md` 28px (Button default), `lg` 32px (dialogs, welcome).
- Icons: pass the lucide component, not an element: `icon={Plus}`. Sized/stroked automatically (14px in sm, 16px in md/lg, stroke 1.75).
- `className` is for layout (width, margin, flex). It is not merged against internal classes (no tailwind-merge), so don't use it to override colors/padding.
- Motion: anything that opens or closes uses `Appear` / `motionRef` or `Collapse` (see Motion below), never a bare `open ? … : null`.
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
<Slider value onChange onCommit onChangeStart onChangeEnd min={0} max={1} step={0.01} withInput unit inputClassName="w-16" marks={[default]} trackBackground={gradient} onReset={reset} dimmed />
  // marks: faint ticks (where Reset goes); trackBackground: paint the track (hue sliders); onReset: double-click; dimmed: faded, still usable (switch off)
<Select value onValueChange options={[{ value, label, icon, disabled }, 'separator', { group: 'Lights', options: [...] }]} size mixed placeholder />
  // composable: SelectRoot, SelectTrigger(size), SelectValue, SelectContent, SelectItem(icon), SelectGroup, SelectLabel, SelectSeparator
<SegmentedControl value onValueChange options={[{ value, label, icon, tooltip, shortcut }]} size fullWidth />

<DropdownMenu><DropdownMenuTrigger asChild>…</DropdownMenuTrigger><DropdownMenuContent align="start|end">
  <DropdownMenuItem icon={Copy} shortcut="Mod+D" danger inset disabled onSelect description="one short plain line" />   // description: only for rows easily mixed up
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
<ProgressBar value={42} label="Download of the update" valueText="120 MB of 387 MB" />   // value null: pulses, nothing to measure
```

Class recipes for custom controls: `fieldClass(state)`, `buttonFieldSurface`, `floatingSurface`, `buttonClassName({ variant, size })`, `menuItemClass`, `menuContentClass`, `controlHeight`, `controlIconSize`, `ICON_STROKE`.

## Motion

**Anything that opens or closes uses one of these. Nothing pops.** State changes at once (stores, focus, keys); only the picture takes its time.

| What it is | Use |
| --- | --- |
| A menu, popover, select, dialog, tooltip, toast, `Section`, `More`, `TabsContent` | The kit component: it already moves, both ways, also when the code around it just stops rendering it. |
| Something floating (absolute, fixed) that is rendered or not | `<Appear motion="rise">`, or `ref={motionRef} data-motion="rise"` on your own element |
| Something in the flow (a row, a banner, a strip, a panel beside another) | `<Collapse open={open}>` |
| A view swapped for another in the same place | `key` it and give it the class `ui-swap` (a short fade) |
| A dock or a full-size screen | Nothing to do: `shell/dock-motion.ts`, `shell/CoverScreen.tsx` |

```tsx
if (!shown) return null
return <Appear motion="drop" className="absolute top-2 …">…</Appear>      // a div; motion: rise | drop | left | right | corner | pop | dialog | fade
<nav ref={motionRef} data-motion="left" />                                  // any element; with a ref of your own: ref={useMotionRef(ref)}
<Collapse open={open} gap={4}>…</Collapse>                                  // gap: the parent's gap in px, folded away with it
<Collapse open={open} axis="x" anchor="end">…</Collapse>                    // sideways; anchor="end" for a panel on the left
<Collapse open={!!problem}>{problem ? <Row problem={problem} /> : null}</Collapse>   // keeps what it last showed while it closes
<Collapse open={item.open} appear gap={8}>…</Collapse>                      // appear: also opens when it mounts (rows added to a list)
```

- **Pick the side it lives on**: things at the bottom `rise`, at the top `drop`, at the left or right come from `left` or `right`; a panel in a corner is `corner` (with a `transform-origin`); something placed with its own `transform`, or a whole layer, is `fade`.
- **How leaving works** (`motion.ts`): a floating thing is unmounted the moment it closes. What is seen leaving is its picture: the element React let go of, put back inert and without role or test id. So `return null` is all a component needs, it can never be clicked, typed into or found while it goes, and opening it again takes over from the picture. Put the ref on the element that moves; a box that only positions it may be around it, but nothing else in that box.
- **Time and curves** are tokens in `styles/theme.css`: `--motion-open` 220 ms and `--motion-close` 160 ms (`-fast` 150 and 100 ms for menus and tooltips), `--ease-out` to arrive, `--ease-panel` for things that travel, `--ease-exit` to leave. Closing is always faster than opening. No bounce, no delays, nothing longer.
- Animate `transform` and `opacity`. Sizes only through `Collapse` and the docks.
- Dragging is never animated: what the pointer holds follows it exactly.
- Reduced motion (the system setting) is handled for CSS in `theme.css`; code asks `reducedMotion()` or `motionMs('--motion-open')` (0 then).
- Pictures of the interface wait for `motionSettled()`.

## Rules the whole app follows

- First view of a section: what it is and the two or three things people change most. Everything else goes in one `More` at the bottom of that section.
- One word per concept (object, Objects panel, Shape, Physics, Collision, Look, animation pack, layered character, AI; the full list is under Words below). Sentence case for every label, menu item, button and title; proper names keep capitals (Foliage, Pixel Studio, Plan, Controls, Tuning, Assets, Console, World, Look, Play).
- What an object is linked to is said under its name (`world/ui/AssetBar.tsx`): the asset, its folder, and who else in the scene uses it.
- Empty states: say what is missing and offer one primary action.
- Add menus come from `shell/add-items.ts` (mode-aware: a 2D scene leads with 2D); every command lives in `shell/commands.ts` and is found by the palette (Mod+K), which shows its shortcut and where else it lives.
- Show only what applies now: hide (don't disable) controls that cannot matter in the current mode; keep their space when hiding them would move other controls.
- The Add menu stays about six rows: a search field on top (type to find anything, kit pieces and the project's reusable objects included), the last three things added, then rows with families one step away in submenus (Shape, Light, Reusable objects, More). A new Add item registered in `ADD_ITEMS` and not placed lands in More by itself.
- The viewport toolbar has three groups: make (Add), change (Select, Move, Rotate, Scale, the place brush, snapping with Tool options), see (Layers in 2D, the view button "3D ▾" holding grid, framing, camera). Rare things go in Tool options, the view button's menu or Find, never a new button.
- Brushes are one family (`viewport/brush-kit.tsx`): a rail top left (what you paint with, then the eraser) and a bar (`<Doing> <what>`, Size, one other setting, More, Done). Same keys: [ ] size, Shift+[ ] strength, E eraser, Shift held erases or inverts, Esc is Done.
- Floating things over the viewport take a zone (`viewport/overlay-zones.ts`): rail top left, one bar top center (moves to the bottom when there is no room), axis gizmo top right, zoom readout bottom left, editing bars, hints and the empty-world card bottom center, the Tuning panel in a corner. Register through `use-zones.ts`; never position by hand.
- Keys that only work while something happens in the viewport are listed in `shell/shortcut-table.ts` (the Keyboard shortcuts dialog shows them); a test fails if one takes a command's key without saying so.

### Words

| Say | For | Not |
| --- | --- | --- |
| object | anything in a scene | entity, node, actor |
| Duplicate (Mod+D) | one more of the same, made right here: in the world it shares the original's assets (edit the asset and both change); in Assets it is a new file of its own | clone |
| Duplicate as unique (Mod+Shift+D) | in the world: a copy with assets of its own (edit one and the other stays the same). Not offered for something that shares nothing, where Duplicate does the same | variant, make unique, deep copy |
| asset | a file in Assets that objects are made of: a picture, a model, a reusable object's original | resource |
| Copy, Cut, Paste (Mod+C, X, V) | through the clipboard; Paste puts things at the pointer; "Paste in place" where they were | |
| reusable object | an object saved to `assets/objects` to place many times ("Save as reusable") | prefab, template |
| copy (noun), "Copy of Crate" | a placed copy of a reusable object; its file is "the original" ("Edit original", "Unlink") | instance |
| starter kit | the built-in reusable objects | |
| layer | a 2D scene's layers (Layers panel), a material's layers (under Material), each in its own place | |
| layered character | a 2D character made of parts | rig (in the interface) |
| Light and color | a sprite's own glow, shadow, outline, mixing, recolor (was "Layering") | layering |
| Mixing | how something mixes with what is behind it (blend mode); its menu says Normal, Multiply, Screen… | blend mode, How it mixes |
| fill | what fills a 2D layer: color wash, gradient, mist, clouds, vignette, light shafts | |
| Fill light | flat light everywhere (2D and 3D Look) | ambient |
| effect | a particle effect object (Add > Effect…) | VFX, particle system |
| weather, wind | the scene's weather (Look) and its wind (Look's More) | |
| decal | an image or material projected onto surfaces | sticker, projector |
| brush | anything you paint with in the viewport: place brush, terrain sculpt, paint and scatter, painting a layer on an object | |
| Sits in the ground | a surface setting that sinks rocks and walls into terrain | |
| slider | a project's own number control; with switches, choices, colors and buttons they live in the Tuning panel ("Make a slider for this") | |
| Tuning | the panel of the project's own controls (View › Tuning, Mod+7) | Sliders panel |
| Game, Here | the Tuning panel's two views: the whole game; what is selected and this scene ("Use across the game", "Only here") | global, local |
| screen filter | the project's own post-processing over the whole picture (`filters/*.filter.json`, the Look's Screen filters) | shader, post effect |
| experiment, "Try separately" | a copy of the game a conversation works in, kept out of sight; "My game" is the game itself (the switch beside the menus) | branch, fork, sandbox |
| Bring into my game | putting parts of an experiment into the game; "Throw away" ends one | merge, discard |
| game data, Data | the project's own tables and inventories (`data/`), and the screen that shows them (title bar › Data, Mod+8) | database |
| table, row, field | a table of game data ("Weapons"); one of its rows ("Iron sword"; buttons use the table's own word: "Add weapon"); a field is one of its named values ("Attack") | entry, record, column, property |
| inventory, space, slot | an inventory kind ("Bag", "Gear"); a space holds one kind of thing (or a stack of it); a slot is a named place for one thing ("Head") | container, cell |
| version, Compare, Keep this one | one of the ways a song or sound was or could be; hearing them side by side on the Sounds page ("Before", "Now", or the names the AI gave); choosing one, after which the others go | take, variant, revision, A/B |
| gear, worn look, Try on | things worn or held on a character (armor, clothes, weapons); the picture drawn on the character ("Worn look"); the character screen's Gear view and the Data row's Try on | equipment layer, attachment, paper doll |
