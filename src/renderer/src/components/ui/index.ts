/**
 * Editor UI primitives. Import from `@/components/ui`.
 * Visual test bed: set `location.hash = '#gallery'`.
 */
import './ui.css'

// Foundations
export { Icon, renderIcon } from './icon'
export type { IconProps, IconSource } from './icon'
export {
  CONSUME_ESCAPE_ATTR,
  ICON_STROKE,
  buttonFieldSurface,
  controlHeight,
  controlIconSize,
  fieldClass,
  fieldSurface,
  floatingSurface,
  keepOpenForEditingEscape,
} from './styles'
export type { ControlSize } from './styles'
export { clamp, decimalsOf, evaluateExpression, formatNumber, parseNumberInput, roundTo } from './number'
export { DEFAULT_COLOR_PRESETS, hexToHsv, hexToRgb, hsvToHex, normalizeHex, rgbToHex } from './color'
export type { Hsv } from './color'

// Motion: anything that opens or closes (README.md, Motion)
export { Appear, useMotionRef } from './Appear'
export type { AppearProps } from './Appear'
export { Collapse } from './Collapse'
export type { CollapseProps } from './Collapse'
export { motionMs, motionRef, motionSettled, reducedMotion } from './motion'
export type { Motion } from './motion'

// Buttons
export { Button, buttonClassName } from './Button'
export type { ButtonProps, ButtonVariant } from './Button'
export { IconButton } from './IconButton'
export type { IconButtonProps, IconButtonVariant } from './IconButton'

// Tooltip and shortcuts
export { Tooltip, TooltipProvider } from './Tooltip'
export type { TooltipProps, TooltipProviderProps } from './Tooltip'
export { Kbd, formatShortcut, isMac, shortcutKeys } from './Kbd'
export type { KbdProps } from './Kbd'

// Text entry
export { Input } from './Input'
export type { InputProps } from './Input'
export { SearchInput } from './SearchInput'
export type { SearchInputProps } from './SearchInput'
export { SearchList } from './SearchList'
export type { SearchListItem, SearchListProps } from './SearchList'
export { Textarea } from './Textarea'
export type { TextareaProps } from './Textarea'
export { InlineText } from './InlineText'
export type { InlineTextProps } from './InlineText'

// Inspector fields
export { NumberField } from './NumberField'
export type { NumberFieldProps } from './NumberField'
export { VectorField, VectorLockToggle } from './VectorField'
export type { Vec3Tuple, VectorFieldProps, VectorLockToggleProps } from './VectorField'
export { ColorField } from './ColorField'
export type { ColorFieldProps } from './ColorField'
export { ColorPicker } from './ColorPicker'
export type { ColorPickerProps } from './ColorPicker'
export { KeyField } from './KeyField'
export type { KeyFieldProps } from './KeyField'
export { isMouseCode, keyDisplayName, mouseButtonCode } from './key-names'
export type { KeyPlatform } from './key-names'

// Toggles and choices
export { Checkbox } from './Checkbox'
export type { CheckboxProps } from './Checkbox'
export { Switch } from './Switch'
export type { SwitchProps } from './Switch'
export { Slider } from './Slider'
export type { SliderProps } from './Slider'
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectRoot,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './Select'
export type { SelectItemProps, SelectOption, SelectOptionEntry, SelectProps, SelectTriggerProps } from './Select'
export { SegmentedControl } from './SegmentedControl'
export type { SegmentedControlProps, SegmentedOption } from './SegmentedControl'

// Menus
export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './Menu'
export type { MenuRowProps } from './Menu'
export { MenuItemContent, menuContentClass, menuItemClass, menuLabelClass, menuSeparatorClass } from './menuStyles'

// Overlays
export { Popover, PopoverAnchor, PopoverClose, PopoverContent, PopoverTrigger } from './Popover'
export type { PopoverContentProps } from './Popover'
export { ConfirmDialog, Dialog, DialogClose, DialogContent, DialogFooter, DialogTrigger } from './Dialog'
export type { ConfirmDialogProps, DialogContentProps, DialogSize } from './Dialog'
export { Toaster, toast, useToastsShown } from './Toast'
export type { ToastAction, ToastKind, ToastOptions } from './Toast'

// Navigation and layout
export { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs'
export type { TabsListProps, TabsTriggerProps, TabsVariant } from './Tabs'
export { Panel, PanelBody, PanelFooter, PanelHeader, PanelToolbar } from './Panel'
export type { PanelBodyProps, PanelHeaderProps } from './Panel'
export { Section } from './Section'
export type { SectionProps } from './Section'
export { More } from './More'
export type { MoreProps } from './More'
export { createDisclosureMemory, disclosureMemory } from './disclosure-memory'
export { Field, FieldRow } from './Field'
export { FieldMarks, FieldScope, SectionBadges, useFieldMark, useSectionBadge, type FieldMarker, type SectionBadger } from './field-mark'
export type { FieldProps } from './Field'
export { EmptyState } from './EmptyState'
export type { EmptyStateProps } from './EmptyState'
export { Separator } from './Separator'
export { ScrollArea } from './ScrollArea'
export type { ScrollAreaProps } from './ScrollArea'
export { Badge } from './Badge'
export type { BadgeProps, BadgeVariant } from './Badge'
export { Spinner } from './Spinner'
export type { SpinnerProps } from './Spinner'
export { ProgressBar } from './ProgressBar'
export type { ProgressBarProps } from './ProgressBar'
export { Skeleton } from './Skeleton'
