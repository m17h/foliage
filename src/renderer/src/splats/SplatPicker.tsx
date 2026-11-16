/**
 * Add > Splat…: the project's splat files as pictures; choose one to place it
 * in the middle of the view, standing on what is there. Import brings files
 * from this computer into assets/splats and places the first.
 */
import { useMemo } from 'react'
import { create } from 'zustand'
import { Import, Sparkle } from 'lucide-react'
import { Button, Dialog, DialogContent, EmptyState } from '@/components/ui'
import { useProjectStore } from '@/store/project'
import { importWithPicker } from '@/panels/assets/import'
import { isSplatFileName } from '@shared/splat/io'
import { SplatThumb } from './SplatThumb'
import { addSplat, projectSplatFiles, splatName, SPLATS_FOLDER } from './actions'

const usePicker = create<{ open: boolean; set(open: boolean): void }>((set) => ({ open: false, set: (open) => set({ open }) }))

export function openSplatPicker(): void {
  usePicker.getState().set(true)
}

export function SplatPicker() {
  const open = usePicker((s) => s.open)
  const setOpen = usePicker((s) => s.set)
  const files = useProjectStore((s) => s.files)
  const list = useMemo(() => (open ? projectSplatFiles(files) : []), [files, open])
  const place = (file: string) => {
    setOpen(false)
    void addSplat(file)
  }
  const importFiles = () => {
    setOpen(false)
    void importWithPicker(SPLATS_FOLDER).then((paths) => {
      const first = paths.find(isSplatFileName)
      if (first) void addSplat(first)
    })
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        title="Add a splat"
        description="A captured or generated place or object made of soft points of colour. Walk around it, put things in it."
        size="md"
        footer={
          <Button variant="secondary" icon={Import} onClick={importFiles}>
            Import from this computer…
          </Button>
        }
      >
        {list.length ? (
          <div className="grid max-h-[360px] grid-cols-4 gap-2 overflow-y-auto">
            {list.map((path) => (
              <button key={path} type="button" title={path} onClick={() => place(path)} className="flex min-w-0 flex-col items-center gap-1.5 rounded-md border border-transparent p-1.5 hover:border-line hover:bg-raised">
                <SplatThumb file={path} box={96} className="size-24 rounded-md" />
                <span className="w-full truncate text-center text-xs text-fg-muted">{splatName(path)}</span>
              </button>
            ))}
          </div>
        ) : (
          <EmptyState icon={Sparkle} title="No splats in this project yet" description="Import a .ply, .spz, .splat or .ksplat file, or drop one on the window." />
        )}
      </DialogContent>
    </Dialog>
  )
}
