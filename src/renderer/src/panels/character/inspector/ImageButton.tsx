/** A button that opens the project's image picker (part images, looks, chain pictures). */
import { ImagePlus } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger, toast } from '@/components/ui'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { isRigPath } from '@shared/rig/format'

export function ImageButton({ label, icon = ImagePlus, onPick }: { label: string; icon?: typeof ImagePlus; onPick(path: string): void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" icon={icon}>
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <ImagePicker
          value={null}
          sheets={false}
          aria-label="Pick an image"
          onPick={(path) => {
            if (!path) return
            if (isRigPath(path)) return toast.info('Pick an image', { description: 'A part shows a PNG image, not another character.' })
            onPick(path)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
