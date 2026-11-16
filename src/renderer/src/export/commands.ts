/**
 * Export game command, merged into the central command table
 * (shell/commands.ts): File menu, Play menu and Find (Mod+K).
 */
import type { Command } from '@/shell/commands'
import { installExportBridge, openExportDialog } from './store'

type ExportCommand = Command & { keywords?: string }

installExportBridge()

export const EXPORT_COMMANDS = {
  'game.export': {
    label: 'Export game…',
    category: 'File',
    editor: true,
    keywords: 'share build publish release exe app program standalone zip friends send itch web html',
    run: () => openExportDialog(),
  },
} satisfies Record<string, ExportCommand>
