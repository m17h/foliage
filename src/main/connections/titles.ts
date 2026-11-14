/** Readable chat-row titles for connection tools ("PixelLab · Create character “knight”"). Pure: no Electron, no I/O. */
import { connectionForTool } from '../../shared/connections'
import { bareToolName, pixelLabTitle } from './pixellab/tools'

export function connectionToolTitle(name: string, input: unknown): string | null {
  const info = connectionForTool(name)
  if (!info) return null
  switch (info.id) {
    case 'pixellab': return pixelLabTitle(bareToolName(name, info.toolPrefix), input)
    default: return `${info.name} · ${bareToolName(name, info.toolPrefix).replace(/_/g, ' ')}`
  }
}
