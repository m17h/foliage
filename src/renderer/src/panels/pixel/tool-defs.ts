/**
 * The Pixel Studio's tools: names, icons, shortcuts (following popular
 * pixel editors where they don't collide with the app) and one line on
 * what each does, written for someone new to art programs.
 */
import {
  Circle,
  Contrast,
  Eraser,
  Grid2x2,
  Lasso,
  Move,
  PaintBucket,
  Pencil,
  Pipette,
  Slash,
  Square,
  SquareDashed,
  Wand,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ToolId } from './studio-store'

export interface ToolDef {
  id: ToolId
  label: string
  icon: LucideIcon
  shortcut: string
  /** Tooltip: what it does. */
  description: string
  /** Hint in the options bar while the tool is active. */
  hint: string
  group: 'draw' | 'shape' | 'select'
}

export const TOOLS: readonly ToolDef[] = [
  { id: 'pencil', label: 'Pencil', icon: Pencil, shortcut: 'B', group: 'draw', description: 'Draw pixels with the first color', hint: 'Shift+click draws a straight line from the last point. Alt+click picks a color.' },
  { id: 'eraser', label: 'Eraser', icon: Eraser, shortcut: 'E', group: 'draw', description: 'Erase pixels', hint: 'Alt+click picks a color.' },
  { id: 'shade', label: 'Shading brush', icon: Contrast, shortcut: 'S', group: 'draw', description: 'Make pixels one shade darker or lighter along their color ramp', hint: 'Each pixel moves one step along its ramp per stroke. Only drawn pixels change.' },
  { id: 'dither', label: 'Dither brush', icon: Grid2x2, shortcut: 'D', group: 'draw', description: 'Paint your two colors in a checker pattern (soft blends)', hint: 'Uses the first color, and the second where the pattern says (transparent second color leaves those pixels).' },
  { id: 'fill', label: 'Fill', icon: PaintBucket, shortcut: 'G', group: 'draw', description: 'Fill an area with the first color', hint: 'Fills the connected area of the color you click.' },
  { id: 'picker', label: 'Color picker', icon: Pipette, shortcut: 'I', group: 'draw', description: 'Pick a color from the picture', hint: 'Click a pixel to make its color the first color. Shift+click sets the second color.' },
  { id: 'line', label: 'Line', icon: Slash, shortcut: 'L', group: 'shape', description: 'Draw a straight line', hint: 'Shift snaps to clean pixel angles: flat, 2:1 (isometric), 45°, upright.' },
  { id: 'rect', label: 'Rectangle', icon: Square, shortcut: 'U', group: 'shape', description: 'Draw a rectangle', hint: 'Shift makes a square. Alt draws from the center.' },
  { id: 'ellipse', label: 'Ellipse', icon: Circle, shortcut: 'Shift+U', group: 'shape', description: 'Draw an ellipse or circle', hint: 'Shift makes a circle. Alt draws from the center.' },
  { id: 'select', label: 'Select area', icon: SquareDashed, shortcut: 'M', group: 'select', description: 'Select a rectangle of pixels', hint: 'Shift adds, Alt removes. Drag inside the selection to move it (Alt+drag copies).' },
  { id: 'lasso', label: 'Lasso', icon: Lasso, shortcut: 'Q', group: 'select', description: 'Select a free shape', hint: 'Draw around what you want. Shift adds, Alt removes. Drag inside to move.' },
  { id: 'wand', label: 'Magic wand', icon: Wand, shortcut: 'W', group: 'select', description: 'Select an area of one color', hint: 'Click a color. Shift adds, Alt removes.' },
  { id: 'move', label: 'Move', icon: Move, shortcut: 'V', group: 'select', description: 'Move the selection, or the whole layer', hint: 'Drag to move. Alt+drag moves a copy. Arrow keys nudge by one pixel (Shift: eight).' },
]

export function toolDef(id: ToolId): ToolDef {
  return TOOLS.find((t) => t.id === id) ?? TOOLS[0]!
}

/** Tools that use the brush size, shape and mirror settings. */
export const SIZED_TOOLS: readonly ToolId[] = ['pencil', 'eraser', 'shade', 'dither', 'line', 'rect', 'ellipse']
