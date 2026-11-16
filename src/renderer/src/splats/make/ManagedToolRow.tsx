/**
 * Settings › Connections, for a tool Foliage manages itself (Brush, COLMAP):
 * its pinned version and licence, where it comes from, and Get / Remove.
 * A copy of the user's own is used when there is one.
 */
import { useEffect } from 'react'
import { Download, ExternalLink, Trash2 } from 'lucide-react'
import { Button, toast } from '@/components/ui'
import { getTool, useSplatMake } from './store'
import { bridge } from '@/lib/bridge'

const mb = (b: number | null) => (b ? `${Math.round(b / 1048576)} MB` : '')

export function ManagedToolRow({ id }: { id: 'brush' | 'colmap' }) {
  const tools = useSplatMake((s) => s.tools)
  const getting = useSplatMake((s) => s.getting[id])
  useEffect(() => { void useSplatMake.getState().refreshTools() }, [])
  const tool = tools.find((t) => t.id === id)
  if (!tool) return null
  const get = async () => {
    try { await getTool(id) } catch (e) { toast.error(`${tool.name} could not be fetched`, { description: e instanceof Error ? e.message : String(e) }) }
  }
  const remove = async () => useSplatMake.setState({ tools: await bridge.invoke('splat:removeTool', id) })
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-panel px-3 py-2 text-xs" data-testid={`managed-${id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-fg">
          {tool.installed ? `Foliage’s own ${tool.name} ${tool.version}${tool.bytes ? ` · ${mb(tool.bytes)} on disk` : ''}` : tool.ownInstall ? `Using the ${tool.name} installed on this computer` : `Foliage gets ${tool.name} ${tool.version} the first time it is needed${tool.downloadBytes ? ` (${mb(tool.downloadBytes)})` : ''}.`}
        </span>
        <div className="flex items-center gap-1">
          {tool.installed ? (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void remove()}>Remove</Button>
          ) : tool.downloadBytes ? (
            <Button size="sm" variant="ghost" icon={Download} loading={!!getting} onClick={() => void get()}>{getting ? `${Math.round(getting.fraction * 100)}%` : 'Get it now'}</Button>
          ) : null}
          <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => window.open(tool.source, '_blank')}>Source</Button>
        </div>
      </div>
      <p className="text-fg-subtle">Licence: {tool.licence}.{tool.note ? ` ${tool.note}` : ''}</p>
    </div>
  )
}
