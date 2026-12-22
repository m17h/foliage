import { describe, expect, it, vi } from 'vitest'
import type { ExportResult, ExportSummary } from '../../shared/export'
import { describeExport, exportToolLabels, exportTools } from './export-tools'

const summary: ExportSummary = {
  name: 'Capsule rings', platform: 'win32', platformLabel: 'Windows', folder: 'C:\\E\\Capsule rings',
  program: 'C:\\E\\Capsule rings\\Capsule rings\\Capsule rings.exe', appPath: 'C:\\E\\Capsule rings\\Capsule rings',
  zipPath: 'C:\\E\\Capsule rings\\Capsule rings (Windows).zip', webFolder: null, webBytes: null, webZipBytes: null, webZipPath: null, appBytes: 330 * 1024 * 1024,
  zipBytes: 144 * 1024 * 1024, projectFiles: 2, projectBytes: 15_000, codeBytes: 7 * 1024 * 1024, notes: ['A note.'], durationMs: 8600,
}

type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string }[] }>

describe('export_game tool', () => {
  it('has a short description within the tool budget', () => {
    const [def] = exportTools(vi.fn())
    expect(def!.name).toBe('export_game')
    expect(def!.description.length).toBeLessThan(500)
    expect(JSON.stringify(def!.inputSchema).length + def!.description.length).toBeLessThan(3000)
  })

  it('calls game.export and reports where the game is', async () => {
    const invoke = vi.fn(async () => ({ ok: true, summary }) satisfies ExportResult)
    const [def] = exportTools(invoke as never)
    const out = await (def!.handler as unknown as Handler)({ name: 'Capsule rings', web: true }, {})
    expect(invoke).toHaveBeenCalledWith('game.export', { name: 'Capsule rings', web: true })
    expect(out.isError).toBeUndefined()
    expect(out.content[0]!.text).toBe(describeExport(summary))
    expect(out.content[0]!.text).toContain('To send: C:\\E\\Capsule rings\\Capsule rings (Windows).zip (144 MB)')
    expect(out.content[0]!.text).toContain('Note: A note.')
  })

  it('reports a web upload without suggesting a desktop program', async () => {
    const web = { ...summary, program: null, appPath: null, appBytes: 0, zipPath: null, zipBytes: null,
      webFolder: '/out/web', webBytes: 2000, webZipPath: '/out/Capsule rings (Web).zip', webZipBytes: 1200 }
    const invoke = vi.fn(async () => ({ ok: true, summary: web }) satisfies ExportResult)
    const [def] = exportTools(invoke as never)
    const out = await (def!.handler as unknown as Handler)({ webOnly: true }, {})
    expect(invoke).toHaveBeenCalledWith('game.export', { webOnly: true })
    expect(out.content[0]!.text).toContain('Upload as an HTML game: /out/Capsule rings (Web).zip')
    expect(out.content[0]!.text).not.toMatch(/Windows|Program:|null/)
    expect(exportToolLabels({ webOnly: true }).export_game).toBe('Export game (web only)')
  })

  it('passes a refusal on as an error in plain words', async () => {
    const [def] = exportTools((async () => ({ ok: false, error: "The game's code has an error: x. Fix it, then export again." })) as never)
    const out = await (def!.handler as unknown as Handler)({}, {})
    expect(out.isError).toBe(true)
    expect(out.content[0]!.text).toMatch(/Fix it, then export again/)
  })

  it('labels the call for the transcript', () => {
    expect(exportToolLabels({ name: 'Capsule rings', web: true }).export_game).toBe('Export game · Capsule rings (and web)')
    expect(exportToolLabels({}).export_game).toBe('Export game')
  })
})
