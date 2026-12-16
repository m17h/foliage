/** File › Packages: the npm packages the game's code uses. Claude and Codex have the same through `install_packages`. */
import { useEffect, useState, type FormEvent } from 'react'
import { Blocks, Download, Plus, Trash2 } from 'lucide-react'
import type { GamePackage, PackageChange } from '@shared/packages'
import { Button, Dialog, DialogContent, EmptyState, IconButton, Input, Spinner } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { useAgentStore } from '@/store/agent'
import { shellStore } from './shell-store'

const close = () => shellStore.setState({ packagesOpen: false })

export default function PackagesDialog() {
  const [packages, setPackages] = useState<GamePackage[]>()
  const [name, setName] = useState('')
  const [working, setWorking] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const replying = useAgentStore((s) => s.threads.some((t) => t.running || t.finishing))
  const disabled = replying || working !== null

  useEffect(() => {
    let live = true
    void bridge.invoke('project:packages').then((list) => { if (live) setPackages(list) }).catch((err) => { if (live) setMessage(String(err)) })
    return () => { live = false }
  }, [])

  const change = async (what: string, request: PackageChange) => {
    setWorking(what)
    setMessage('')
    try {
      const result = await bridge.invoke('project:changePackages', request)
      if (!result.ok) return setMessage(result.error)
      setPackages(result.value.packages)
      setMessage(result.value.notes.join(' '))
      if (request.add) setName('')
    } catch (err) { setMessage(String(err)) }
    finally { setWorking(null) }
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    const names = name.split(/[\s,]+/).filter(Boolean)
    if (names.length && !disabled) void change('add', { add: names })
  }
  const absent = packages?.some((p) => p.version === null)

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !working) close() }}>
      <DialogContent size="md" title="Packages" data-testid="packages"
        description="Ready-made code from npm, a free public library, for your game’s code to use. Most games need none: AI adds one when it helps."
        footer={<>
          {absent ? <Button className="mr-auto" icon={Download} disabled={disabled} loading={working === 'download'} onClick={() => void change('download', {})}>Download missing</Button> : null}
          <Button variant="primary" disabled={working !== null} onClick={close}>Done</Button>
        </>}>
        <form onSubmit={add} className="flex gap-2">
          <Input className="min-w-0 flex-1" size="md" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Package name, such as simplex-noise" aria-label="Package name" spellCheck={false} />
          <Button type="submit" icon={Plus} disabled={disabled || !name.trim()} loading={working === 'add'}>Add</Button>
        </form>
        <div className="mt-3 max-h-[46vh] overflow-y-auto">
          {!packages ? (message ? null : <Spinner label="Looking up packages" />) : packages.length ? (
            <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
              {packages.map((p) => (
                <li key={p.name} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-2 text-sm">
                      <span className="truncate font-medium text-fg">{p.name}</span>
                      <span className="shrink-0 text-xs text-fg-subtle">{p.version ? [p.version, p.license && `${p.license} license`].filter(Boolean).join(' · ') : 'Not downloaded'}</span>
                    </p>
                    {p.description ? <p className="truncate text-xs text-fg-muted" title={p.description}>{p.description}</p> : null}
                  </div>
                  <IconButton label={`Remove ${p.name}`} icon={Trash2} disabled={disabled} onClick={() => void change(p.name, { remove: [p.name] })} />
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={Blocks} title="No packages yet" description="Foliage’s own tools are always there. Add a package only when your code needs it." />}
        </div>
        {message || replying ? <p role="status" className="mt-3 text-sm text-fg-muted">{message || 'Wait for replies to finish before changing packages.'}</p> : null}
      </DialogContent>
    </Dialog>
  )
}
