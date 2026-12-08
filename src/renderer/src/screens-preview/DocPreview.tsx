/**
 * One of the project's own screens (a UI document) in Preview screens: drawn
 * by the game's renderer over the viewport, in the scene's look and
 * ScreenStyle, with sample values (the document's `sample`, else made-up
 * ones). Read only here; it follows the file as it changes (Claude's writes,
 * a write by hand). Moving and sizing its parts by hand is the paused game's.
 */
import { useEffect, useRef, useState } from 'react'
import { parseUiDoc, type UiDoc } from '@shared/ui-doc/format'
import { UiDocView, type RenderHost } from '@runtime/ui-doc/render'
import { sampleReader } from '@runtime/ui-doc/read'
import { previewLook, type PreviewInputs } from '@runtime/gameplay/ui-preview'
import { styleFromParams } from '@runtime/gameplay/ui-style'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'

/** "ui/quest-log.ui.json" → "Quest log". */
export function docLabel(path: string): string {
  const base = (path.split('/').pop() ?? path).replace(/\.ui\.json$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : path
}

const SAMPLE_CONTROLS = [
  { keys: '← →', label: 'Move' },
  { keys: 'Space', label: 'Jump' },
  { keys: 'E', label: 'Use' },
]

export function DocPreview({ path, inputs }: { path: string; inputs: PreviewInputs }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [doc, setDoc] = useState<UiDoc | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  // The file, read again whenever it changes on disk.
  useEffect(() => {
    let live = true
    const load = async () => {
      const text = await readProjectText(path)
      if (!live) return
      if (text === null) {
        setDoc(null)
        setProblem(`${path} is not in the project anymore.`)
        return
      }
      const parsed = parseUiDoc(text)
      if (parsed.ok) {
        setDoc(parsed.doc)
        setProblem(null)
      } else setProblem(`${path} can't be shown: ${parsed.error}`)
    }
    void load()
    const off = bridge.on('project:fileChanged', (event) => {
      if (!event.isDirectory && event.path.replaceAll('\\', '/') === path) void load()
    })
    return () => {
      live = false
      off()
    }
  }, [path])

  // Drawn by the game's renderer; values follow the samples each frame (as a game's would).
  useEffect(() => {
    const host = hostRef.current
    if (!host || !doc) return
    const look = doc.layer === 'hud' ? previewLook(inputs, 'hud') : previewLook(inputs)
    const render: RenderHost = {
      look,
      style: styleFromParams(inputs.style ?? {}),
      read: sampleReader(doc.sample ?? {}, inputs.projectName),
      url: (p) => projectFileUrl(p),
      run: () => {},
      keys: (name) => (name === 'pick' ? ['Space', 'Enter'] : name === 'back' ? ['Esc'] : name === 'move' ? ['↑ ↓'] : [name.charAt(0).toUpperCase() + name.slice(1)]),
      howToPlay: () => ({ controls: SAMPLE_CONTROLS }),
      widget: () => null,
    }
    const view = new UiDocView(host, path, doc, render, { animate: false, preview: true })
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      view.update()
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      view.dispose()
    }
  }, [doc, inputs, path])

  return (
    <>
      <div ref={hostRef} className="pointer-events-none absolute inset-0 isolate" aria-hidden data-testid="screens-preview-doc" />
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-2">
        <div className="max-w-[80%] rounded-full border border-line-strong bg-overlay/95 px-3 py-1 text-2xs text-fg-subtle shadow-popover">
          {problem ?? `${docLabel(path)} · ${path} · shown with sample values. To change it, ask the AI.`}
        </div>
      </div>
    </>
  )
}
